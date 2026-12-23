/**
 * @file main.cjs
 * @description Tiến trình chính (Main Process) của ứng dụng Desktop Electron.
 *
 * Kiến trúc tổng thể (cầu nối 3 tầng của đồ án IT4062 Lập Trình Mạng):
 * - Giao diện React (Renderer Process) không mở socket trực tiếp mà gọi IPC
 *   thông qua `window.gatewayApi` (được cấp quyền tối thiểu tại `preload.cjs`).
 * - File này (`main.cjs`) khởi chạy (spawn) tệp nhị phân Client Native C11
 *   (`client/native/build/exam_client`) và trao đổi dữ liệu qua pipe stdin/stdout:
 *     + Electron -> Client C (stdin):  `RPC <id> <msg_type> <byteLen>\n<json>`
 *     + Client C -> Electron (stdout): `READY\n`, `PUSH <byteLen>\n<json>`,
 *                                      `RES <id> <1|0> <byteLen>\n<body>`
 * - Dùng phần mở rộng `.cjs` (CommonJS) để chạy trực tiếp bằng `require()` trên
 *   Electron ngay cả khi `client/package.json` cấu hình `"type": "module"`.
 * - Ngoài ra, file này còn quản lý lưu/đọc/xóa phiên thi hiện tại xuống file
 *   JSON thật trên ổ đĩa (`client/data/active_exam_session.json`).
 */

const { app, BrowserWindow, ipcMain } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const DEFAULT_SERVER_CONFIG = { host: '127.0.0.1', port: 8080 }
const SERVER_CONFIG_FILE = path.join(__dirname, '..', 'data', 'server_config.json')
const SERVER_HOST_RE = /^[a-zA-Z0-9][a-zA-Z0-9.-]{0,252}$/

function validateServerEndpoint(host, port) {
  const cleanHost = typeof host === 'string' ? host.trim() : ''
  if (!SERVER_HOST_RE.test(cleanHost)) {
    return { ok: false, error: 'Địa chỉ máy chủ chỉ gồm chữ, số, dấu chấm hoặc gạch nối' }
  }
  const numPort = typeof port === 'number' ? port : Number.parseInt(String(port ?? '').trim(), 10)
  if (!Number.isInteger(numPort) || numPort < 1 || numPort > 65535) {
    return { ok: false, error: 'Cổng kết nối phải là số nguyên từ 1 đến 65535' }
  }
  return { ok: true, host: cleanHost, port: numPort }
}

function loadSavedServerConfig() {
  try {
    if (!fs.existsSync(SERVER_CONFIG_FILE)) return null
    const parsed = JSON.parse(fs.readFileSync(SERVER_CONFIG_FILE, 'utf8'))
    const v = validateServerEndpoint(parsed?.host, parsed?.port)
    return v.ok ? { host: v.host, port: v.port } : null
  } catch {
    return null
  }
}

function saveServerConfig(cfg) {
  try {
    fs.mkdirSync(path.dirname(SERVER_CONFIG_FILE), { recursive: true })
    fs.writeFileSync(SERVER_CONFIG_FILE, JSON.stringify({ host: cfg.host, port: cfg.port }, null, 2), 'utf8')
  } catch (err) {
    console.error('[DESKTOP] Không thể lưu server_config.json:', err)
  }
}

function readCliArg(prefix) {
  const hit = process.argv.find((a) => typeof a === 'string' && a.startsWith(prefix))
  return hit ? hit.slice(prefix.length).trim() : ''
}

function resolveInitialServerConfig() {
  const saved = loadSavedServerConfig() || DEFAULT_SERVER_CONFIG
  const host = readCliArg('--server-host=') || process.env.EXAM_SERVER_HOST || saved.host
  const port = readCliArg('--server-port=') || process.env.EXAM_SERVER_PORT || saved.port
  const v = validateServerEndpoint(host, port)
  return v.ok ? { host: v.host, port: v.port } : { ...DEFAULT_SERVER_CONFIG }
}

