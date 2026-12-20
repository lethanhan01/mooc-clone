/**
 * @file vite.config.ts
 * @description Cấu hình Vite cho tầng giao diện Desktop (React 19 + TypeScript + Tailwind CSS v4).
 *
 * Lưu ý quan trọng khi chạy kèm Electron:
 * - Chế độ phát triển (dev): Vite chạy tại cổng 5173 và Electron nạp URL qua biến
 *   môi trường `ELECTRON_DEV_URL`.
 * - Chế độ đóng gói (production): `base: './'` bắt buộc dùng đường dẫn tương đối vì
 *   Electron mở trực tiếp tệp `dist/index.html` bằng giao thức `file://`.
 */

import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

// Chuẩn hóa đường dẫn thực của thư mục client/ (giải symlink/junction và thống nhất
// chữ hoa/thường ổ đĩa trên Windows/WSL) để tránh lệch đường dẫn khi resolve module và build.
const realRoot = fs.realpathSync(path.resolve(__dirname))

/**
 * Cấu hình chính xuất cho Vite bundler và dev server.
 *
 * @returns {import('vite').UserConfig} Đối tượng cấu hình Vite của ứng dụng client.
 */
export default defineConfig({
  // Gốc dự án frontend đã được chuẩn hóa đường dẫn vật lý.
  root: realRoot,
  // Dùng đường dẫn tương đối ('./') cho tài nguyên JS/CSS để Electron `loadFile()` hoạt động đúng.
  base: './',
  // Kích hoạt plugin Tailwind CSS v4 trước, sau đó là plugin React (JSX transform + Fast Refresh).
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      // Bí danh `@/` trỏ thẳng tới `client/src/` giúp import gọn và tránh `../../../`.
      '@': path.resolve(realRoot, 'src'),
    },
  },
  server: {
    // Cổng mặc định của Vite dev server (thường truyền vào `ELECTRON_DEV_URL`).
    port: 5173,
  },
  build: {
    // Thư mục đầu ra khớp với đường dẫn Electron nạp tại `main.cjs` (`../dist/index.html`).
    outDir: path.resolve(realRoot, 'dist'),
    // Xóa sạch sản phẩm build cũ trước mỗi lần build để không lẫn chunk lỗi thời.
    emptyOutDir: true,
    rollupOptions: {
      output: {
        // Tách riêng các thư viện lớn (vendor) thành 4 bundle cố định để dễ cache và
        // tránh cảnh báo bundle đơn quá nặng khi đóng gói ứng dụng React.
        manualChunks: {
          // Lõi React và bộ định tuyến giao diện.
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          // Quản lý trạng thái dữ liệu từ RPC/cache phía client.
          'vendor-query': ['@tanstack/react-query'],
          // Thư viện vẽ biểu đồ thống kê (kích thước lớn nên tách riêng).
          'vendor-charts': ['recharts'],
          // Bộ icon và tiện ích gộp class Tailwind CSS.
          'vendor-ui': ['lucide-react', 'clsx', 'tailwind-merge'],
        },
      },
    },
  },
})
