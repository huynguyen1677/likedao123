# Hướng dẫn đóng góp (Contributing Guide)

Cảm ơn bạn đã quan tâm đóng góp cho **Facebook Fanpage Assistant**.

## 1. Quy trình Git

Dự án áp dụng mô hình nhánh:

- `main`: Mã nguồn ổn định sẵn sàng phát hành.
- `dev`: Nhánh tích hợp chính cho các tính năng đang phát triển.
- `feature/<ten-tinh-nang>`: Phát triển tính năng mới (tạo từ `dev`, merge về `dev`).
- `fix/<ten-loi>`: Sửa lỗi (tạo từ `dev`, merge về `dev`).
- `release/<version>`: Chuẩn bị phát hành (merge vào `main` và `dev`).

## 2. Quy chuẩn Commit (Conventional Commits)

Sử dụng tiền tố chuẩn:

- `feat:` Tính năng mới
- `fix:` Sửa lỗi
- `docs:` Cập nhật tài liệu
- `refactor:` Tái cấu trúc mã nguồn không đổi hành vi
- `test:` Thêm hoặc cập nhật kiểm thử
- `chore:` Công việc bảo trì, cấu hình
- `build:` Thay đổi hệ thống build hoặc dependency
- `ci:` Thay đổi CI/CD
- `perf:` Tối ưu hiệu năng

Ví dụ: `feat(link-manager): add CSV import and duplicate URL detection`

## 3. Yêu cầu trước khi mở Pull Request

Chạy đầy đủ các Quality Gates:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

Đảm bảo:

- Không có lỗi TypeScript hoặc ESLint.
- Tất cả unit, component, integration và E2E tests đều pass.
- Không vi phạm quy tắc bảo mật trong [SECURITY.md](./SECURITY.md).
- Cập nhật tài liệu liên quan nếu có thay đổi kiến trúc hoặc hành vi.