// Tiến trình con Client Native C (`exam_client`) đang chạy; null nếu chưa bật hoặc đã thoát.
let agentProc = null
// Cờ đánh dấu Client Native C đã kết nối TCP xong với Server C và gửi dòng `READY`.
let agentReady = false
// Promise khởi động đang chạy (tránh spawn trùng nhiều tiến trình song song).
let bootPromise = null
// Cấu hình host:port hiện hành của Client Native C.
let currentServerConfig = resolveInitialServerConfig()
// Cờ đánh dấu đang chủ động chuyển server để không báo lỗi giả khi kill tiến trình cũ.
let isSwitchingServer = false
// Cờ phân biệt thoát chủ động (người dùng tắt app / đã báo lỗi) để không bật dialog trùng.
let isQuitting = false
// Bộ đếm tăng dần cấp mã `id` (seq) duy nhất cho từng yêu cầu RPC gửi xuống Client C.
let reqSeq = 1
// Bản đồ ánh xạ `id -> { resolve, reject, timer }` của các yêu cầu RPC đang chờ phản hồi.
const pending = new Map()

/**
 * Chuyển đổi đường dẫn tuyệt đối trên Windows sang đường dẫn mount của WSL.
 *
 * Vì `exam_client` là file thực thi ELF biên dịch trên Linux/WSL, khi Electron
 * chạy trên Windows (`process.platform === 'win32'`) ta phải gọi `wsl <đường-dẫn-wsl>`.
 * Ví dụ: `D:\Desktop\app\exam_client` -> `/mnt/d/Desktop/app/exam_client`.
 * Hàm cũng gọi `fs.realpathSync()` khi file tồn tại để giải symlink/junction.
 *
 * @param {string} winPath Đường dẫn tệp phía Windows hoặc đường dẫn tương đối.
 * @returns {string} Đường dẫn tương ứng trong hệ thống tệp WSL (dạng `/mnt/<ổ>/...`).
 */
