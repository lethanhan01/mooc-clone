# mooc-clone Client (Electron + React + C Native TCP)

Ứng dụng Desktop Client hợp nhất giao diện Electron + React + TypeScript + Vite tại gốc `client/` với lớp giao tiếp TCP thuần C11 (`client/native/`, chỉ gồm 2 file `.c` dùng `select()` đơn luồng và `-ljansson`).

## Cấu trúc thư mục

```text
client/
|-- package.json            # Script dev, desktop, type-check, build
|-- electron/
|   |-- main.cjs            # Tiến trình Electron chính (gọi ../native/build/exam_client)
|   `-- preload.cjs         # Bridge IPC giữa Electron và React UI
|-- src/                    # Giao diện React + TypeScript
|-- data/                   # [ignored] active_exam_session.json và logs/{student,teacher}/*.txt
|-- dist/                   # [ignored] Sản phẩm build Vite (dist/index.html)
`-- native/                 # Lớp Client Native thuần C (2 file .c + 1 .h)
    |-- Makefile            # Biên dịch -> client/native/build/
    |-- include/            # client.h
    |-- src/                # protocol.c (TCP socket + framing), main.c (select + JSON)
    |-- tests/              # test_client_backend.c (2 suites)
    `-- build/              # [ignored] exam_client, client_unit_tests
```

## Quy trình build và chạy

### 1. Biên dịch lớp C Native (Linux / WSL)

Cài phụ thuộc (chỉ cần lần đầu): `sudo apt-get install -y build-essential libjansson-dev`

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
