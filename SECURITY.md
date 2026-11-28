# Chính sách Bảo mật (Security Policy)

## 1. Nguyên tắc cốt lõi

**Facebook Fanpage Assistant** tuân thủ nguyên tắc **Least Privilege** và **Local-First Privacy**:

- **Không có backend / cloud server**: Toàn bộ dữ liệu cấu hình, trạng thái tác vụ, lịch sử và kết quả được lưu cục bộ trong `browser.storage.local`.
- **Không thu thập thông tin xác thực**: Không bao giờ đọc cookie Facebook, không truy cập hoặc xuất session token, không lưu mật khẩu.
- **Không sử dụng `<all_urls>`**: Chỉ giới hạn `host_permissions` trong phạm vi `https://www.facebook.com/*`, `https://m.facebook.com/*`, `https://web.facebook.com/*`.
- **Không thực thi mã từ xa**: Không dùng `eval`, `new Function`, hoặc tải script từ bên ngoài gói Extension. Tuân thủ nghiêm ngặt Manifest V3 CSP.
- **Không tự động vượt rào cản nền tảng**: Không vượt CAPTCHA, không giả lập fingerprint, không gọi private Facebook API không công bố, không tự động Like hàng loạt.

## 2. Quyền Extension được yêu cầu

| Quyền | Mục đích sử dụng |
|---|---|
| `storage` | Lưu cài đặt, danh sách Fanpage, checkpoint tác vụ và lịch sử cục bộ |
| `sidePanel` | Hiển thị giao diện điều khiển chính trong Browser Side Panel |
| `scripting` | Tiêm Content Script có kiểm soát khi cần khôi phục kết nối trên tab Facebook |
| `activeTab` | Nhận diện tab Facebook đang mở khi người dùng thao tác trực tiếp |
| `tabs` | Mở/tái sử dụng tab do Extension quản lý để điều hướng tới Fanpage theo yêu cầu người dùng và phát hiện đóng/điều hướng tab |
| `host_permissions` (Facebook) | Đọc DOM bài viết đang hiển thị trên Fanpage mục tiêu và xác minh trạng thái tương tác |

Chi tiết xem [ADR-008-extension-permissions.md](./docs/adr/ADR-008-extension-permissions.md) và [SECURITY_ARCHITECTURE.md](./docs/architecture/SECURITY_ARCHITECTURE.md).

## 3. Bảo vệ dữ liệu & Phòng chống lỗ hổng

- **XSS Prevention**: Không sử dụng `dangerouslySetInnerHTML` với dữ liệu từ Facebook. Mọi chuỗi trích xuất đều được sanitize và render dưới dạng text thuần.
- **CSV Formula Injection**: Mọi ô CSV bắt đầu bằng `=`, `+`, `-`, `@`, `\t`, `\r` đều được trung hòa bằng tiền tố an toàn trước khi xuất.
- **URL Validation**: Từ chối mọi URL có hostname giả mạo Facebook (ví dụ: `facebook.com.evil.example`, `notfacebook.com`) và chỉ chấp nhận giao thức `https:`.
- **Message Validation**: Mọi thông điệp nội bộ giữa Side Panel, Background và Content Script đều được xác thực bằng Zod schema và kiểm tra `sender.id === runtime.id`.

## 4. Báo cáo lỗ hổng bảo mật

Nếu bạn phát hiện lỗ hổng bảo mật, vui lòng không mở issue công khai chứa mã khai thác. Hãy gửi báo cáo chi tiết (mô tả, bước tái hiện, mức độ ảnh hưởng) tới đội ngũ phát triển qua kênh bảo mật của repository để được xử lý trong vòng 72 giờ.