function toWslPath(winPath) {
  const real = fs.existsSync(winPath) ? fs.realpathSync(winPath) : path.resolve(winPath)
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(real)
  // Nếu không có ký tự ổ đĩa kiểu Windows (đường dẫn POSIX/WSL sẵn) thì chỉ đổi dấu `\`.
  if (!m) return real.replace(/\\/g, '/')
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

/**
 * Từ chối toàn bộ các yêu cầu RPC đang treo trong Map `pending`.
 *
 * Được gọi khi mất kết nối TCP (`SERVER_DISCONNECTED`) hoặc tiến trình con
 * `exam_client` đột ngột thoát. Giúp:
 * 1) Xóa hết `setTimeout` để tránh rò rỉ bộ nhớ/timer.
 * 2) Trả lỗi ngay lập tức cho các Promise phía React thay vì chờ hết 15 giây.
 * 3) Làm sạch `pending` để không bị reject lặp lại lần hai.
 *
 * @param {string} reason Thông điệp lỗi tiếng Việt gửi về cho các Promise đang chờ.
 * @returns {void}
 */
function rejectAllPending(reason) {
  for (const [id, entry] of pending.entries()) {
    clearTimeout(entry.timer)
    entry.reject(new Error(reason))
    pending.delete(id)
  }
}

/**
 * Khởi chạy tiến trình con Client Native C11 (`exam_client`) nếu chưa sẵn sàng.
 *
 * Thuật toán và các cơ chế an toàn quan trọng:
 * 1) Singleton guard: nếu tiến trình đang sống và đã nhận `READY` thì tái sử dụng ngay.
 * 2) Kiểm tra sự tồn tại của `client/native/build/exam_client`; báo lỗi hướng dẫn build nếu thiếu.
 * 3) Đa nền tảng: trên Windows gọi qua `wsl`, trên Linux/macOS thực thi trực tiếp binary.
 * 4) Bộ đệm tích lũy `stdoutAcc` (kiểu `Buffer`): xử lý triệt để hiện tượng pipe OS
 *    cắt nhỏ dữ liệu giữa chừng (fragmented) hoặc dồn nhiều khung tin liền nhau (sticky).
 *    - Tìm byte xuống dòng `0x0a` (`\n`) để tách dòng tiêu đề.
 *    - Với `PUSH <len>` và `RES <id> <ok> <len>`: kiểm tra đã nhận đủ `nlIdx + 1 + bodyLen`
 *      byte chưa; nếu thiếu thì `break` chờ chunk `data` kế tiếp.
 * 5) Giới hạn khởi động (`bootTimer` 5000ms): quá hạn chưa nhận `READY` sẽ kill tiến trình con
 *    và reject Promise để không treo ứng dụng lúc mở.
 * 6) Quản lý vòng đời qua các sự kiện `stderr`, `error`, `exit` (kể cả tự thoát app khi
 *    tiến trình con chết bất ngờ ngoài ý muốn trong lúc đang chạy).
 *
 * @returns {Promise<import('node:child_process').ChildProcess>} Promise trả về tiến trình con
 *          sau khi đã nhận tín hiệu `READY` từ Client Native C.
 */
function stopClientBackend(reason = 'Đang chuyển kết nối máy chủ') {
  isSwitchingServer = true
  agentReady = false
  bootPromise = null
  rejectAllPending(reason)
  const oldProc = agentProc
  agentProc = null
  if (oldProc && !oldProc.killed) {
    try {
      oldProc.stdin.end()
      oldProc.kill()
    } catch {
      // ignore cleanup error
    }
  }
  isSwitchingServer = false
}

function startClientBackend(config = currentServerConfig) {
  if (agentProc && !agentProc.killed && agentReady) return Promise.resolve(agentProc)
  if (bootPromise) return bootPromise

  const binPath = path.join(__dirname, '..', 'native', 'build', 'exam_client')
  if (!fs.existsSync(binPath)) {
    return Promise.reject(new Error('Chưa biên dịch Client Native C. Hãy chạy: cd client/native && make'))
  }

  // Giải symlink thực tế để đường dẫn truyền vào `wsl` hoặc `spawn` luôn chính xác.
  const realBin = fs.realpathSync(binPath)
  const cmd = process.platform === 'win32' ? 'wsl' : realBin
  const args =
    process.platform === 'win32'
      ? [toWslPath(realBin), config.host, String(config.port)]
      : [config.host, String(config.port)]

  bootPromise = new Promise((resolve, reject) => {
    // Cờ đảm bảo Promise khởi động chỉ được resolve hoặc reject đúng một lần.
    let settled = false
    // Lưu dòng lỗi mới nhất từ stderr của Client C để hiển thị trong hộp thoại lỗi.
    let stderrText = ''
    // Bộ đệm nhị phân ghép mảnh luồng stdout (dùng Buffer để tính đúng số byte UTF-8).
    let stdoutAcc = Buffer.alloc(0)

    // Mở đủ 3 pipe chuẩn: stdin (gửi RPC), stdout (nhận READY/RES/PUSH), stderr (ghi log lỗi).
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    agentProc = child
    agentReady = false

    // Hàm phụ kết thúc Promise khởi động ở trạng thái lỗi và dọn bộ hẹn giờ boot.
    const failBoot = (msg) => {
      if (settled) return
      settled = true
      bootPromise = null
      clearTimeout(bootTimer)
      reject(new Error(msg || `Không thể kết nối đến server ${config.host}:${config.port}`))
    }

    // Quá 5 giây không nhận được `READY` (ví dụ Server C chưa bật) -> hủy boot và kill con.
    const bootTimer = setTimeout(() => {
      failBoot('Không thể kết nối đến server')
      try {
        child.kill()
      } catch {
        // ignore
      }
    }, 5000)

    // Lắng nghe dữ liệu nhị phân từ stdout của Client C và tách khung theo giao thức.
    child.stdout.on('data', (chunk) => {
      // Nối mảnh dữ liệu vừa nhận vào cuối bộ đệm tích lũy.
      stdoutAcc = Buffer.concat([stdoutAcc, chunk])
      // Lặp xử lý liên tiếp phòng trường hợp một chunk chứa nhiều gói tin dính nhau.
      while (true) {
        // Tìm byte '\n' (0x0a) đánh dấu hết dòng tiêu đề.
        const nlIdx = stdoutAcc.indexOf(0x0a)
        // Chưa nhận đủ dòng tiêu đề -> dừng vòng lặp chờ chunk tiếp theo.
        if (nlIdx === -1) break

        // Loại bỏ '\r' cuối dòng (phòng CRLF từ lớp WSL/pipe) rồi cắt khoảng trắng thừa.
        const hdr = stdoutAcc.subarray(0, nlIdx).toString('utf8').replace(/\r$/, '').trim()
        if (!hdr) {
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
          continue
        }

        // Nhánh 1: Gói `READY` -> Client C đã kết nối TCP tới Server C thành công.
        if (hdr === 'READY' || hdr.startsWith('READY ')) {
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
          agentReady = true
          bootPromise = null
          if (!settled) {
            settled = true
            clearTimeout(bootTimer)
            resolve(child)
          }
          continue
        }

        // Nhánh 2: Gói `PUSH <bodyLen>\n<json>` -> sự kiện broadcast hoặc trạng thái mạng.
        if (hdr.startsWith('PUSH ')) {
          const parts = hdr.split(' ')
          const bodyLen = Math.max(0, Number.parseInt(parts[1] || '0', 10) || 0)
          // Chưa nhận đủ đúng bodyLen byte UTF-8 phía sau '\n' -> chờ tiếp (KHÔNG cắt buffer).
          if (stdoutAcc.length < nlIdx + 1 + bodyLen) break

          // Cắt đúng phần thân JSON và xóa khung tin đã đọc khỏi đầu `stdoutAcc`.
          const bodyText = stdoutAcc.subarray(nlIdx + 1, nlIdx + 1 + bodyLen).toString('utf8')
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1 + bodyLen)
          try {
            const pushObj = JSON.parse(bodyText)
            // Nếu mất kết nối Server C -> hủy ngay toàn bộ RPC đang treo trong `pending`.
            if (pushObj && pushObj.eventType === 'SERVER_DISCONNECTED') {
              rejectAllPending(pushObj.message || 'Không thể kết nối đến server')
            }
            // Phát sự kiện realtime qua IPC `gateway:push` tới mọi cửa sổ còn mở.
            for (const win of BrowserWindow.getAllWindows()) {
              if (!win.isDestroyed()) win.webContents.send('gateway:push', pushObj)
            }
          } catch (err) {
            console.error('[DESKTOP] Lỗi parse JSON PUSH:', err)
          }
          continue
        }

        // Nhánh 3: Gói `RES <id> <1|0> <bodyLen>\n<body>` -> phản hồi cho một lệnh RPC.
        if (hdr.startsWith('RES ')) {
          const parts = hdr.split(' ')
          const id = Number.parseInt(parts[1] || '0', 10)
          const ok = parts[2] === '1'
          const bodyLen = Math.max(0, Number.parseInt(parts[3] || '0', 10) || 0)
          // Chưa nhận đủ toàn bộ payload phản hồi -> dừng vòng lặp chờ chunk tiếp theo.
          if (stdoutAcc.length < nlIdx + 1 + bodyLen) break

          const bodyText = stdoutAcc.subarray(nlIdx + 1, nlIdx + 1 + bodyLen).toString('utf8')
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1 + bodyLen)
          // Tra cứu Promise đang đợi theo mã `id` (seq) trong bảng `pending`.
          const entry = pending.get(id)
          if (entry) {
            clearTimeout(entry.timer)
            pending.delete(id)
            if (ok) {
              // Thành công: parse chuỗi JSON thành đối tượng JS trả về Renderer.
              try {
                entry.resolve(JSON.parse(bodyText || '{}'))
              } catch (err) {
                entry.reject(err)
              }
            } else {
              // Thất bại: bodyText là chuỗi thông báo lỗi thuần UTF-8 do Server/Client C trả.
              entry.reject(new Error(bodyText || 'Không thể kết nối đến server'))
            }
          }
          continue
        }

        // Dòng tiêu đề lạ không thuộc giao thức -> bỏ qua dòng này để tiếp tục đồng bộ.
        stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
      }
    })

    // Ghi log các thông báo lỗi từ luồng stderr của Client Native C.
    child.stderr.on('data', (chunk) => {
      const errText = chunk.toString('utf8').trim()
      if (errText) {
        stderrText = errText
        console.error('[CLIENT-C]', errText)
      }
    })

    // Bắt lỗi cấp hệ điều hành khi không thể spawn tiến trình (ví dụ thiếu `wsl`).
    child.on('error', (err) => {
      agentReady = false
      // Chỉ xóa tham chiếu nếu đúng tiến trình hiện hành, tránh ghi đè tiến trình mới.
      if (agentProc === child) agentProc = null
      failBoot(err.message || 'Không thể kết nối đến server')
    })

    // Xử lý khi tiến trình con Client Native C thoát (cả khi lỗi khởi động lẫn đang chạy).
    child.on('exit', () => {
      // Bỏ qua nếu tiến trình này đã bị thay thế bởi lần đổi server mới hơn.
      if (agentProc !== child) {
        if (!settled) failBoot(stderrText || `Không thể kết nối đến server ${config.host}:${config.port}`)
        return
      }
      agentReady = false
      agentProc = null
      if (isSwitchingServer) {
        if (!settled) failBoot('Đang chuyển kết nối máy chủ')
        return
      }
      const reason = stderrText || `Không thể kết nối đến server ${config.host}:${config.port}`
      // Dọn toàn bộ các RPC còn đang chờ để tránh treo giao diện.
      rejectAllPending(reason)
      if (!settled) {
        failBoot(reason)
      } else if (!isQuitting) {
        // Thoát bất ngờ khi app đang chạy -> đẩy sự kiện lên UI để hiện form kết nối lại hoặc banner offline.
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('gateway:push', { eventType: 'SERVER_DISCONNECTED', message: reason })
          }
        }
      }
    })
  })
  return bootPromise
}

