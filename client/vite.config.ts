import { createLogger, defineConfig, loadEnv, type Plugin } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import net from 'node:net'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'

const DEFAULT_API_PROXY_TARGET = 'http://localhost:8080'
const GATEWAY_HEADER_SIZE = 16
const GATEWAY_MAGIC = 0x4d43
const GATEWAY_VERSION = 0x01
const GATEWAY_OP_BROADCAST = 0x80

interface PendingGatewayReq {
  resolve: (data: unknown) => void
  reject: (err: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface GatewayBridgeSession {
  socket: net.Socket | null
  connected: boolean
  connecting: Promise<void> | null
  seqCounter: number
  acc: Buffer
  pending: Map<number, PendingGatewayReq>
  sseClients: Set<ServerResponse>
}

function createTcpGatewayDevBridge(host: string, port: number): Plugin {
  const sessions = new Map<string, GatewayBridgeSession>()

  function getOrCreateSession(sessionId: string): GatewayBridgeSession {
    let session = sessions.get(sessionId)
    if (!session) {
      session = {
        socket: null,
        connected: false,
        connecting: null,
        seqCounter: 1,
        acc: Buffer.alloc(0),
        pending: new Map(),
        sseClients: new Set(),
      }
      sessions.set(sessionId, session)
    }
    return session
  }

  function rejectAllPending(session: GatewayBridgeSession, reason: string) {
    session.pending.forEach((entry, seqId) => {
      clearTimeout(entry.timer)
      entry.reject(new Error(reason))
      session.pending.delete(seqId)
    })
  }

  function ensureConnected(session: GatewayBridgeSession): Promise<void> {
    if (session.socket && session.connected) {
      return Promise.resolve()
    }
    if (session.connecting) {
      return session.connecting
    }

    session.connecting = new Promise<void>((resolve, reject) => {
      const sock = new net.Socket()
      session.socket = sock
      session.acc = Buffer.alloc(0)

      const onInitialError = (err: Error) => {
        session.connected = false
        session.connecting = null
        reject(new Error(`Không thể kết nối C Gateway (${host}:${port}): ${err.message}`))
      }

      sock.once('error', onInitialError)

      sock.connect(port, host, () => {
        sock.removeListener('error', onInitialError)
        session.connected = true
        session.connecting = null
        resolve()
      })

      sock.on('data', (chunk: Buffer) => {
        session.acc = Buffer.concat([session.acc, chunk])
        while (session.acc.length >= GATEWAY_HEADER_SIZE) {
          const magic = session.acc.readUInt16BE(0)
          const version = session.acc.readUInt8(2)
          if (magic !== GATEWAY_MAGIC || version !== GATEWAY_VERSION) {
            sock.destroy()
            return
          }
          const msgType = session.acc.readUInt8(3)
          const seqId = session.acc.readUInt32BE(4)
          const payloadLen = session.acc.readUInt32BE(12)
          const totalLen = GATEWAY_HEADER_SIZE + payloadLen
          if (session.acc.length < totalLen) {
            break
          }

          const payloadBuf = session.acc.subarray(GATEWAY_HEADER_SIZE, totalLen)
          let payloadData: unknown = null
          try {
            if (payloadLen > 0) {
              payloadData = JSON.parse(payloadBuf.toString('utf-8'))
            }
          } catch {
            payloadData = null
          }

          session.acc = session.acc.subarray(totalLen)

          if (msgType === GATEWAY_OP_BROADCAST) {
            const eventLine = `data: ${JSON.stringify(payloadData)}\n\n`
            session.sseClients.forEach((clientRes) => {
              clientRes.write(eventLine)
            })
          } else {
            const entry = session.pending.get(seqId)
            if (entry) {
              clearTimeout(entry.timer)
              session.pending.delete(seqId)
              if (
                payloadData &&
                typeof payloadData === 'object' &&
                (payloadData as { error?: boolean }).error === true
              ) {
                const errMsg =
                  (payloadData as { message?: string }).message || 'Lỗi xử lý yêu cầu từ máy chủ'
                entry.reject(new Error(errMsg))
              } else {
                entry.resolve(payloadData)
              }
            }
          }
        }
      })

      sock.on('error', (err: Error) => {
        session.connected = false
        rejectAllPending(session, `Lỗi kết nối C Gateway: ${err.message}`)
      })

      sock.on('close', () => {
        session.connected = false
        session.socket = null
        rejectAllPending(session, 'Kết nối tới C Gateway đã đóng')
      })
    })

    return session.connecting
  }

  async function sendRequest(
    session: GatewayBridgeSession,
    msgType: number,
    payload: unknown
  ): Promise<unknown> {
    await ensureConnected(session)
    if (!session.socket || !session.connected) {
      throw new Error('Chưa kết nối tới C Communication Engine (C Gateway)!')
    }

    const seqId = session.seqCounter++
    if (session.seqCounter > 0x7fffffff) {
      session.seqCounter = 1
    }

    const payloadBuf = Buffer.from(JSON.stringify(payload ?? {}), 'utf-8')
    const headerBuf = Buffer.alloc(GATEWAY_HEADER_SIZE)
    headerBuf.writeUInt16BE(GATEWAY_MAGIC, 0)
    headerBuf.writeUInt8(GATEWAY_VERSION, 2)
    headerBuf.writeUInt8(msgType & 0xff, 3)
    headerBuf.writeUInt32BE(seqId, 4)
    headerBuf.writeUInt32BE(0, 8)
    headerBuf.writeUInt32BE(payloadBuf.length, 12)

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (session.pending.has(seqId)) {
          session.pending.delete(seqId)
          reject(new Error(`Gateway request timeout (seq=${seqId}, msgType=0x${msgType.toString(16)})`))
        }
      }, 10000)

      session.pending.set(seqId, { resolve, reject, timer })
      session.socket!.write(Buffer.concat([headerBuf, payloadBuf]))
    })
  }

  function readJsonBody(req: IncomingMessage): Promise<{ msgType: number; payload?: unknown }> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf-8') || '{}'
          resolve(JSON.parse(raw) as { msgType: number; payload?: unknown })
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Invalid JSON request'))
        }
      })
      req.on('error', reject)
    })
  }

  return {
    name: 'mooc-tcp-gateway-bridge',
    configureServer(server) {
      server.httpServer?.on('close', () => {
        sessions.forEach((s) => {
          s.socket?.destroy()
          s.sseClients.forEach((sse) => {
            sse.end()
          })
        })
        sessions.clear()
      })

      server.middlewares.use('/__gateway', (req, res, next) => {
        const urlObj = new URL(req.url || '/', 'http://localhost')
        const rawSession = req.headers['x-gateway-session']
        const sessionId =
          (Array.isArray(rawSession) ? rawSession[0] : rawSession) ||
          urlObj.searchParams.get('session') ||
          'default'
        const session = getOrCreateSession(sessionId)

        if (req.method === 'GET' && urlObj.pathname === '/status') {
          res.setHeader('Content-Type', 'application/json')
          res.end(JSON.stringify({ connected: session.connected, host, port }))
          return
        }

        if (req.method === 'GET' && urlObj.pathname === '/events') {
          res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive',
          })
          res.write(': connected\n\n')
          session.sseClients.add(res)
          ensureConnected(session).catch(() => {})
          req.on('close', () => {
            session.sseClients.delete(res)
          })
          return
        }

        if (req.method === 'POST' && (urlObj.pathname === '/' || urlObj.pathname === '')) {
          void (async () => {
            try {
              const body = await readJsonBody(req)
              const result = await sendRequest(session, Number(body.msgType), body.payload ?? {})
              res.statusCode = 200
              res.setHeader('Content-Type', 'application/json')
              res.end(JSON.stringify(result ?? null))
            } catch (err) {
              res.statusCode = 400
              res.setHeader('Content-Type', 'application/json')
              res.end(
                JSON.stringify({
                  error: true,
                  message: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ Gateway',
                })
              )
            }
          })()
          return
        }

        next()
      })
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxyTarget = env.API_PROXY_TARGET || DEFAULT_API_PROXY_TARGET
  const gatewayHost = env.GATEWAY_HOST || '127.0.0.1'
  const gatewayPort = Number(env.GATEWAY_PORT || 9000)

  const customLogger = createLogger()
  const originalError = customLogger.error.bind(customLogger)
  customLogger.error = (msg, options) => {
    if (
      msg.includes('ws proxy socket error') &&
      (msg.includes('ECONNRESET') || msg.includes('ECONNABORTED') || msg.includes('EPIPE'))
    ) {
      return
    }
    originalError(msg, options)
  }

  return {
    customLogger,
    plugins: [
      tailwindcss(),
      react(),
      createTcpGatewayDevBridge(gatewayHost, gatewayPort),
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5173,
      proxy: {
        '/api': {
          target: proxyTarget,
          changeOrigin: true,
          secure: false,
          configure: (proxy) => {
            proxy.on('error', (err, _req, res) => {
              const code = (err as { code?: string }).code
              if (code === 'ECONNRESET' || code === 'ECONNABORTED' || code === 'ECONNREFUSED') {
                if ('writeHead' in res && !res.headersSent) {
                  res.writeHead(502, { 'Content-Type': 'application/json' })
                  res.end(
                    JSON.stringify({
                      success: false,
                      code: 'BACKEND_UNAVAILABLE',
                      message: 'mooc-clone Backend service is restarting or temporarily unavailable',
                    })
                  )
                }
              }
            })
          },
        },
        '/socket.io': {
          target: proxyTarget,
          ws: true,
          changeOrigin: true,
        },
      },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom', 'react-router-dom'],
            'vendor-query': ['@tanstack/react-query'],
            'vendor-charts': ['recharts'],
            'vendor-ui': ['lucide-react', 'clsx', 'tailwind-merge'],
            'vendor-emoji': ['emoji-picker-react'],
            'vendor-i18n': ['i18next', 'react-i18next', 'i18next-browser-languagedetector'],
            'vendor-socket': ['socket.io-client'],
          },
        },
      },
    },
  }
})
