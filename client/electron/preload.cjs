/**
 * @file preload.cjs
 * @description Kịch bản cầu nối bảo mật (Preload Script) giữa Main Process và Renderer.
 *
 * Nguyên lý bảo mật Electron (khi bật `contextIsolation: true` và `nodeIntegration: false`):
 * - Mã React trong Renderer Process chạy như một trang web bị cô lập, không được phép
 *   dùng `require`, `fs`, `child_process` hay `ipcRenderer` trực tiếp.
 * - File preload này chạy trong ngữ cảnh trung gian trước khi giao diện nạp, sử dụng
 *   `contextBridge.exposeInMainWorld()` để chỉ phơi bày đúng một đối tượng `window.gatewayApi`
 *   với tập phương thức được kiểm soát chặt chẽ (nguyên tắc đặc quyền tối thiểu).
 * - Dùng phần mở rộng `.cjs` (CommonJS) theo yêu cầu của Electron khi `package.json` là ESM.
 */

const { contextBridge, ipcRenderer } = require('electron')

/** Loại bỏ tiền tố kỹ thuật do Electron tự gắn khi `ipcRenderer.invoke()` reject. */
function cleanIpcErrorMessage(err) {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  return (
    raw
      .replace(/^(?:[A-Za-z]*Error:\s*)?Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^(?:[A-Za-z]*Error:\s*)+/i, '')
      .trim() || 'Đã xảy ra lỗi, vui lòng thử lại'
  )
}

async function invokeClean(channel, ...args) {
  try {
    return await ipcRenderer.invoke(channel, ...args)
  } catch (err) {
    throw new Error(cleanIpcErrorMessage(err))
  }
}

/**
 * Phơi bày API `window.gatewayApi` cho tầng giao diện React/TypeScript sử dụng.
 *
 * Các kênh IPC tương ứng đã được đăng ký bên `client/electron/main.cjs`:
 * - `gateway:request`     (async invoke): gửi lệnh RPC tới Client Native C.
 * - `gateway:push`        (event stream): nhận sự kiện realtime từ Server C / trạng thái mạng.
 * - `exam-session:read`   (sync): đọc file `client/data/active_exam_session.json`.
 * - `exam-session:write`  (sync): lưu file `client/data/active_exam_session.json`.
 * - `exam-session:delete` (sync): xóa file `client/data/active_exam_session.json`.
 */
contextBridge.exposeInMainWorld('gatewayApi', {
  // Cờ nhận diện giao diện đang chạy trong vỏ Desktop Electron.
  isDesktop: true,

  /**
   * Gửi một yêu cầu RPC bất đồng bộ xuống Main Process -> Client Native C -> Server C.
   *
   * @param {number} msgType Mã loại thông điệp (opcode) phía Server C.
   * @param {object} payload Dữ liệu JSON gửi kèm yêu cầu.
   * @returns {Promise<any>} Promise resolve với JSON phản hồi hoặc reject kèm lỗi.
   */
  request: (msgType, payload) => invokeClean('gateway:request', msgType, payload),

  /**
   * Đăng ký nhận các sự kiện đẩy realtime (`gateway:push`) từ Main Process.
   *
   * Lưu ý bảo mật và tránh rò rỉ bộ nhớ:
   * - Hàm bọc `listener` giúp ẩn tham số nội bộ `_ev` của Electron (chứa tham chiếu `sender`),
   *   chỉ truyền dữ liệu `data` thuần sang callback của React.
   * - Trả về hàm hủy đăng ký để React gọi trong cleanup của `useEffect`, tránh tích tụ listener.
   *
   * @param {(data: any) => void} callback Hàm xử lý khi nhận được gói tin PUSH.
   * @returns {() => void} Hàm hủy đăng ký lắng nghe kênh `gateway:push`.
   */
  onPush: (callback) => {
    const listener = (_ev, data) => callback(data)
    ipcRenderer.on('gateway:push', listener)
    return () => ipcRenderer.removeListener('gateway:push', listener)
  },

  /**
   * Đọc đồng bộ nội dung file phiên thi cục bộ (`active_exam_session.json`).
   *
   * @returns {string | null} Chuỗi JSON phiên thi hoặc `null` nếu chưa có file / lỗi đọc.
   */
  readSessionFile: () => ipcRenderer.sendSync('exam-session:read'),

  /**
   * Ghi đồng bộ dữ liệu phiên thi ra đĩa (`active_exam_session.json`).
   *
   * @param {string} jsonText Chuỗi JSON mô tả trạng thái phiên thi đang làm dở.
   * @returns {boolean} `true` nếu ghi thành công, `false` nếu lỗi JSON hoặc I/O.
   */
  writeSessionFile: (jsonText) => ipcRenderer.sendSync('exam-session:write', jsonText),

  /**
   * Xóa đồng bộ file phiên thi cục bộ sau khi hoàn tất nộp bài hoặc đăng xuất.
   *
   * @returns {boolean} `true` nếu xóa thành công (hoặc file không tồn tại), `false` nếu lỗi.
   */
  deleteSessionFile: () => ipcRenderer.sendSync('exam-session:delete'),

  /**
   * Nối đồng bộ 1 hoặc nhiều dòng log vào tệp `.log` của sinh viên (`client/data/logs/student/<logKey>.log`).
   *
   * @param {'student'} role Thư mục vai trò đích.
   * @param {string} logKey Khóa tệp hợp lệ (chỉ gồm `[a-zA-Z0-9._-]`).
   * @param {string} content Dòng hoặc khối log văn bản thuần.
   * @returns {boolean} `true` nếu ghi thành công, `false` nếu khóa không hợp lệ hoặc lỗi I/O.
   */
  appendRoleLog: (role, logKey, content) => ipcRenderer.sendSync('role-log:append', role, logKey, content),

  /**
   * Đọc đồng bộ nội dung tệp `.log` nhật ký của sinh viên.
   *
   * @param {'student'} role Thư mục vai trò nguồn.
   * @param {string} logKey Khóa tệp hợp lệ.
   * @returns {string | null} Nội dung tệp log hoặc `null` nếu chưa tồn tại.
   */
  readRoleLog: (role, logKey) => ipcRenderer.sendSync('role-log:read', role, logKey),

  /** Lấy địa chỉ/cổng Server C hiện tại và trạng thái kết nối. */
  getServerConfig: () => invokeClean('server-config:get'),

  /** Đổi địa chỉ/cổng Server C và khởi động lại cầu nối Client Native C. */
  connectServer: (config) => invokeClean('server-config:connect', config),
})