/**
 * Gửi một yêu cầu RPC từ Renderer qua pipe stdin xuống Client Native C và chờ phản hồi.
 *
 * Quy trình:
 * 1) Đảm bảo tiến trình `exam_client` đã sẵn sàng (thông qua `startClientBackend()`).
 * 2) Cấp phát mã `id = reqSeq++` và mã hóa `payload` thành Buffer UTF-8.
 * 3) Dùng `bodyBuf.length` (số BYTE UTF-8, KHÔNG dùng `string.length`) vì tiếng Việt
 *    có dấu chiếm 2-3 byte/ký tự; phải khớp tuyệt đối với cách Client C cắt byte.
 * 4) Đóng khung `RPC <id> <msgType> <byteLen>\n<jsonBytes>` thành một `Buffer` duy nhất.
 * 5) Lưu `{ resolve, reject, timer }` vào Map `pending` kèm timeout 15000ms rồi ghi vào stdin.
 *
 * @param {number} msgType Mã loại thông điệp (opcode) khớp với định nghĩa phía Server C.
 * @param {object} [payload={}] Dữ liệu JSON tham số đi kèm yêu cầu.
 * @returns {Promise<any>} Promise resolve với JSON phản hồi khi `RES ... 1`,
 *          hoặc reject khi `RES ... 0`, lỗi ghi stdin, mất kết nối hoặc quá 15 giây.
 */
