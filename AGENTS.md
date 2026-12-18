# AGENTS.md — mooc-clone (IT4062 Lập Trình Mạng)

## Kiến trúc & Bất biến cốt lõi

`mooc-clone` vận hành theo luồng 3 tầng qua TCP Socket tự thiết kế (**4 byte độ dài Big-Endian + payload văn bản UTF-8 `MsgBuf`**, không HTTP và không JSON trong mã nguồn C):

- **Server C11 (`server/`):** đa luồng `pthread` + timer thread 1 giây, lưu trữ SQLite3 WAL (`-lsqlite3 -pthread`), biên dịch `-Wall -Wextra -Werror -std=c11 -D_POSIX_C_SOURCE=200809L`. Luôn chạy từ thư mục `server/` (`cd server && make run`).
- **Client Native C11 (`client/native/`):** đơn luồng `select()`, **0 thư viện ngoài** (không `pthread`), giao tiếp với Electron qua `stdin`/`stdout` (`CFG`/`STS`/`RPC` <-> `READY`/`RES`/`PUSH`).
- **Desktop Client (`client/`):** Electron 45 (`.cjs`) + React 19 + TypeScript 5 (`strict: true`) + Vite 5 + Tailwind CSS v4 + TanStack Query v5 + Zustand (`teacher` / `student`).

## Bản đồ Quy chuẩn (Context Pointers)

- **Mã nguồn C11 (`.c`, `.h`):** áp dụng đầy đủ `R1`–`R5` tại [.agents/rules/c-best-practices.md](.agents/rules/c-best-practices.md) (tự động kích hoạt theo glob).
- **Frontend & Electron (`client/src/**`, `client/electron/**`):** áp dụng đầy đủ `F1`–`F5` tại [.agents/rules/frontend-electron.md](.agents/rules/frontend-electron.md) (tự động kích hoạt theo glob).
- **Tài liệu Markdown (`*.md`):** áp dụng `M1` tại [.agents/rules/markdown-standards.md](.agents/rules/markdown-standards.md) (tự động kích hoạt theo glob).
- **Tra cứu chi tiết (ví dụ đúng/sai, Doxygen, `Makefile`, Git/Commit `G1`):** xem [CONVENTIONS.md](CONVENTIONS.md).
- **Cài đặt và khởi chạy (Windows/WSL/Linux/LAN):** xem [README.md](README.md).

## Chính sách Boy Scout

- Mã nguồn viết mới tuân thủ **100%** quy chuẩn tương ứng.
- Khi sửa mã cũ, chuẩn hóa dần phần phạm vi chạm tới và giữ diff gọn theo đúng yêu cầu; không refactor tràn lan các tệp không liên quan.

## Hợp đồng đồng bộ đa tầng

- **Thay đổi opcode hoặc khóa payload `MsgBuf`:** cập nhật đồng thời cả 3 tầng:
  1. `server/include/protocol.h` (và handler tương ứng trong `server/src/`)
  2. `client/native/include/protocol.h` (và `client/native/src/` nếu ảnh hưởng bridge)
  3. `client/electron/main.cjs` (nếu đổi cú pháp `MsgBuf`), `client/src/api.ts` (`GATEWAY_OPCODES`), `client/src/types.ts`
- **Thay đổi schema SQLite3:** cập nhật đồng thời `server/sql/schema.sql` và bước migration `ensure_column_exists()` trong `server/src/core/db.c`.

## Chính sách tài liệu báo cáo

- Cập nhật `README.md`, `server/README.md`, hoặc `client/README.md` khi thay đổi cấu trúc thư mục hoặc cách build/chạy.
- Giữ nguyên [PHAN_CONG_CONG_VIEC.md](PHAN_CONG_CONG_VIEC.md) và [TONG_HOP_FILE_C_BACKEND.md](TONG_HOP_FILE_C_BACKEND.md); chỉ chỉnh sửa hai tài liệu báo cáo này khi người dùng yêu cầu trực tiếp.

## Tiêu chí hoàn thành trước khi bàn giao

1. **Thay đổi mã C (`server/` hoặc `client/native/`):** biên dịch sạch 0 cảnh báo (`-Werror`) và vượt qua toàn bộ unit test trên Linux/WSL bằng `make all && make test`. Khi thêm hoặc sửa logic protocol, `MsgBuf`, DB, phân quyền, chấm điểm hoặc `stdio_bridge`, bắt buộc bổ sung/cập nhật test tương ứng trong `server/tests/test_server.c` hoặc `client/native/tests/test_client_backend.c`.
2. **Thay đổi Frontend / Electron (`client/`):** vượt qua `npm --prefix client run type-check` và `npm --prefix client run build`.
3. **Thay đổi tài liệu `.md`:** không chứa đường dẫn tuyệt đối, không dead link, không raw emoji, cú pháp Mermaid hợp lệ.
4. **Sạch Git:** kiểm tra `git status` không lẫn tệp runtime/build/bí mật (`server/data/*.db*`, `server/logs/`, `server/build/`, `client/native/build/`, `client/dist/`, `client/.env`).
