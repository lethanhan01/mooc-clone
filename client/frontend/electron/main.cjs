const { app, BrowserWindow, ipcMain } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

let agentProc = null
let reqSeq = 1
const pending = new Map()
let currentTarget = {
  host: process.env.TCP_HOST || '127.0.0.1',
  port: Number(process.env.TCP_PORT || 8080),
}

function toWslPath(winPath) {
  const real = fs.existsSync(winPath) ? fs.realpathSync(winPath) : path.resolve(winPath)
  const m = /^([a-zA-Z]):[\\/](.*)$/.exec(real)
  if (!m) return real.replace(/\\/g, '/')
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`
}

function escapeMsgVal(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/\r/g, '\\r').replace(/\n/g, '\\n')
}

function unescapeMsgVal(v) {
  let out = ''
  for (let i = 0; i < v.length; i++) {
    if (v[i] === '\\' && i + 1 < v.length) {
      const nxt = v[i + 1]
      if (nxt === 'n') { out += '\n'; i++; continue }
      if (nxt === 'r') { out += '\r'; i++; continue }
      if (nxt === '\\') { out += '\\'; i++; continue }
    }
    out += v[i]
  }
  return out
}

function encodeScalar(val) {
  if (val === null) return 'z:'
  if (typeof val === 'boolean') return val ? 'b:1' : 'b:0'
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return 'z:'
    return Number.isInteger(val) ? `i:${val}` : `f:${val}`
  }
  return `s:${escapeMsgVal(val)}`
}

function encodeMsgBuf(value) {
  const lines = []
  function walk(pfx, val) {
    if (Array.isArray(val)) {
      lines.push(`${pfx}#=${val.length}`)
      for (let i = 0; i < val.length; i++) {
        const el = val[i]
        if (el !== null && typeof el === 'object') {
          walk(`${pfx}${i}.`, el)
        } else if (el !== undefined) {
          lines.push(`${pfx}${i}=${encodeScalar(el)}`)
        }
      }
      return
    }
    if (val !== null && typeof val === 'object') {
      for (const [k, v] of Object.entries(val)) {
        if (v === undefined) continue
        if (v !== null && typeof v === 'object') {
          walk(`${pfx}${k}.`, v)
        } else {
          lines.push(`${pfx}${k}=${encodeScalar(v)}`)
        }
      }
    }
  }
  walk('', value)
  return lines.length > 0 ? `${lines.join('\n')}\n` : ''
}

function decodeMsgBuf(rawText) {
  const arrayLengths = new Map()
  const leaves = []

  const rawLines = rawText.split('\n')
  for (const rawLine of rawLines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line || line.startsWith('@')) continue
    const eq = line.indexOf('=')
    if (eq < 1) continue

    const key = line.slice(0, eq)
    const rhs = line.slice(eq + 1)

    if (key === '#' || key.endsWith('.#')) {
      const arrPath = key === '#' ? '' : key.slice(0, -2)
      arrayLengths.set(arrPath, Math.max(0, Number.parseInt(rhs, 10) || 0))
      continue
    }

    let val
    if (rhs.length >= 2 && rhs[1] === ':') {
      const tag = rhs[0]
      const body = rhs.slice(2)
      if (tag === 'i') val = Number.parseInt(body, 10)
      else if (tag === 'f') val = Number.parseFloat(body)
      else if (tag === 'b') val = body === '1' || body === 'true'
      else if (tag === 'z') val = null
      else val = unescapeMsgVal(body)
    } else {
      val = unescapeMsgVal(rhs)
    }
    leaves.push([key.split('.'), val])
  }

  const isArrPath = (segs, len) => arrayLengths.has(segs.slice(0, len).join('.'))
  const root = arrayLengths.has('') ? new Array(arrayLengths.get('')) : {}

  function ensureContainer(segs) {
    let cur = root
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i]
      if (cur[seg] === undefined || cur[seg] === null || typeof cur[seg] !== 'object') {
        const prefixStr = segs.slice(0, i + 1).join('.')
        cur[seg] = arrayLengths.has(prefixStr)
          ? new Array(arrayLengths.get(prefixStr))
          : {}
      }
      cur = cur[seg]
    }
    return cur
  }

  const sortedArrays = [...arrayLengths.entries()].sort((a, b) => {
    const da = a[0] === '' ? 0 : a[0].split('.').length
    const db = b[0] === '' ? 0 : b[0].split('.').length
    return da - db
  })
  for (const [arrPath] of sortedArrays) {
    if (arrPath === '') continue
    ensureContainer(arrPath.split('.'))
  }

  for (const [segs, val] of leaves) {
    let cur = root
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i]
      if (cur[seg] === undefined || cur[seg] === null || typeof cur[seg] !== 'object') {
        cur[seg] = isArrPath(segs, i + 1) ? [] : {}
      }
      cur = cur[seg]
    }
    cur[segs[segs.length - 1]] = val
  }

  return root
}

