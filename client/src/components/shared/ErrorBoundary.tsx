/**
 * @file ErrorBoundary.tsx
 * @description Class component bắt lỗi runtime trong quá trình render/lifecycle của cây React con
 * (Error Boundary theo chuẩn React — hiện bắt buộc viết dạng class vì chưa có hook thay thế).
 *
 * Luồng xử lý khi xảy ra exception bên trong `children`:
 * 1. `getDerivedStateFromError(error)` chạy đồng bộ trong pha render để bật `hasError = true`,
 *    ngăn toàn bộ ứng dụng trắng màn hình (white screen of death) và chuyển sang UI dự phòng.
 * 2. `componentDidCatch(error, errorInfo)` chạy ở pha commit để lưu `componentStack`, ghi log
 *    console và báo ngược lên callback `onError` (nếu caller muốn gửi log giám sát).
 * 3. Khi `resetKeys` thay đổi (ví dụ người dùng chuyển route/tab khác), `componentDidUpdate`
 *    tự động reset về `INITIAL_STATE` để thử render lại nhánh giao diện mới.
 * 4. Người dùng có 2 nút khắc phục: "Thử tải lại" (`handleReset`) hoặc "Về trang chủ" (`handleHome`).
 *    Ở chế độ phát triển (`import.meta.env.DEV`), giao diện mở thêm nút xem chi tiết stack trace.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RefreshCw, Home, ChevronDown } from 'lucide-react'

/**
 * Thuộc tính đầu vào cho component `ErrorBoundary`.
 */
export interface ErrorBoundaryProps {
  /** Cây React con được bảo vệ khỏi lỗi render/lifecycle chưa bắt. */
  children: ReactNode; fallbackTitle?: string; fallbackMessage?: string; onReset?: () => void
  /** Callback điều hướng về trang chủ tùy chỉnh; nếu bỏ trống sẽ gán `window.location.href = '/'`. */
  onNavigateHome?: () => void; onError?: (error: Error, errorInfo: ErrorInfo) => void; resetKeys?: Array<unknown>
}
/**
 * Trạng thái nội bộ của `ErrorBoundary`:
 * - `hasError`: cờ đang hiển thị giao diện fallback thay cho `children`.
 * - `error`: đối tượng lỗi gốc do React truyền vào.
 * - `errorInfo`: chứa `componentStack` để truy vết component phát sinh lỗi.
 * - `showDetails`: bật/tắt khung hiển thị chi tiết stack trace trong môi trường DEV.
 */
interface ErrorBoundaryState { hasError: boolean; error: Error | null; errorInfo: ErrorInfo | null; showDetails: boolean }
/** Trạng thái sạch dùng khi khởi tạo và khi reset lại Error Boundary. */
const INITIAL_STATE: ErrorBoundaryState = { hasError: false, error: null, errorInfo: null, showDetails: false }

/**
 * Điều hướng an toàn về trang chủ theo môi trường:
 * - Trên Electron Desktop (`isDesktop`) hoặc giao thức `file:` (dùng `HashRouter`): đổi `hash = '#/'` để tránh nhảy ra gốc ổ đĩa `file:///`.
 * - Trên trình duyệt HTTP (`BrowserRouter`): gán `href = '/'`.
 */
export function resolveHomeNavigation(
  loc: Pick<Location, 'protocol' | 'hash' | 'href'>,
  isDesktop = typeof window !== 'undefined' && Boolean((window as Window & { gatewayApi?: { isDesktop?: boolean } }).gatewayApi?.isDesktop)
) {
  if (isDesktop || loc.protocol === 'file:' || loc.hash.startsWith('#/')) {
    loc.hash = '#/'
    return
  }
  loc.href = '/'
}

