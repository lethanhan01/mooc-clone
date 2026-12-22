# Bộ Tệp Mẫu Excel (`.xlsx`) — `templates/`

Thư mục này chứa đầy đủ **3 tệp Excel mẫu (`.xlsx`)** khớp 1-1 với 3 điểm tải mẫu trên giao diện Desktop của `mooc-clone`. Toàn bộ tệp được sinh tự động từ nguồn dữ liệu duy nhất `EXCEL_TEMPLATES` trong [client/src/utils/excel.ts](../client/src/utils/excel.ts).

> **NOTE:** Hệ thống **chỉ chấp nhận định dạng Excel `.xlsx`** và chủ động từ chối `.csv` hoặc tệp văn bản đổi đuôi.

## Danh sách tệp mẫu

| Tệp | Trang sử dụng trên UI | Tên Sheet | Số dòng mẫu | Mục đích |
| :--- | :--- | :--- | :---: | :--- |
| [mau-nhap-sinh-vien.xlsx](mau-nhap-sinh-vien.xlsx) | Quản lý & nhập sinh viên (`/teacher/students`) | `SinhVien` | 5 | Tạo hàng loạt 5 tài khoản sinh viên mới (`20236001`..`20236005`), không trùng tài khoản demo trong [server/sql/seed.sql](../server/sql/seed.sql). |
| [mau-phan-cong-sinh-vien.xlsx](mau-phan-cong-sinh-vien.xlsx) | Phân công thí sinh vào phòng (`/teacher/rooms/:roomId/assign`) | `PhanCongSinhVien` | 5 | Minh họa đồng thời 2 nhánh nghiệp vụ: gắn 2 tài khoản có sẵn từ `seed.sql` (`20235760`, `20235761`) và tự tạo mới 3 tài khoản (`20236006`..`20236008`) rồi gắn vào phòng. |
| [mau-nhap-cau-hoi.xlsx](mau-nhap-cau-hoi.xlsx) | Nhập câu hỏi vào ngân hàng (`/teacher/question-banks/:bankId/import`) | `CauHoi` | 5 | Bao phủ đủ câu đơn lựa chọn (`SINGLE_CHOICE`), nhiều lựa chọn (`MULTIPLE_CHOICE`), Đúng/Sai 2 phương án và nhãn độ khó tiếng Việt (`Trung bình`). |

## Cấu trúc cột & quy tắc kiểm tra

### 1. Nhóm Sinh viên (`mau-nhap-sinh-vien.xlsx`, `mau-phan-cong-sinh-vien.xlsx`)

| Cột | Tiêu đề | Bắt buộc | Quy tắc kiểm tra |
| :---: | :--- | :---: | :--- |
| A | `MSSV / Tên đăng nhập` | Có | Không để trống; dùng làm `username` đăng nhập. |
| B | `Họ và tên` | Có | Không để trống; hiển thị làm `displayName`. |
| C | `Email` | Có | Không để trống và bắt buộc chứa ký tự `@`. |

### 2. Nhóm Câu hỏi (`mau-nhap-cau-hoi.xlsx`)

| Cột | Tiêu đề | Bắt buộc | Quy tắc kiểm tra |
| :---: | :--- | :---: | :--- |
| A | `Nội dung câu hỏi` | Có | Không để trống. |
| B..E | `Đáp án A` .. `Đáp án D` (hỗ trợ mở rộng tới `Đáp án H`) | Tối thiểu 2 ô có nội dung | Hỗ trợ từ 2 đến 8 phương án; bộ parser tự nhận diện tiêu đề `Đáp án A..H` / `Phương án A..H` / `Option A..H`. |
| F | `Đáp án đúng` | Có | Chữ cái `A..H` phân cách bởi `,`, `;` hoặc khoảng trắng (ví dụ `A`, `A,C`, `A,B,D`); mọi chữ cái phải trỏ tới phương án không trống. 1 đáp án tự suy thành `SINGLE_CHOICE`, từ 2 đáp án trở lên tự suy thành `MULTIPLE_CHOICE`. |
| G | `Độ khó` | Có | Chấp nhận `EASY` / `Dễ` / `De`, `MEDIUM` / `Trung bình` / `Trung binh` / `TB`, `HARD` / `Khó` / `Kho` (không phân biệt hoa/thường). |
| H | `Chủ đề` | Có | Không để trống. |

## Tái tạo & kiểm thử đồng bộ

Mỗi khi cập nhật `EXCEL_TEMPLATES` trong [client/src/utils/excel.ts](../client/src/utils/excel.ts), chạy lệnh sau từ thư mục gốc kho mã nguồn (yêu cầu Node >= 22.18):

```bash
npm --prefix client run generate:templates
npm --prefix client exec -- vitest run src/utils/excel.test.ts
```

Bộ kiểm thử [client/src/utils/excel.test.ts](../client/src/utils/excel.test.ts) đọc trực tiếp cả 3 tệp trong `templates/` để bảo đảm parse 0 lỗi và khớp 100% với mã nguồn UI.