async function sendAgentRequest(msgType, payload = {}) {
  const child = await startClientBackend()
  const id = reqSeq++
  const bodyBuf = Buffer.from(JSON.stringify(payload ?? {}), 'utf8')
  const hdrBuf = Buffer.from(`RPC ${id} ${Number(msgType || 0)} ${bodyBuf.length}\n`, 'utf8')
  // Ghép header và body thành một Buffer để gửi trọn vẹn trong một lần gọi write().
  const packetBuf = Buffer.concat([hdrBuf, bodyBuf])

  return new Promise((resolve, reject) => {
    // Cơ chế timeout 15 giây tránh treo vô hạn nếu server không trả lời mã `id` này.
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error('Không thể kết nối đến server'))
      }
    }, 15000)

    pending.set(id, { resolve, reject, timer })
    child.stdin.write(packetBuf, (writeErr) => {
      // Nếu pipe stdin bị lỗi ngay khi ghi -> dọn timer và xóa khỏi `pending` tức thì.
      if (writeErr) {
        clearTimeout(timer)
        pending.delete(id)
        reject(new Error('Không thể kết nối đến server'))
      }
    })
  })
}

// Đường dẫn file JSON lưu cục bộ phiên làm bài thi hiện hành để phục hồi khi tải lại cửa sổ.
const EXAM_SESSION_FILE = path.join(__dirname, '..', 'data', 'active_exam_session.json')

