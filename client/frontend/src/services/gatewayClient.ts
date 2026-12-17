import type { ServerStatsDto } from '@/types';

/**
 * Cầu nối phía React UI tới Electron Main Process -> Client Backend C (TCP 4-byte).
 * Hoàn toàn không dùng HTTP hoặc REST API qua mạng.
 */
export interface GatewayApi {
  request: <T = unknown>(msgType: number, payload?: unknown) => Promise<T>;
  configureServer?: (host: string, port: number) => Promise<{ connected: boolean; host: string; port: number }>;
  getStatus: () => Promise<{ connected: boolean; host: string; port: number }>;
  onPush: (callback: (data: unknown) => void) => () => void;
  isDesktop: boolean;
}

declare global {
  interface Window {
    gatewayApi?: GatewayApi;
  }
}

export const GATEWAY_OPCODES = {
  SYS_HANDSHAKE: 0x00,
  AUTH_LOGIN_REQ: 0x01,
  AUTH_LOGIN_RESP: 0x02,
  AUTH_REGISTER_REQ: 0x03,
  AUTH_REGISTER_RESP: 0x04,
  ROOM_LIST_REQ: 0x10,
  ROOM_LIST_RESP: 0x11,
  ROOM_CREATE_REQ: 0x12,
  ROOM_CREATE_RESP: 0x13,
  ROOM_JOIN_REQ: 0x14,
  ROOM_JOIN_RESP: 0x15,
  EXAM_START_REQ: 0x20,
  EXAM_START_RESP: 0x21,
  EXAM_SUBMIT_REQ: 0x22,
  EXAM_SUBMIT_RESP: 0x23,
  BANK_LIST_REQ: 0x30,
  BANK_LIST_RESP: 0x31,
  BANK_MUTATE_REQ: 0x32,
  BANK_MUTATE_RESP: 0x33,
  STUDENT_ADMIN_REQ: 0x34,
  STUDENT_ADMIN_RESP: 0x35,
  ROOM_ADMIN_REQ: 0x36,
  ROOM_ADMIN_RESP: 0x37,
  SERVER_BROADCAST: 0x80,
  PING: 0xfe,
  PONG: 0xff,
} as const;

export type GatewayOpcode = (typeof GATEWAY_OPCODES)[keyof typeof GATEWAY_OPCODES];

const AUTH_SESSION_STORAGE_KEY = 'mooc-auth-storage';
const SERVER_TARGET_STORAGE_KEY = 'mooc-gateway-server-target';

export interface ServerTargetConfig {
  host: string;
  port: number;
}

function readStoredServerTarget(): ServerTargetConfig {
  const fallback: ServerTargetConfig = { host: '127.0.0.1', port: 8080 };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.sessionStorage.getItem(SERVER_TARGET_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ServerTargetConfig>;
    const host = typeof parsed.host === 'string' && parsed.host.trim() ? parsed.host.trim() : fallback.host;
    const port = Number(parsed.port);
    return { host, port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback.port };
  } catch {
    return fallback;
  }
}

function saveStoredServerTarget(target: ServerTargetConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(SERVER_TARGET_STORAGE_KEY, JSON.stringify(target));
  } catch {
    // ignore storage quota errors
  }
}

function readStoredAuthIdentity(): { username?: string; token?: string } {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as {
      state?: { user?: { username?: string; studentId?: string | null; token?: string } | null };
    };
    const user = parsed?.state?.user;
    if (!user) return {};
    const username = user.username || user.studentId || undefined;
    const token = user.token || undefined;
    return { ...(username ? { username } : {}), ...(token ? { token } : {}) };
  } catch {
    return {};
  }
}

export const gatewayClient = {
  isDesktop(): boolean {
    return typeof window !== 'undefined' && !!window.gatewayApi?.isDesktop;
  },

  async request<T = unknown>(msgType: number, payload: unknown = {}): Promise<T> {
    if (!this.isDesktop() || !window.gatewayApi) {
      throw new Error('Vui lòng chạy ứng dụng bằng Electron Desktop (npm run desktop) để kết nối TCP trực tiếp.');
    }
    const authCtx = readStoredAuthIdentity();
    const enrichedPayload =
      typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? { ...authCtx, ...(payload as Record<string, unknown>) }
        : payload;
    return window.gatewayApi.request<T>(msgType, enrichedPayload);
  },

  onBroadcast(callback: (data: unknown) => void): () => void {
    if (this.isDesktop() && window.gatewayApi) {
      return window.gatewayApi.onPush(callback);
    }
    return () => {};
  },

  getServerTarget(): ServerTargetConfig {
    return readStoredServerTarget();
  },

  async configureServer(host: string, port: number): Promise<{ connected: boolean; host: string; port: number }> {
    const cleanHost = host.trim() || '127.0.0.1';
    const cleanPort = Number(port) || 8080;
    const nextTarget: ServerTargetConfig = { host: cleanHost, port: cleanPort };
    saveStoredServerTarget(nextTarget);
    if (this.isDesktop() && window.gatewayApi?.configureServer) {
      return window.gatewayApi.configureServer(cleanHost, cleanPort);
    }
    throw new Error('Chỉ hỗ trợ đổi kết nối TCP trên ứng dụng Desktop (npm run desktop).');
  },

  async getStatus(): Promise<{ connected: boolean; host: string; port: number }> {
    if (this.isDesktop() && window.gatewayApi) {
      return window.gatewayApi.getStatus();
    }
    const target = readStoredServerTarget();
    return { connected: false, host: target.host, port: target.port };
  },

  async getServerStats(): Promise<ServerStatsDto> {
    return this.request<ServerStatsDto>(GATEWAY_OPCODES.PING, { action: 'stats' });
  },
};
