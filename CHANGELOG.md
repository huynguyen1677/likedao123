# Changelog

Mọi thay đổi đáng chú ý của **Facebook Fanpage Assistant** được ghi nhận tại đây theo chuẩn [Keep a Changelog](https://keepachangelog.com/vi/1.1.0/) và [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- Khởi tạo kiến trúc, bộ tài liệu đầy đủ (PRD, Requirements, Architecture, ADRs, Design System, Testing, Operations) ở Phase 0.
- Khung Extension Manifest V3 với WXT, React, TypeScript, Tailwind CSS, shadcn/ui, Zustand, Zod.
- Giao diện Side Panel 5 màn hình với i18n (vi/en) và Light/Dark/System theme.
- Link Manager hỗ trợ multi-link, chuẩn hóa URL, lọc trùng lặp, nhập TXT/CSV.
- Facebook Adapter cô lập DOM (Page Detector, Session Detector, Post Detector, Date Parser, Reaction Detector, Post Locator, Interaction Verifier).
- Domain Layer với Business Rules bất biến, Deduplication, Task State Machine, Post Status transitions.
- Background Task Queue với Checkpoint, Pause/Resume/Cancel/Retry và phục hồi sau Service Worker suspend.
- Màn hình Review & xác nhận Like từng bài với xác minh trạng thái trước và sau tương tác.
- Thống kê, Lịch sử (retention configurable), Xuất CSV (UTF-8 BOM + chống Formula Injection), Cài đặt & Storage Migration.
- Bộ kiểm thử Unit, Component, Integration, Playwright E2E và GitHub Actions CI.
