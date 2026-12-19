const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

let agentProc = null
let agentReady = false
let isQuitting = false
let reqSeq = 1
const pending = new Map()

function toWslPath(winPath) {
  const real = fs.existsSync(winPath) ? fs.realpathSync(winPath) : path.resolve(winPath)
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(real)
  if (!m) return real.replace(/\\/g, '/')
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

function rejectAllPending(reason) {
  for (const [id, entry] of pending.entries()) {
    clearTimeout(entry.timer)
    entry.reject(new Error(reason))
    pending.delete(id)
  }
}

function startClientBackend() {
  if (agentProc && !agentProc.killed && agentReady) return Promise.resolve(agentProc)

  const binPath = path.join(__dirname, '..', 'native', 'build', 'exam_client')
  if (!fs.existsSync(binPath)) {
    return Promise.reject(new Error('Chưa biên dịch Client Native C. Hãy chạy: cd client/native && make'))
  }

  const realBin = fs.realpathSync(binPath)
  const cmd = process.platform === 'win32' ? 'wsl' : realBin
  const args = process.platform === 'win32' ? [toWslPath(realBin)] : []

  return new Promise((resolve, reject) => {
    let settled = false
    let stderrText = ''
    let stdoutAcc = Buffer.alloc(0)

    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    agentProc = child
    agentReady = false

    const failBoot = (msg) => {
      if (settled) return
      settled = true
      clearTimeout(bootTimer)
      reject(new Error(msg || 'Không thể kết nối đến server'))
    }

    const bootTimer = setTimeout(() => {
      failBoot('Không thể kết nối đến server')
      try {
        child.kill()
      } catch {
        // ignore
      }
    }, 5000)

    child.stdout.on('data', (chunk) => {
      stdoutAcc = Buffer.concat([stdoutAcc, chunk])
      while (true) {
        const nlIdx = stdoutAcc.indexOf(0x0a)
        if (nlIdx === -1) break

        const hdr = stdoutAcc.subarray(0, nlIdx).toString('utf8').replace(/\r$/, '').trim()
        if (!hdr) {
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
          continue
        }

        if (hdr === 'READY' || hdr.startsWith('READY ')) {
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
          agentReady = true
          if (!settled) {
            settled = true
            clearTimeout(bootTimer)
            resolve(child)
          }
          continue
        }

        if (hdr.startsWith('PUSH ')) {
          const parts = hdr.split(' ')
          const bodyLen = Math.max(0, Number.parseInt(parts[1] || '0', 10) || 0)
          if (stdoutAcc.length < nlIdx + 1 + bodyLen) break

          const bodyText = stdoutAcc.subarray(nlIdx + 1, nlIdx + 1 + bodyLen).toString('utf8')
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1 + bodyLen)
          try {
            const pushObj = JSON.parse(bodyText)
            if (pushObj && pushObj.eventType === 'SERVER_DISCONNECTED') {
              rejectAllPending(pushObj.message || 'Không thể kết nối đến server')
            }
            for (const win of BrowserWindow.getAllWindows()) {
              if (!win.isDestroyed()) win.webContents.send('gateway:push', pushObj)
            }
          } catch (err) {
            console.error('[DESKTOP] Lỗi parse JSON PUSH:', err)
          }
          continue
        }

        if (hdr.startsWith('RES ')) {
          const parts = hdr.split(' ')
          const id = Number.parseInt(parts[1] || '0', 10)
          const ok = parts[2] === '1'
          const bodyLen = Math.max(0, Number.parseInt(parts[3] || '0', 10) || 0)
          if (stdoutAcc.length < nlIdx + 1 + bodyLen) break

          const bodyText = stdoutAcc.subarray(nlIdx + 1, nlIdx + 1 + bodyLen).toString('utf8')
          stdoutAcc = stdoutAcc.subarray(nlIdx + 1 + bodyLen)
          const entry = pending.get(id)
          if (entry) {
            clearTimeout(entry.timer)
            pending.delete(id)
            if (ok) {
              try {
                entry.resolve(JSON.parse(bodyText || '{}'))
              } catch (err) {
                entry.reject(err)
              }
            } else {
              entry.reject(new Error(bodyText || 'Không thể kết nối đến server'))
            }
          }
          continue
        }

        stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
      }
    })

    child.stderr.on('data', (chunk) => {
      const errText = chunk.toString('utf8').trim()
      if (errText) {
        stderrText = errText
        console.error('[CLIENT-C]', errText)
      }
    })

    child.on('error', (err) => {
      agentReady = false
      if (agentProc === child) agentProc = null
      failBoot(err.message || 'Không thể kết nối đến server')
    })

    child.on('exit', () => {
      agentReady = false
      if (agentProc === child) agentProc = null
      const reason = stderrText || 'Không thể kết nối đến server'
      rejectAllPending(reason)
      if (!settled) {
        failBoot(reason)
      } else if (!isQuitting) {
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('gateway:push', { eventType: 'SERVER_DISCONNECTED', message: reason })
          }
        }
        dialog.showErrorBox('Lỗi kết nối máy chủ', `${reason}. Vui lòng bật lại server rồi mở ứng dụng.`)
        isQuitting = true
        app.quit()
      }
    })
  })
}

async function sendAgentRequest(msgType, payload = {}) {
  const child = await startClientBackend()
  const id = reqSeq++
  const bodyBuf = Buffer.from(JSON.stringify(payload ?? {}), 'utf8')
  const hdrBuf = Buffer.from(`RPC ${id} ${Number(msgType || 0)} ${bodyBuf.length}\n`, 'utf8')
  const packetBuf = Buffer.concat([hdrBuf, bodyBuf])

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error('Không thể kết nối đến server'))
      }
    }, 15000)

    pending.set(id, { resolve, reject, timer })
    child.stdin.write(packetBuf, (writeErr) => {
      if (writeErr) {
        clearTimeout(timer)
        pending.delete(id)
        reject(new Error('Không thể kết nối đến server'))
      }
    })
  })
}

const EXAM_SESSION_FILE = path.join(__dirname, '..', 'data', 'active_exam_session.json')

// Lưu/đọc/xóa trực tiếp 1 file JSON thật trên ổ đĩa (client/data/active_exam_session.json)
ipcMain.on('exam-session:read', (ev) => {
  try {
    ev.returnValue = fs.existsSync(EXAM_SESSION_FILE) ? fs.readFileSync(EXAM_SESSION_FILE, 'utf8') : null
  } catch {
    ev.returnValue = null
  }
})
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
ipcMain.on('exam-session:delete', (ev) => {
  try {
    if (fs.existsSync(EXAM_SESSION_FILE)) fs.unlinkSync(EXAM_SESSION_FILE)
    ev.returnValue = true
  } catch {
    ev.returnValue = false
  }
})

ipcMain.handle('gateway:request', (_ev, msgType, payload) =>
  sendAgentRequest(msgType, payload ?? {})
)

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

app.whenReady().then(async () => {
  try {
    await startClientBackend()
    createWindow()
  } catch (err) {
    dialog.showErrorBox('Lỗi kết nối máy chủ', err instanceof Error ? err.message : 'Không thể kết nối đến server')
    isQuitting = true
    app.quit()
  }

  app.on('activate', () => {
    if (agentReady && BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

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

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
