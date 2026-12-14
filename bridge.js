'use strict'

const net = require('node:net')
const { WebSocketServer } = require('ws')

const TARGET_HOST = process.env.TCP_HOST || '127.0.0.1'
const TARGET_PORT = Number(process.env.TCP_PORT || 8080)
const TLV_PORT = Number(process.env.GATEWAY_PORT || 9000)
const WS_PORT = Number(process.env.WS_PORT || 9001)

const TLV_HEADER_SIZE = 16
const TLV_MAGIC = 0x4d43
const TLV_VERSION = 0x01
const MAX_FRAME_SIZE = 4 * 1024 * 1024

function sendLengthPrefixed(sock, jsonStr) {
  const payload = Buffer.from(jsonStr, 'utf-8')
  if (payload.length === 0 || payload.length > MAX_FRAME_SIZE) return
  const header = Buffer.allocUnsafe(4)
  header.writeUInt32BE(payload.length, 0)
  sock.write(Buffer.concat([header, payload]))
}

function attachLengthPrefixedReader(sock, onFrame) {
  let acc = Buffer.alloc(0)
  sock.on('data', (chunk) => {
    acc = Buffer.concat([acc, chunk])
    while (acc.length >= 4) {
      const len = acc.readUInt32BE(0)
      if (len === 0 || len > MAX_FRAME_SIZE) {
        sock.destroy()
        return
      }
      if (acc.length < 4 + len) break
      const jsonStr = acc.subarray(4, 4 + len).toString('utf-8')
      acc = acc.subarray(4 + len)
      onFrame(jsonStr)
    }
  })
}

function encodeTlvFrame(msgType, seqId, payloadObj) {
  const payload = Buffer.from(JSON.stringify(payloadObj ?? null), 'utf-8')
  const header = Buffer.alloc(TLV_HEADER_SIZE)
  header.writeUInt16BE(TLV_MAGIC, 0)
  header.writeUInt8(TLV_VERSION, 2)
  header.writeUInt8(msgType & 0xff, 3)
  header.writeUInt32BE(seqId >>> 0, 4)
  header.writeUInt32BE(0, 8)
  header.writeUInt32BE(payload.length, 12)
  return Buffer.concat([header, payload])
}

/* 1. Cầu nối 1-1 cho Vite Dev Bridge / Electron (16-byte TLV :9000 <-> 4B Length TCP :8080) */
const tlvServer = net.createServer((clientSock) => {
  const backendSock = net.createConnection({ host: TARGET_HOST, port: TARGET_PORT })
  const pending = []
  let connected = false

  backendSock.on('connect', () => {
    connected = true
    while (pending.length > 0) sendLengthPrefixed(backendSock, pending.shift())
  })

  attachLengthPrefixedReader(backendSock, (jsonStr) => {
    try {
      const msg = JSON.parse(jsonStr)
      clientSock.write(encodeTlvFrame(Number(msg.msgType || 0), Number(msg.seqId || 0), msg.payload))
    } catch {
      clientSock.destroy()
    }
  })

  let acc = Buffer.alloc(0)
  clientSock.on('data', (chunk) => {
    acc = Buffer.concat([acc, chunk])
    while (acc.length >= TLV_HEADER_SIZE) {
      if (acc.readUInt16BE(0) !== TLV_MAGIC || acc.readUInt8(2) !== TLV_VERSION) {
        clientSock.destroy()
        return
      }
      const msgType = acc.readUInt8(3)
      const seqId = acc.readUInt32BE(4)
      const payloadLen = acc.readUInt32BE(12)
      if (payloadLen > MAX_FRAME_SIZE) {
        clientSock.destroy()
        return
      }
      if (acc.length < TLV_HEADER_SIZE + payloadLen) break
      const raw = acc.subarray(TLV_HEADER_SIZE, TLV_HEADER_SIZE + payloadLen).toString('utf-8')
      acc = acc.subarray(TLV_HEADER_SIZE + payloadLen)
      let payload = {}
      try {
        payload = raw ? JSON.parse(raw) : {}
      } catch {
        payload = {}
      }
      const envelope = JSON.stringify({ msgType, seqId, payload })
      if (connected) sendLengthPrefixed(backendSock, envelope)
      else pending.push(envelope)
    }
  })

  const cleanup = () => {
    if (!clientSock.destroyed) clientSock.destroy()
    if (!backendSock.destroyed) backendSock.destroy()
  }
  clientSock.on('close', cleanup)
  clientSock.on('error', cleanup)
  backendSock.on('close', cleanup)
  backendSock.on('error', cleanup)
})

tlvServer.listen(TLV_PORT, '127.0.0.1', () => {
  console.log(`[BRIDGE] TCP Gateway Bridge (16B TLV) listening on 127.0.0.1:${TLV_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`)
})

/* 2. Cầu nối 1-1 WebSocket <-> TCP (ws :9001 <-> 4B Length TCP :8080) */
const wss = new WebSocketServer({ host: '0.0.0.0', port: WS_PORT })
wss.on('connection', (ws) => {
  const backendSock = net.createConnection({ host: TARGET_HOST, port: TARGET_PORT })
  const pending = []
  let connected = false

  backendSock.on('connect', () => {
    connected = true
    while (pending.length > 0) sendLengthPrefixed(backendSock, pending.shift())
  })

  attachLengthPrefixedReader(backendSock, (jsonStr) => {
    if (ws.readyState === ws.OPEN) ws.send(jsonStr)
  })

  ws.on('message', (data) => {
    const jsonStr = typeof data === 'string' ? data : data.toString('utf-8')
    if (connected) sendLengthPrefixed(backendSock, jsonStr)
    else pending.push(jsonStr)
  })

  const cleanup = () => {
    if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) ws.close()
    if (!backendSock.destroyed) backendSock.destroy()
  }
  ws.on('close', cleanup)
  ws.on('error', cleanup)
  backendSock.on('close', cleanup)
  backendSock.on('error', cleanup)
})

console.log(`[BRIDGE] WebSocket Bridge listening on ws://0.0.0.0:${WS_PORT} -> ${TARGET_HOST}:${TARGET_PORT}`)
