# Facebook Fanpage Assistant

**Facebook Fanpage Assistant** là Browser Extension (Manifest V3) hỗ trợ người dùng trên **Chrome** và **Microsoft Edge** tìm kiếm, lọc và xác nhận tương tác (Like) với các bài viết trên một hoặc nhiều Facebook Fanpage trong khoảng thời gian xác định.

> **An toàn & Minh bạch**: Extension hoạt động hoàn toàn cục bộ trên trình duyệt của người dùng, sử dụng phiên Facebook hiện tại, không thu thập dữ liệu cá nhân, không tự động Like hàng loạt và luôn yêu cầu người dùng xác nhận từng bài viết.

## Tính năng chính

- **Giao diện Side Panel hiện đại**: Hỗ trợ tiếng Việt (mặc định) và tiếng Anh, Light/Dark/System theme, điều hướng bàn phím, 5 màn hình (Trang chủ, Tiến trình, Danh sách bài viết, Lịch sử, Cài đặt).
- **Quản lý đường dẫn đa nguồn**: Dán nhiều URL (mỗi dòng 1 link), nhập từ file `.txt` / `.csv`, chuẩn hóa URL, loại bỏ tracking parameters, phát hiện link sai/trùng lặp, phân loại link Fanpage/Post/Photo/Video/Reel/Share.
- **Lọc khoảng thời gian chính xác**: Hỗ trợ múi giờ mặc định `Asia/Ho_Chi_Minh` (tùy chỉnh được), chuẩn hóa UTC/ISO 8601, phân tích định dạng ngày Facebook tiếng Việt & tiếng Anh, đánh dấu `UNKNOWN_DATE` khi không đủ tin cậy.
- **Quy tắc an toàn bất biến**:
  - Bỏ qua bài đã Like (`ALREADY_LIKED`) — không hủy Like.
  - Giữ nguyên cảm xúc khác (`Love`, `Care`, `Haha`, `Wow`, `Sad`, `Angry` → `ALREADY_REACTED`).
  - Xử lý đúng bài ghim theo khoảng thời gian.
  - Khử trùng lặp theo Facebook Post ID / Canonical URL.
  - Không nhận nhầm bình luận, quảng cáo, bài viết gợi ý.
  - Xác nhận Like từng bài và xác minh lại trạng thái thực tế sau tương tác.
- **Quản lý tác vụ bền vững**: Hàng đợi nhiều Fanpage, State Machine chặt chẽ, lưu checkpoint định kỳ, hỗ trợ Tạm dừng / Tiếp tục / Hủy / Thử lại và khôi phục sau khi Service Worker suspend hoặc khởi động lại trình duyệt.
- **Thống kê, Lịch sử & Xuất CSV**: Lưu lịch sử cục bộ (mặc định 30 ngày), thống kê theo tác vụ/Fanpage, xuất CSV chuẩn UTF-8 BOM (tương thích Excel tiếng Việt) có bảo vệ chống CSV Formula Injection.

## Công nghệ sử dụng

- **Framework**: WXT (Manifest V3)
- **Ngôn ngữ & UI**: TypeScript, React, Tailwind CSS, shadcn/ui, Lucide React
- **State & Validation**: Zustand, Zod
- **Storage**: Browser Storage API (`storage.local`) có schema migration
- **Kiểm thử & CI**: Vitest, React Testing Library, Playwright, ESLint, Prettier, pnpm, GitHub Actions

## Cài đặt & Phát triển nhanh

```bash
pnpm install
pnpm dev              # Chạy chế độ phát triển Chrome
pnpm dev:edge         # Chạy chế độ phát triển Edge
pnpm lint             # Kiểm tra ESLint
pnpm typecheck        # Kiểm tra TypeScript
pnpm test             # Chạy unit, component & integration tests
pnpm test:e2e         # Chạy Playwright E2E tests với fixture DOM
pnpm build            # Build Chrome Extension
pnpm build:edge       # Build Microsoft Edge Extension
```

## Tài liệu dự án

- **Yêu cầu & Quy tắc nghiệp vụ**: [PRD.md](./docs/requirements/PRD.md), [BUSINESS_RULES.md](./docs/requirements/BUSINESS_RULES.md)
- **Kiến trúc**: [ARCHITECTURE.md](./docs/architecture/ARCHITECTURE.md), [DATA_MODEL.md](./docs/architecture/DATA_MODEL.md), [TASK_STATE_MACHINE.md](./docs/architecture/TASK_STATE_MACHINE.md)
- **Thiết kế UI/UX**: [UI_UX_SPEC.md](./docs/design/UI_UX_SPEC.md), [DESIGN_SYSTEM.md](./docs/design/DESIGN_SYSTEM.md)
- **Quyết định kiến trúc (ADR)**: [DECISION_LOG.md](./docs/DECISION_LOG.md)
- **Kiểm thử**: [TEST_PLAN.md](./docs/testing/TEST_PLAN.md), [ACCEPTANCE_CRITERIA.md](./docs/testing/ACCEPTANCE_CRITERIA.md)
- **Vận hành & Cài đặt**: [INSTALLATION_GUIDE.md](./docs/operations/INSTALLATION_GUIDE.md), [BUILD_GUIDE.md](./docs/operations/BUILD_GUIDE.md), [TROUBLESHOOTING.md](./docs/operations/TROUBLESHOOTING.md)
- **Bảo mật & Quyền riêng tư**: [SECURITY.md](./SECURITY.md), [PRIVACY.md](./PRIVACY.md)
- **Tiến độ & Backlog**: [ROADMAP.md](./docs/ROADMAP.md), [TASKS.md](./docs/TASKS.md), [PROJECT_STATUS.md](./docs/PROJECT_STATUS.md)

## Giới hạn đã biết

- Facebook thường xuyên thay đổi cấu trúc DOM; toàn bộ selector được cô lập trong `src/adapters/facebook/` và phát hiện layout không hỗ trợ bằng `UNSUPPORTED_FACEBOOK_LAYOUT`.
- Kết quả quét chỉ phản ánh các bài viết đã được hiển thị và quan sát được trong phiên hợp lệ của người dùng (`observed` vs `complete`).
- Các test E2E chạy trên synthetic DOM fixtures mô phỏng Facebook; không thay thế hoàn toàn kiểm thử xác nhận thủ công trên Facebook thực tế trong phạm vi được phép.
