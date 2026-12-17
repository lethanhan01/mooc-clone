# mooc-clone Client (Electron + React + C Native TCP)

Ứng dụng Desktop Client hợp nhất giao diện Electron + React + TypeScript + Vite tại gốc `client/` với lớp giao tiếp TCP thuần C11 (`client/native/`, dùng `select()` đơn luồng, không `pthread`, 0 thư viện ngoài).

## Cấu trúc thư mục

```text
client/
|-- package.json            # Script dev, desktop, type-check, build
|-- electron/
|   |-- main.cjs            # Tiến trình Electron chính (gọi ../native/build/exam_client)
|   `-- preload.cjs         # Bridge IPC giữa Electron và React UI
|-- src/                    # Giao diện React + TypeScript
|-- dist/                   # [ignored] Sản phẩm build Vite (dist/index.html)
`-- native/                 # Lớp Client Native thuần C (TCP socket + select())
    |-- Makefile            # Biên dịch tường minh -> client/native/build/
    |-- include/            # client_agent.h, protocol.h
    |-- src/                # main.c, protocol.c, tcp_session.c, stdio_bridge.c
    |-- tests/              # test_client_backend.c (2 suites)
    `-- build/              # [ignored] exam_client, client_unit_tests, obj/
```

## Quy trình build và chạy

### 1. Biên dịch lớp C Native (Linux / WSL)

```bash
cd client/native && make all && make test
```

Hoặc từ thư mục gốc repository ([Makefile](../Makefile)):

```bash
make client-native && make test-client
```

### 2. Chạy ứng dụng Desktop UI

```bash
cd client
npm install                 # Chỉ cần chạy lần đầu hoặc khi đổi dependency
npm run type-check          # Kiểm tra TypeScript (tsc --noEmit)
npm run build               # Build giao diện ra client/dist/
npm run desktop             # Build dist/ và mở cửa sổ Electron
npm run dev                 # Chạy Vite dev server (phát triển UI)
```

## Lưu ý tích hợp

- [electron/main.cjs](electron/main.cjs) tự nạp giao diện từ `dist/index.html` và khởi chạy binary `native/build/exam_client` (tự chuyển đường dẫn sang WSL `/mnt/...` khi chạy trên Windows).
- Luôn biên dịch `client/native/build/exam_client` trước khi mở `npm run desktop`.
- Xem thêm chi tiết kỹ thuật tại [TONG_HOP_FILE_C_BACKEND.md](../TONG_HOP_FILE_C_BACKEND.md) và [PHAN_CONG_CONG_VIEC.md](../PHAN_CONG_CONG_VIEC.md).