/**
 * Component chắn lỗi toàn cục hoặc theo từng vùng layout trong ứng dụng.
 *
 * Lưu ý cho sinh viên bảo vệ:
 * - ErrorBoundary chỉ bắt lỗi trong pha render, lifecycle method và constructor của component con.
 * - Nó KHÔNG bắt lỗi bất đồng bộ (`setTimeout`, `Promise` rejection) hay lỗi trong event handler.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = INITIAL_STATE
  /**
   * Lifecycle tĩnh của React: được gọi ngay khi một component con ném lỗi trong lúc render.
   * Trả về state mới để lần render tiếp theo hiển thị UI dự phòng (`role="alert"`).
   *
   * @param error Lỗi vừa bị ném từ cây con.
   * @returns State mới với `hasError: true` và giữ lại `error` (reset `errorInfo`/`showDetails`).
   */
  public static getDerivedStateFromError(error: Error): ErrorBoundaryState { return { ...INITIAL_STATE, hasError: true, error } }
  /**
   * Lifecycle ghi nhận thông tin bổ sung sau khi lỗi đã được bắt và UI fallback đã commit.
   *
   * Side-effect: cập nhật `errorInfo` vào state, in `console.error` và gọi `props.onError`.
   *
   * @param error Lỗi gốc phát sinh.
   * @param errorInfo Đối tượng chứa `componentStack` chỉ rõ vị trí component lỗi.
   */
  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    this.setState({ errorInfo })
    console.error('[ErrorBoundary caught error]:', error, errorInfo)
    this.props.onError?.(error, errorInfo)
  }
  /**
   * Tự động xóa trạng thái lỗi nếu mảng `resetKeys` có bất kỳ phần tử nào thay đổi
   * so với lần render trước (ví dụ người dùng điều hướng sang URL khác khi đang bị màn hình lỗi).
   *
   * @param prevProps Props của lần render trước để so sánh từng phần tử trong `resetKeys`.
   */
  public componentDidUpdate(prevProps: ErrorBoundaryProps) {
    if (this.state.hasError && this.props.resetKeys?.some((k, i) => k !== prevProps.resetKeys?.[i])) this.setState(INITIAL_STATE)
  }
  /**
   * Xử lý nút "Thử tải lại": gọi `onReset` nếu caller cung cấp và reset state về ban đầu;
   * nếu không có `onReset` thì reload cứng toàn trang (`window.location.reload()`).
   */
  private handleReset = () => { this.props.onReset?.(); this.setState(INITIAL_STATE); if (!this.props.onReset) window.location.reload() }
  /**
   * Xử lý nút "Về trang chủ": dọn state lỗi rồi gọi `onNavigateHome`, hoặc fallback điều hướng
   * cứng về `'/'` nếu không truyền callback.
   */
  private handleHome = () => { this.setState(INITIAL_STATE); if (this.props.onNavigateHome) this.props.onNavigateHome(); else resolveHomeNavigation(window.location) }

  /**
   * Nếu không có lỗi, trả nguyên `this.props.children`. Ngược lại dựng thẻ cảnh báo thân thiện
   * với hai nút khắc phục và khung chi tiết stack trace chỉ hiện ở chế độ DEV.
   */
  public render() {
    if (!this.state.hasError) return this.props.children
    return (
      /* Khối alert dùng aria-live="assertive" để trình đọc màn hình báo ngay khi gặp sự cố */
      <div role="alert" aria-live="assertive" className="flex min-h-[400px] w-full flex-col items-center justify-center rounded-2xl border border-status-danger-border bg-surface-card p-8 text-center shadow-glass">
        <div className="flex h-16 w-16 items-center justify-center rounded-full bg-status-danger-bg text-status-danger-fg"><AlertTriangle className="h-8 w-8" /></div>
        <h2 className="mt-4 text-xl font-bold text-fg-primary">{this.props.fallbackTitle || 'Đã có sự cố xảy ra / An unexpected error occurred'}</h2>
        <p className="mt-2 max-w-md text-sm text-fg-secondary">{this.props.fallbackMessage || 'Đã xảy ra lỗi không mong muốn khi hiển thị nội dung này. Vui lòng thử tải lại trang.'}</p>
        {/* Hai hành động khôi phục: thử tải lại vùng lỗi hoặc quay về trang chủ */}
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={this.handleReset} className="inline-flex items-center gap-2 rounded-xl border border-line-subtle bg-surface-sunken px-4 py-2 text-sm font-medium text-fg-primary hover:bg-surface-card-hover transition-colors cursor-pointer">
            <RefreshCw className="h-4 w-4" /> Thử tải lại / Reload
          </button>
          <button type="button" onClick={this.handleHome} className="inline-flex items-center gap-2 rounded-xl bg-action-primary px-4 py-2 text-sm font-semibold text-action-primary-fg hover:bg-action-primary-hover transition-colors cursor-pointer">
            <Home className="h-4 w-4" /> Về trang chủ / Home
          </button>
        </div>
        {/* Chỉ phơi bày message + componentStack khi chạy môi trường DEV để tránh lộ thông tin nhạy cảm */}
        {import.meta.env.DEV && this.state.error && (
          <div className="mt-6 w-full max-w-2xl text-left">
            <button type="button" onClick={() => this.setState((s) => ({ showDetails: !s.showDetails }))} className="flex items-center gap-1 text-xs text-status-danger-fg hover:underline cursor-pointer">
              <ChevronDown className="h-3 w-3" /> Chi tiết lỗi (Chỉ hiển thị ở chế độ DEV)
            </button>
            {this.state.showDetails && (
              <pre className="mt-2 max-h-60 overflow-auto rounded-xl border border-status-danger-border bg-surface-sunken p-4 font-mono text-xs text-status-danger-fg whitespace-pre-wrap">
                {this.state.error.toString()}{'\n\n'}{this.state.errorInfo?.componentStack}
              </pre>
            )}
          </div>
        )}
      </div>
    )
  }
}