// Lưu/đọc/xóa trực tiếp 1 file JSON thật trên ổ đĩa (client/data/active_exam_session.json)
/**
 * Handler IPC đồng bộ `exam-session:read`: đọc nội dung file phiên thi hiện tại.
 *
 * Dùng `ipcMain.on` + `ev.returnValue` (sync) để Renderer nhận trạng thái phiên thi
 * ngay khi khởi tạo, tránh trạng thái nháy hoặc race condition bất đồng bộ.
 *
 * @param {Electron.IpcMainEvent} ev Đối tượng sự kiện IPC để gán giá trị trả về đồng bộ.
 * @returns {void} Gán chuỗi JSON (hoặc `null` nếu không tồn tại/lỗi đọc) vào `ev.returnValue`.
 */
ipcMain.on('exam-session:read', (ev) => {
  try {
    ev.returnValue = fs.existsSync(EXAM_SESSION_FILE) ? fs.readFileSync(EXAM_SESSION_FILE, 'utf8') : null
  } catch {
    ev.returnValue = null
  }
})

/**
 * Handler IPC đồng bộ `exam-session:write`: ghi đè file phiên thi định dạng JSON đẹp.
 *
 * Tự động tạo thư mục cha (`client/data/`) nếu chưa có, kiểm chứng chuỗi đầu vào bằng
 * `JSON.parse()` rồi format lại với thụt lề 2 khoảng trắng trước khi ghi xuống đĩa.
 *
 * @param {Electron.IpcMainEvent} ev Đối tượng sự kiện IPC để gán kết quả boolean.
 * @param {string} jsonText Chuỗi JSON mô tả phiên làm bài thi cần lưu.
 * @returns {void} Gán `true` nếu ghi thành công, `false` nếu JSON hỏng hoặc lỗi I/O.
 */
ipcMain.on('exam-session:write', (ev, jsonText) => {
  try {
    fs.mkdirSync(path.dirname(EXAM_SESSION_FILE), { recursive: true })
    const pretty = JSON.stringify(JSON.parse(jsonText), null, 2)
    fs.writeFileSync(EXAM_SESSION_FILE, pretty, 'utf8')
    ev.returnValue = true
  } catch {
    ev.returnValue = false
  }
})

/**
 * Handler IPC đồng bộ `exam-session:delete`: xóa file phiên thi khi nộp bài hoặc đăng xuất.
 *
 * @param {Electron.IpcMainEvent} ev Đối tượng sự kiện IPC để gán kết quả boolean.
 * @returns {void} Gán `true` nếu xóa thành công (hoặc file vốn không tồn tại), `false` nếu lỗi.
 */
ipcMain.on('exam-session:delete', (ev) => {
  try {
    if (fs.existsSync(EXAM_SESSION_FILE)) fs.unlinkSync(EXAM_SESSION_FILE)
    ev.returnValue = true
  } catch {
    ev.returnValue = false
  }
})

