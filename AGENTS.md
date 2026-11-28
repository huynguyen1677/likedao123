# AGENTS.md — Quy định dành cho AI Agent

Tài liệu này quy định nguyên tắc bắt buộc khi AI Agent thiết kế, phát triển, kiểm thử và bảo trì dự án **Facebook Fanpage Assistant**.

## 1. Bắt buộc đọc trước khi thực hiện

1. Đọc [PROJECT_STATUS.md](./docs/PROJECT_STATUS.md) và [TASKS.md](./docs/TASKS.md) để nắm trạng thái hiện tại và ticket kế tiếp.
2. Đọc tài liệu yêu cầu liên quan trong `docs/requirements/`, kiến trúc trong `docs/architecture/` và các ADR liên quan trong `docs/adr/`.
3. Kiểm tra implementation và test hiện có trước khi đề xuất thay đổi.

## 2. Nguyên tắc kiến trúc & phạm vi

- Tuân thủ tuyệt đối các ADR đã được chấp thuận ([DECISION_LOG.md](./docs/DECISION_LOG.md)).
- Không tự ý thay đổi technology stack hoặc kiến trúc khi chưa có ADR cập nhật.
- Giữ ranh giới chặt chẽ giữa các lớp:
  - `src/domain/`: Thuần TypeScript, không phụ thuộc React hoặc Browser API.
  - `src/adapters/facebook/`: Tách biệt hoàn toàn logic DOM Facebook.
  - `entrypoints/background.ts`: Điều phối tác vụ, không giả định Service Worker chạy liên tục.
  - `entrypoints/sidepanel/`: Giao diện, không phân tích DOM Facebook trực tiếp.
- Không viết code ngoài phạm vi ticket đang thực hiện.
- Không tạo file, abstraction hoặc module thừa thãi.
- Không hardcode dữ liệu nghiệp vụ hoặc selector rải rác ngoài Facebook Adapter.

## 3. Nguyên tắc bảo mật & an toàn tương tác (Bất biến)

- Không bao giờ vô hiệu hóa các quy tắc an toàn bắt buộc:
  - Không hủy Like đã có (`ALREADY_LIKED`).
  - Không ghi đè cảm xúc khác (`LOVE`, `CARE`, `HAHA`, `WOW`, `SAD`, `ANGRY` → `ALREADY_REACTED`).
  - Không tự động Like hàng loạt; mọi lượt Like đều yêu cầu người dùng xác nhận riêng cho từng bài.
  - Không xử lý nhầm tương tác bình luận, quảng cáo, bài viết từ trang khác.
- Không lưu mật khẩu, không đọc cookie Facebook, không trích xuất session token, không gửi dữ liệu ra máy chủ ngoài.
- Không gọi private Facebook API không công bố, không vượt CAPTCHA hoặc cơ chế chống spam.
- Dừng tác vụ liên quan ngay khi phát hiện `FACEBOOK_LOGIN_REQUIRED`, `PLATFORM_RESTRICTION` hoặc CAPTCHA.
- Sanitize toàn bộ nội dung đọc từ Facebook trước khi hiển thị và phòng chống CSV Formula Injection khi xuất file.

## 4. Quy định kiểm thử & Quality Gates

- Không tạo test giả, không mock thay thế toàn bộ implementation để báo hoàn thành.
- Không xóa hoặc bỏ qua test thất bại (`skip`, `only`) để qua Quality Gate.
- Không sửa test nhằm che giấu lỗi implementation.
- Mọi milestone phải chạy và vượt qua:
  ```bash
  pnpm lint
  pnpm typecheck
  pnpm test
  pnpm build
  ```
- Không sử dụng trạng thái `DONE` khi chưa có bằng chứng kiểm thử và build đạt yêu cầu.

## 5. Quy trình làm việc & báo cáo

- Thực hiện đúng quy trình 16 bước cho mỗi ticket (đọc yêu cầu → ADR → kiểm tra code → phạm vi → kế hoạch ngắn → implement → test → Quality Gates → review → security → docs → TASKS.md → PROJECT_STATUS.md → commit → báo cáo → tiếp tục).
- Báo cáo tiến độ theo mẫu chuẩn (Task ID, Status, Implementation, Files Changed, Tests Executed, Test Results, Build Result, Security Review, Acceptance Criteria, Remaining Issues, Blockers, Commit, Next Task).
- Báo cáo trung thực mọi blocker và giới hạn chưa thể xác minh trên Facebook thực tế; tiếp tục các ticket độc lập khi một ticket bị block.
- Không hỏi lại các quyết định đã chốt trong ADR/PRD; chỉ hỏi khi có quyết định nghiệp vụ hoặc kiến trúc thực sự chưa được xác định.
- Sử dụng Conventional Commits (`feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`, `build:`, `ci:`, `perf:`).
