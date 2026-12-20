<p align="center">
  <img src="apps/web/public/app-icon.svg" width="96" height="96" alt="Remote Agent Console">
</p>

<h1 align="center">Remote Agent Console</h1>

<p align="center">
  Điều khiển <b>Claude Code</b>, <b>Codex</b> và <b>Antigravity (agy)</b> trên máy tính Windows ở nhà — từ trình duyệt trên điện thoại hoặc laptop, ở bất cứ đâu.
</p>

---

## Đây là gì?

Remote Agent Console là một **daemon** chạy trên máy tính ở nhà và một **web app** để bạn làm việc với các AI CLI như đang ngồi trước máy:

- **Giao việc** cho Claude / Codex / Agy, theo dõi chat, trả lời và tiếp tục phiên cũ.
- **Terminal thật** của từng agent (xterm.js), gõ phím, duyệt lệnh cần phê duyệt.
- **Lịch sử phiên hợp nhất** của cả 3 CLI: theo dự án, bảng việc, dòng thời gian, và thấy được khi Claude **giao việc cho Codex**.
- **Xem file dự án** (chỉ đọc) kèm trạng thái git.
- **Chuyển dự án / thư mục** ngay trong app.
- **Nhiều tài khoản** cho mỗi agent, xem hạn mức, đổi tài khoản khi hết hạn mức mà **vẫn giữ phiên**.
- **Agent vẫn chạy khi bạn tắt trình duyệt** — mở lại là thấy kết quả.

App điều khiển **CLI thật** bằng tài khoản bạn đã đăng nhập sẵn, nên dùng gói thuê bao (Claude Team/Pro, ChatGPT/Codex, Google AI Pro) — **không cần API trả phí**.

## Kiến trúc

```
Điện thoại / laptop ──Tailscale (WireGuard, mã hoá)──▶ Máy tính ở nhà (Windows)
  trình duyệt                                          daemon Node.js :8787
                                                       ├─ PTY: claude / codex / agy (chạy tiếp khi bạn ngắt kết nối)
                                                       ├─ Chỉ mục phiên: ~/.claude, ~/.codex, agy
                                                       ├─ Dự án & file (chỉ đọc, chỉ thư mục được cho phép)
                                                       ├─ Tài khoản: hồ sơ riêng, lịch sử phiên dùng chung
                                                       └─ Bảo mật: mã ghép đôi + MFA (Microsoft Authenticator)
```

| Thư mục | Nội dung |
|---|---|
| `packages/shared` | Hợp đồng API (kiểu dữ liệu REST / WebSocket) |
| `packages/daemon` | Daemon: Fastify + WebSocket + node-pty |
| `apps/web` | Web app: React 19 + Vite + xterm.js, giao diện theo Apple HIG |
| `scripts/` | Cài tự khởi động, tường lửa, smoke test |
| `docs/` | Hướng dẫn chi tiết và tài liệu phát triển |

## Bắt đầu nhanh

Yêu cầu: **Windows 10/11**, **Node.js ≥ 22**, **git**, và ít nhất một CLI đã đăng nhập (`claude`, `codex` hoặc `agy`).

```powershell
git clone https://github.com/SonNPXSE183201/Remote_Agent_Console.git
cd Remote_Agent_Console
npm install
npm run build
npm start
```

Terminal in ra link `http://127.0.0.1:8787/#token=...` — mở link đó trên máy tính là dùng được.

Để dùng từ điện thoại, cài **Tailscale**, chạy **tự khởi động** và bật **MFA**: xem **[Hướng dẫn chi tiết](docs/HUONG_DAN.md)**.

## Tài liệu

- 📘 **[Hướng dẫn cài đặt & sử dụng](docs/HUONG_DAN.md)** — từng bước từ cài đặt đến dùng trên điện thoại, bảo mật, xử lý sự cố.
- 🛠️ [Phát triển](docs/HUONG_DAN.md#13-phát-triển) — chạy dev, test, cấu trúc mã.

## Lệnh thường dùng

| Việc | Lệnh |
|---|---|
| Build | `npm run build` |
| Chạy daemon | `npm start` |
| Cài tự chạy khi mở máy | `powershell -ExecutionPolicy Bypass -File scripts\install-startup.ps1` |
| Tắt MFA khi mất điện thoại | `npm run mfa:reset` |
| Test | `npm test` |

## Bảo mật (tóm tắt)

- Mọi request cần **mã ghép đôi**; khi bật MFA cần thêm **mã 6 số** từ Microsoft Authenticator.
- Daemon chỉ nghe ở `127.0.0.1` và địa chỉ **Tailscale** — không bao giờ mở ra Internet.
- File dự án **chỉ đọc**, chặn `..`, symlink và junction thoát khỏi thư mục.
- Không gửi `auth.json`, token hay mật khẩu của CLI về trình duyệt; email được che.

Chi tiết: [Hướng dẫn › Bảo mật](docs/HUONG_DAN.md#9-bảo-mật).

## Giới hạn hiện tại

- Chỉ hỗ trợ máy chủ **Windows**.
- Chat của **Agy** chỉ hiện tiêu đề (lịch sử Agy ở định dạng nhị phân) — xem nội dung ở tab Terminal.
- Hạn mức **Claude** hiện "Chưa rõ" (Claude Code không lưu phần trăm hạn mức trên máy).
- Ứng dụng Android / iOS sẽ làm sau; hiện dùng web trên trình duyệt điện thoại.