// Thư mục gốc lưu tệp nhật ký cục bộ (.txt) tách theo 2 vai trò: client/data/logs/{student,teacher}/.
const LOGS_ROOT_DIR = path.join(__dirname, '..', 'data', 'logs')
const ALLOWED_LOG_ROLES = new Set(['student', 'teacher'])
const SAFE_LOG_KEY_RE = /^[a-zA-Z0-9._-]{1,160}$/

/**
 * Kiểm tra whitelist vai trò (`student` | `teacher`) và khóa tệp log để trả đường dẫn `.txt` an toàn.
 *
 * @param {unknown} role Vai trò sở hữu nhật ký (`'student'` hoặc `'teacher'`).
 * @param {unknown} logKey Khóa tệp do Renderer truyền lên.
 * @returns {string | null} Đường dẫn tuyệt đối hợp lệ hoặc `null` nếu tham số không an toàn.
 */
function resolveRoleLogPath(role, logKey) {
  if (typeof role !== 'string' || !ALLOWED_LOG_ROLES.has(role)) return null
  if (typeof logKey !== 'string' || !SAFE_LOG_KEY_RE.test(logKey)) return null
  return path.join(LOGS_ROOT_DIR, role, `${logKey}.txt`)
}

/**
 * Chuẩn hóa nội dung văn bản nhiều dòng (loại bỏ `\r`, lọc dòng rỗng) trước khi ghi xuống tệp `.txt`.
 *
 * @param {unknown} content Chuỗi 1 dòng hoặc nhiều dòng cần ghi.
 * @returns {string} Nội dung đã chuẩn hóa (không chứa `\n` thừa ở cuối).
 */
function normalizeLogContent(content) {
  if (typeof content !== 'string') return ''
  return content
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

/**
 * Handler IPC đồng bộ `role-log:append`: nối 1 hoặc nhiều dòng nhật ký vào tệp `.txt` theo role.
 */
ipcMain.on('role-log:append', (ev, role, logKey, content) => {
  try {
    const filePath = resolveRoleLogPath(role, logKey)
    const normalized = normalizeLogContent(content)
    if (!filePath || !normalized) {
      ev.returnValue = false
      return
    }
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.appendFileSync(filePath, `${normalized}\n`, 'utf8')
    ev.returnValue = true
  } catch {
    ev.returnValue = false
  }
})

/**
 * Handler IPC đồng bộ `role-log:write`: ghi đè sạch toàn bộ nội dung tệp `.txt` theo role
 * (dùng cho Teacher khi đồng bộ lại từ offset 0 để tránh trùng dòng tuyệt đối).
 */
ipcMain.on('role-log:write', (ev, role, logKey, content) => {
  try {
    const filePath = resolveRoleLogPath(role, logKey)
    if (!filePath || typeof content !== 'string') {
      ev.returnValue = false
      return
    }
    const normalized = normalizeLogContent(content)
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, normalized ? `${normalized}\n` : '', 'utf8')
    ev.returnValue = true
  } catch {
    ev.returnValue = false
  }
})

/**
 * Handler IPC đồng bộ `role-log:read`: đọc toàn bộ nội dung tệp `.txt` theo role.
 */
ipcMain.on('role-log:read', (ev, role, logKey) => {
  try {
    const filePath = resolveRoleLogPath(role, logKey)
    if (!filePath || !fs.existsSync(filePath)) {
      ev.returnValue = null
      return
    }
    ev.returnValue = fs.readFileSync(filePath, 'utf8')
  } catch {
    ev.returnValue = null
  }
})

