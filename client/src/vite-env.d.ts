/**
 * @file vite-env.d.ts
 * @description Khai báo kiểu TypeScript cho môi trường build Vite và các biến môi trường `import.meta.env`.
 *
 * Lưu ý:
 * - Tệp này chỉ phục vụ trình biên dịch TypeScript (`type-check`), không sinh ra mã JavaScript khi build.
 * - Dòng triple-slash reference giúp TypeScript nhận diện import tài nguyên tĩnh (`.css`, `.svg`, `.png`...) do Vite xử lý.
 */
/// <reference types="vite/client" />

/**
 * Mở rộng kiểu các biến môi trường được phép đọc qua `import.meta.env`.
 *
 * @property VITE_API_URL - URL API tùy chọn nếu chạy chế độ tham chiếu cấu hình từ môi trường Vite (luồng chính Desktop vẫn đi qua Electron IPC -> TCP Socket).
 * @property API_PROXY_TARGET - Địa chỉ đích tùy chọn cho cấu hình proxy trong môi trường phát triển.
 */
interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly API_PROXY_TARGET?: string
}

/**
 * Gắn giao diện `ImportMetaEnv` vào đối tượng toàn cục `ImportMeta` của chuẩn ES module trong TypeScript.
 */
interface ImportMeta {
  readonly env: ImportMetaEnv
}
