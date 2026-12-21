# W3 · Khung ứng dụng, điều khiển, terminal và sơ đồ giao việc

Ngày 21/12/2026. Các đường dẫn mã nguồn dưới đây tính từ `apps/web/src/`.

## Thay đổi

- `App.tsx`, `App.css`, `index.css`, `Overview.tsx`, `overview.css`. Khung cao 100dvh, chỉ cuộn nội dung. Thanh bên hiện 5 dự án, có Xem thêm và Thu gọn, giữ Agent ở đáy. Thanh cuộn mảnh hiện khi rê chuột vào vùng cuộn. Điện thoại dùng 5 tab dưới, mở Dòng thời gian từ Bảng việc. Trong phiên, giữ tiêu đề, trạng thái, chọn mô hình và nút …, các tab giãn đều. Dùng CSS chung cho vùng chạm và cỡ chữ.
- `ui/controls.tsx`, `ui/controls.test.ts`, `ui/overlays.tsx`, `ui/ui.css`, `Projects.tsx`. Dùng lại Button và SegmentedControl, thêm chọn bằng phím mũi tên, Home và End. Select dùng dialog gắn với nút mở, cuộn nội bộ, tự lật lên trên khi thiếu chỗ, Escape trả tiêu điểm. Bộ chọn dự án ở desktop theo chiều rộng nút, trên điện thoại mở từ đáy màn hình. Phiên mới dùng ModelPicker của W2 và truyền model khi mở PTY.
- `features/_shared/{common.tsx,shared.css}`, `features/board/{BoardPage.tsx,board.css}`. Thống nhất nút, xếp cột theo chiều dọc trên điện thoại và tải lại danh sách khi WebSocket kết nối lại.
- `features/terminal/{TerminalView.tsx,TerminalView.test.ts,terminal.css,touch.ts}`. Vuốt dọc chuyển thành số dòng theo kích thước thực, có quán tính và hỗ trợ giảm chuyển động. Giữ thao tác chạm để gõ. Lên đầu, Xuống cuối, A− và A+ điều khiển bản hiển thị cục bộ. Điện thoại dùng chiều rộng PTY đã biết, tối thiểu 100 cột, mặc định 120. Không gửi lệnh resize từ điện thoại. Khi phóng lớn có thể kéo ngang riêng terminal. Desktop tiếp tục dùng FitAddon.
- `features/timeline/{TimelinePage.tsx,layout.ts,layout.test.ts,timeline.css}`. Lọc theo running, waiting, approval và chuỗi cha/con. Không lấy nhánh anh em đã kết thúc chỉ vì có chung cha. Sơ đồ giữ liên kết vượt mốc ngày, biểu đồ giờ vẫn giới hạn theo ngày. Hiện phiên cũ thêm các phiên trong khoảng Hôm nay hoặc 7 ngày. Có trạng thái trống. Điện thoại dùng cây dọc, desktop giữ sơ đồ SVG.

## Xác minh

- `npm.cmd run typecheck -w @rac/web` đạt.
- `npm.cmd test -w @rac/web` đạt 61/61 trong 13 tệp. Có test mới cho điều khiển bằng phím, phục hồi tiêu điểm, PTY desktop và điện thoại, vuốt, phóng chữ, lọc nhánh, vòng lặp và thiếu phiên cha.
- `git diff --check` giới hạn ở tệp W3 đạt. Git có cảnh báo chuyển đổi LF và CRLF trên Windows.
- `node --input-type=module` chạy script tạm với Vite createServer tại 127.0.0.1 cổng 5193 và Playwright Core có sẵn, Chromium headless, `rac.mock=1`. Kiểm tra Tổng quan, Sessions, Chat, Terminal, Bảng việc, Dòng thời gian, Files, Tài khoản. Kích thước tài liệu đúng 390×844 và 1440×900, không tràn ngang, không có cuộn dọc toàn trang. Dữ liệu giả 28 dự án ở 1366×720 vẫn vừa thanh bên khi thu gọn. Mở rộng cuộn riêng phía trên Agent.
- Bộ lọc agent rộng đúng bằng nút mở, 358 px trên điện thoại và 307 px trên desktop. Phím xuống và Enter chọn Claude, Escape đóng và trả tiêu điểm. Escape trong menu tài khoản giữ nguyên hộp Phiên mới. Kiểm tra menu phiên có Đổi tài khoản và Dừng. Sơ đồ có 3 phiên mặc định, 7 khi bật lịch sử 7 ngày. Dự án chỉ có phiên đã xong hiện trạng thái trống.
- Gửi 260 dòng giả vào xterm. Vuốt qua CDP lùi dòng đầu từ 216 về 186. Lên đầu và Xuống cuối hoạt động, chạm lấy tiêu điểm, phóng 2× chỉ làm rộng vùng bên trong. Giả lập visualViewport cao 420 px cho thấy thanh phím kết thúc tại 414 px. Đã đóng trình duyệt và Vite. Không build, không chạy CLI agent, không dùng daemon 8787.
- Ảnh kiểm tra cục bộ trong `sandbox/w3-qa/` (Git bỏ qua), gồm `desktop.png`, `many.png`, `phone.png`, `filter390.png`, `chat390.png`, `options.png`, `output.png`, `zoom.png`, `keyboard.png`, `timeline390.png` và `timeline1440.png`. Thư mục còn chứa cache Vite và hồ sơ Chrome thử nghiệm từ lần khởi chạy lỗi.

## Giới hạn

- Đã dùng Chromium mô phỏng cảm ứng. Chưa kiểm tra Safari trên iPhone thật, bàn phím iOS thật hay PTY thật. Ở chế độ vừa chiều rộng, chữ terminal nhỏ do phải chứa ít nhất 100 cột. Dùng A+ để đọc chi tiết.
- Sơ đồ chỉ nối các phiên có trong dữ liệu trả về cho phạm vi dự án hiện tại, tối đa 1.000 phiên theo truy vấn hiện có.

## CONTRACT REQUESTS

Không còn yêu cầu sửa tệp ngoài W3. W2 đã dùng Select chung trong Sessions và ModelPicker. Khi tích hợp cần giữ `sessions/ModelPicker.tsx` và trường `StartSessionRequest.model` của W2 cùng thay đổi `Projects.tsx`. Không chỉnh trực tiếp mã Sessions, Files hay daemon.