/**
 * Handler IPC bất đồng bộ `gateway:request`: cầu nối chuyển tiếp RPC từ Renderer
 * sang hàm `sendAgentRequest()` để nói chuyện với Client Native C và Server C.
 *
 * @param {Electron.IpcMainInvokeEvent} _ev Ngữ cảnh IPC (không sử dụng).
 * @param {number} msgType Mã loại thông điệp (opcode) cần gửi.
 * @param {object} [payload] Dữ liệu JSON đi kèm yêu cầu.
 * @returns {Promise<any>} Kết quả phản hồi từ Server C hoặc lỗi bị reject.
 */
ipcMain.handle('gateway:request', (_ev, msgType, payload) =>
  sendAgentRequest(msgType, payload ?? {})
)

ipcMain.handle('server-config:get', () => ({
  host: currentServerConfig.host,
  port: currentServerConfig.port,
  connected: Boolean(agentProc && !agentProc.killed && agentReady),
}))

ipcMain.handle('server-config:connect', async (_ev, rawConfig) => {
  const v = validateServerEndpoint(rawConfig?.host, rawConfig?.port)
  if (!v.ok) throw new Error(v.error)
  const nextConfig = { host: v.host, port: v.port }
  stopClientBackend()
  await startClientBackend(nextConfig)
  currentServerConfig = nextConfig
  saveServerConfig(nextConfig)
  return { host: nextConfig.host, port: nextConfig.port, connected: true }
})

/**
 * Khởi tạo cửa sổ chính `BrowserWindow` với thiết lập bảo mật chuẩn Electron.
 *
 * Bảo mật giao diện:
 * - `contextIsolation: true`: cô lập hoàn toàn ngữ cảnh JS của trang web khỏi preload/Node.
 * - `nodeIntegration: false`: cấm mã React/Renderer truy cập trực tiếp `require`, `fs`, `child_process`.
 * - Chỉ mở các hàm cần thiết qua `preload.cjs` (`contextBridge`).
 *
 * Chế độ nạp giao diện:
 * - Khi có biến môi trường `ELECTRON_DEV_URL`: nạp trực tiếp từ Vite Dev Server (dev mode).
 * - Ngược lại: nạp tệp tĩnh `client/dist/index.html` đã build sẵn (production).
 *
 * @returns {void}
 */
function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'Hệ thống Thi Trắc Nghiệm Trực Tuyến',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  const devUrl = process.env.ELECTRON_DEV_URL
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'))
  }
}

/**
 * Điểm khởi động chính khi Electron sẵn sàng (`app.whenReady()`).
 *
 * Luồng khởi động: bắt buộc bật và chờ Client Native C kết nối thành công tới Server C
 * TRƯỚC khi mở cửa sổ giao diện. Nếu kết nối lỗi, hiển thị hộp thoại cảnh báo tiếng Việt
 * rồi đóng ứng dụng sạch để người dùng bật Server C trước.
 */
app.whenReady().then(() => {
  createWindow()
  // Khởi động kết nối ở nền; nếu lỗi, giao diện sẽ hiển thị form nhập IP:Port thay vì thoát app.
  startClientBackend(currentServerConfig).catch(() => {})

  // Hỗ trợ chuẩn macOS: bấm icon trên Dock khi chưa có cửa sổ nào sẽ mở lại cửa sổ mới.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

/**
 * Dọn dẹp tài nguyên trước khi ứng dụng thoát hẳn (`before-quit`).
 *
 * Đặt `isQuitting = true` để sự kiện `child.on('exit')` không hiện hộp thoại báo lỗi
 * ngắt kết nối giả, sau đó đóng `stdin` và gửi tín hiệu kết thúc cho `exam_client`.
 */
app.on('before-quit', () => {
  isQuitting = true
  if (agentProc && !agentProc.killed) {
    try {
      agentProc.stdin.end()
      agentProc.kill()
    } catch {
      // ignore cleanup error
    }
  }
})

/**
 * Xử lý khi người dùng đóng toàn bộ cửa sổ (`window-all-closed`).
 *
 * Theo quy ước nền tảng, thoát hẳn ứng dụng trên Windows và Linux; trên macOS (`darwin`)
 * giữ tiến trình chạy nền chờ người dùng mở lại từ Dock.
 */
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
