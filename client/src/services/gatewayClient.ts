/**
 * C Communication Engine Client Adapter
 * Cầu nối giao tiếp giữa React UI và Electron Main Process qua kênh TCP Gateway thuần.
 */

export interface GatewayApi {
  request: <T = unknown>(msgType: number, payload?: unknown) => Promise<T>;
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

const BROWSER_SESSION_KEY = 'mooc-gateway-tab-id';
const AUTH_SESSION_STORAGE_KEY = 'mooc-auth-storage';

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

function getBrowserSessionId(): string {
  if (typeof window === 'undefined') return 'default';
  try {
    let id = window.sessionStorage.getItem(BROWSER_SESSION_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `tab-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      window.sessionStorage.setItem(BROWSER_SESSION_KEY, id);
    }
    return id;
  } catch {
    return 'default';
  }
}

export const gatewayClient = {
  /**
   * Kiểm tra xem ứng dụng đang chạy trong môi trường Electron Desktop hay không.
   */
  isDesktop(): boolean {
    return typeof window !== 'undefined' && !!window.gatewayApi?.isDesktop;
  },

  /**
   * Gửi một yêu cầu nghiệp vụ qua C Gateway và nhận phản hồi bất đồng bộ (Request-Response).
   */
  async request<T = unknown>(msgType: number, payload: unknown = {}): Promise<T> {
    const authCtx = readStoredAuthIdentity();
    const enrichedPayload =
      typeof payload === 'object' && payload !== null && !Array.isArray(payload)
        ? { ...authCtx, ...(payload as Record<string, unknown>) }
        : payload;

    if (this.isDesktop() && window.gatewayApi) {
      return window.gatewayApi.request<T>(msgType, enrichedPayload);
    }

    const response = await fetch('/__gateway', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Gateway-Session': getBrowserSessionId(),
      },
      body: JSON.stringify({ msgType, payload: enrichedPayload }),
    });

    const data = (await response.json().catch(() => null)) as
      | (T & { error?: boolean; message?: string })
      | null;

    if (!response.ok || (data && typeof data === 'object' && data.error === true)) {
      throw new Error(data?.message || 'Không thể kết nối tới C Communication Engine (C Gateway).');
    }

    return data as T;
  },

  /**
   * Lắng nghe các sự kiện Server Push / Room Broadcast từ C Gateway.
   */
  onBroadcast(callback: (data: unknown) => void): () => void {
    if (this.isDesktop() && window.gatewayApi) {
      return window.gatewayApi.onPush(callback);
    }
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      return () => {};
    }
    const source = new EventSource(
      `/__gateway/events?session=${encodeURIComponent(getBrowserSessionId())}`
    );
    source.onmessage = (event) => {
      try {
        callback(JSON.parse(event.data));
      } catch {
        // ignore malformed broadcast payload
      }
    };
    return () => {
      source.close();
    };
  },

  /**
   * Kiểm tra trạng thái kết nối tới C Gateway.
   */
  async getStatus(): Promise<{ connected: boolean; host: string; port: number }> {
    if (this.isDesktop() && window.gatewayApi) {
      return window.gatewayApi.getStatus();
    }
    try {
      const response = await fetch(
        `/__gateway/status?session=${encodeURIComponent(getBrowserSessionId())}`
      );
      if (response.ok) {
        return (await response.json()) as { connected: boolean; host: string; port: number };
      }
    } catch {
      // ignore network error when dev bridge unavailable
    }
    return { connected: false, host: '127.0.0.1', port: 9000 };
  },
};