function rejectAllPending(reason) {
  for (const [id, entry] of pending.entries()) {
    clearTimeout(entry.timer)
    entry.reject(new Error(reason))
    pending.delete(id)
  }
}

function startClientBackend() {
  if (agentProc && !agentProc.killed) return agentProc

  const binPath = path.join(__dirname, '..', '..', 'backend', 'exam_client')
  if (!fs.existsSync(binPath)) {
    throw new Error('Chưa biên dịch Client Backend C. Hãy chạy: cd client/backend && make')
  }

  const realBin = fs.realpathSync(binPath)
  const cmd = process.platform === 'win32' ? 'wsl' : realBin
  const args =
    process.platform === 'win32'
      ? [toWslPath(realBin), currentTarget.host, String(currentTarget.port)]
      : [currentTarget.host, String(currentTarget.port)]

  const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
  agentProc = child

  let stdoutAcc = Buffer.alloc(0)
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

      if (hdr.startsWith('READY ')) {
        stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
        const parts = hdr.split(' ')
        console.log(`[DESKTOP] Client Backend C sẵn sàng -> ${parts[1] || '127.0.0.1'}:${parts[2] || '8080'}`)
        continue
      }

      if (hdr.startsWith('PUSH ')) {
        const parts = hdr.split(' ')
        const bodyLen = Math.max(0, Number.parseInt(parts[2] || '0', 10) || 0)
        if (stdoutAcc.length < nlIdx + 1 + bodyLen) break

        const bodyText = stdoutAcc.subarray(nlIdx + 1, nlIdx + 1 + bodyLen).toString('utf8')
        stdoutAcc = stdoutAcc.subarray(nlIdx + 1 + bodyLen)
        const pushObj = decodeMsgBuf(bodyText)
        for (const win of BrowserWindow.getAllWindows()) {
          if (!win.isDestroyed()) {
            win.webContents.send('gateway:push', pushObj)
          }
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
          if (ok) entry.resolve(decodeMsgBuf(bodyText))
          else entry.reject(new Error(bodyText || 'Lỗi giao tiếp TCP từ Client Backend C'))
        }
        continue
      }

      stdoutAcc = stdoutAcc.subarray(nlIdx + 1)
    }
  })

  child.stderr.on('data', (chunk) => {
    const errText = chunk.toString('utf8').trim()
    if (errText) console.error('[CLIENT-C]', errText)
  })

  child.on('exit', (code) => {
    if (agentProc === child) agentProc = null
    rejectAllPending(`Client Backend C đã dừng (mã ${code ?? 'null'})`)
  })

  return child
}

function sendAgentCommand(op, extra = {}) {
  let child
  try {
    child = startClientBackend()
  } catch (err) {
    return Promise.reject(err)
  }

  const id = reqSeq++
  const host = String(extra.host || currentTarget.host || '127.0.0.1').trim()
  const port = Number(extra.port || currentTarget.port || 8080)

  let packetBuf
  if (op === 'rpc') {
    const msgType = Number(extra.msgType || 0)
    const bodyStr = encodeMsgBuf(extra.payload ?? {})
    const bodyBuf = Buffer.from(bodyStr, 'utf8')
    const hdrBuf = Buffer.from(`RPC ${id} desktop-main ${msgType} ${host} ${port} ${bodyBuf.length}\n`, 'utf8')
    packetBuf = Buffer.concat([hdrBuf, bodyBuf])
  } else {
    const tag = op === 'config' ? 'CFG' : 'STS'
    packetBuf = Buffer.from(`${tag} ${id} desktop-main ${host} ${port}\n`, 'utf8')
  }

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) {
        pending.delete(id)
        reject(new Error('Quá thời gian phản hồi từ Client Backend C'))
      }
    }, 15000)

    pending.set(id, { resolve, reject, timer })
    child.stdin.write(packetBuf, (writeErr) => {
      if (writeErr) {
        clearTimeout(timer)
        pending.delete(id)
        reject(writeErr)
      }
    })
  })
}

ipcMain.handle('gateway:request', (_ev, msgType, payload) =>
  sendAgentCommand('rpc', {
    msgType,
    payload: payload ?? {},
    host: currentTarget.host,
    port: currentTarget.port,
  })
)

ipcMain.handle('gateway:config', async (_ev, host, port) => {
  const cleanHost = String(host || '127.0.0.1').trim()
  const cleanPort = Number(port || 8080)
  currentTarget = { host: cleanHost, port: cleanPort }
  return sendAgentCommand('config', { host: cleanHost, port: cleanPort })
})

ipcMain.handle('gateway:status', async () => {
  try {
    return await sendAgentCommand('status', { host: currentTarget.host, port: currentTarget.port })
  } catch {
    return { connected: false, host: currentTarget.host, port: currentTarget.port }
  }
})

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

app.whenReady().then(() => {
  try {
    startClientBackend()
  } catch (err) {
    console.error(String(err))
  }
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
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
