# Hướng dẫn cài đặt & sử dụng Remote Agent Console

Tài liệu này đi từng bước: cài trên máy tính ở nhà → dùng trên máy → dùng từ điện thoại qua Tailscale → bảo mật bằng MFA → vận hành hằng ngày → xử lý sự cố.

## Mục lục

1. [Yêu cầu](#1-yêu-cầu)
2. [Cài đặt trên máy tính ở nhà](#2-cài-đặt-trên-máy-tính-ở-nhà)
3. [Mở app lần đầu & mã ghép đôi](#3-mở-app-lần-đầu--mã-ghép-đôi)
4. [Truy cập từ xa bằng Tailscale](#4-truy-cập-từ-xa-bằng-tailscale)
5. [Tường lửa chỉ cho Tailscale](#5-tường-lửa-chỉ-cho-tailscale)
6. [Tự chạy khi mở máy & các lệnh bật/tắt](#6-tự-chạy-khi-mở-máy--các-lệnh-bậttắt)
7. [Bật xác thực hai lớp (MFA) với Microsoft Authenticator](#7-bật-xác-thực-hai-lớp-mfa-với-microsoft-authenticator)
8. [Sử dụng hằng ngày](#8-sử-dụng-hằng-ngày)
9. [Bảo mật](#9-bảo-mật)
10. [Cấu hình](#10-cấu-hình)
11. [Dữ liệu được lưu ở đâu](#11-dữ-liệu-được-lưu-ở-đâu)
12. [Xử lý sự cố](#12-xử-lý-sự-cố)
13. [Phát triển](#13-phát-triển)

---

## 1. Yêu cầu

| Thứ cần có | Ghi chú |
|---|---|
| Windows 10/11 | Máy tính ở nhà, nơi các agent chạy |
| Node.js ≥ 22 | `node -v` để kiểm tra. Tải tại https://nodejs.org |
| git | Để tải mã nguồn |
| Ít nhất một CLI đã đăng nhập | `claude` (Claude Code), `codex` (OpenAI Codex CLI), `agy` (Antigravity CLI). Chỉ cần đăng nhập agent bạn dùng |
| Tailscale (khi dùng từ xa) | Miễn phí cho cá nhân: https://tailscale.com |
| Microsoft Authenticator (khuyên dùng) | Hoặc bất kỳ app TOTP nào (Google Authenticator, 1Password…) |

Kiểm tra nhanh các CLI:

```powershell
claude --version
codex --version
agy --version
```

## 2. Cài đặt trên máy tính ở nhà

```powershell
git clone https://github.com/SonNPXSE183201/Remote_Agent_Console.git
cd Remote_Agent_Console
npm install
npm run build
```

Chạy thử:

```powershell
npm start
```

Terminal in ra:

```
Remote Agent Console daemon
  Open: http://127.0.0.1:8787/#token=xxxxxxxxxxxxxxxx
  Data: C:\Users\<bạn>\AppData\Roaming\RemoteAgentConsole
```

Nhấn `Ctrl+C` để dừng. Khi đã chạy ổn, xem [mục 6](#6-tự-chạy-khi-mở-máy--các-lệnh-bậttắt) để daemon tự chạy mỗi khi mở máy.

## 3. Mở app lần đầu & mã ghép đôi

**Mã ghép đôi** là mật khẩu riêng daemon tạo cho máy bạn (lưu ở `%APPDATA%\RemoteAgentConsole\config.json`, khoá `token`). Ai có địa chỉ + mã này mới kết nối được.

- **Trên chính máy tính:** mở link `http://127.0.0.1:8787/#token=...` mà `npm start` in ra. Mã được lưu trong trình duyệt, lần sau chỉ cần mở `http://127.0.0.1:8787`.
- **Trên thiết bị khác:** mở `http://<địa chỉ>:8787/connect`, nhập **Địa chỉ daemon** và **Mã ghép đôi**.

Chép mã ghép đôi vào clipboard (không in ra màn hình):

```powershell
(Get-Content "$env:APPDATA\RemoteAgentConsole\config.json" | ConvertFrom-Json).token | Set-Clipboard
```

> Đổi mã ghép đôi (thu hồi mọi thiết bị đã ghép): xoá dòng `"token"` trong `config.json` rồi khởi động lại daemon — mã mới sẽ được tạo.

## 4. Truy cập từ xa bằng Tailscale

Tailscale tạo mạng riêng mã hoá giữa các thiết bị của bạn — không cần mở port router, không lộ máy ra Internet.

1. **Máy tính:** cài Tailscale (`winget install Tailscale.Tailscale` hoặc tải từ tailscale.com) và đăng nhập.
   - **Quan trọng:** bấm biểu tượng Tailscale ở khay hệ thống (góc phải thanh taskbar) → **Preferences** / **Settings** → bật **Run unattended**. Nếu không bật, Tailscale trên Windows chỉ kết nối khi app khay đang chạy; tắt app hoặc khởi động lại máy là điện thoại thấy PC **ngoại tuyến**.
   - Nên vào https://login.tailscale.com/admin/machines → **…** cạnh máy tính → **Disable key expiry** để máy không bị rớt mạng sau ~180 ngày.
2. **Điện thoại / laptop:** cài app Tailscale, đăng nhập **cùng tài khoản**, bật kết nối.
3. Xem địa chỉ Tailscale của máy tính:
   ```powershell
   & "C:\Program Files\Tailscale\tailscale.exe" ip -4
   ```
   Ví dụ: `100.101.102.103`.
4. Mặc định daemon nghe ở `127.0.0.1` **và** địa chỉ Tailscale (`host: "127.0.0.1,tailscale"` trong config). Nếu Tailscale kết nối sau daemon (thường gặp khi mới mở máy) hoặc đổi địa chỉ, daemon tự nhận trong vòng 15 giây — không cần khởi động lại.
5. Trên điện thoại mở `http://100.101.102.103:8787/connect`, nhập mã ghép đôi.

> Mẹo: trên iPhone/Android, chọn **Thêm vào Màn hình chính** để mở app như ứng dụng thật.

## 5. Tường lửa chỉ cho Tailscale

Windows có thể chặn kết nối từ điện thoại. Chạy **một lần** với quyền admin để chỉ mở cổng 8787 cho dải Tailscale (`100.64.0.0/10`):

```powershell
powershell -Command "Start-Process powershell -Verb RunAs -ArgumentList '-ExecutionPolicy Bypass -File D:\Remote\scripts\firewall-tailscale.ps1'"
```

(Thay `D:\Remote` bằng thư mục bạn clone.) Bấm **Yes** khi Windows hỏi. Cửa sổ mới in `Done: port 8787, allowed from 100.64.0.0/10`.

Kiểm tra lại:

```powershell
Get-NetFirewallRule -DisplayName "Remote Agent Console (Tailscale)" | % { ($_ | Get-NetFirewallPortFilter).LocalPort; ($_ | Get-NetFirewallAddressFilter).RemoteAddress }
```

Kết quả đúng: `8787` và `100.64.0.0/255.192.0.0`.

> ⚠️ Khi gõ lệnh dài, đừng để nó bị ngắt thành nhiều dòng — PowerShell sẽ chạy nửa đầu và tạo quy tắc **mở mọi cổng**. Dùng script ở trên để tránh lỗi này.

## 6. Tự chạy khi mở máy & các lệnh bật/tắt

Cài **một lần** (PowerShell thường, không cần admin):

```powershell
powershell -ExecutionPolicy Bypass -File D:\Remote\scripts\install-startup.ps1
```

Script sẽ:
- Đăng ký tác vụ **RemoteAgentConsole** chạy daemon **ngầm** (không hiện cửa sổ terminal) khi bạn đăng nhập Windows, tự khởi động lại nếu lỗi.
- Tắt **ngủ máy khi cắm sạc** (màn hình vẫn tắt bình thường) để agent làm việc khi bạn đi vắng.
- Ghi log vào `%APPDATA%\RemoteAgentConsole\daemon.log`.

> Nếu đang chạy `npm start` ở một cửa sổ khác, hãy dừng nó trước khi bật tác vụ — hai daemon không thể cùng dùng cổng 8787.

Các lệnh quản lý (dán nguyên khối vào PowerShell được):

```powershell
# Tắt ngay
Stop-ScheduledTask RemoteAgentConsole; Get-NetTCPConnection -LocalPort 8787 -State Listen | % { Stop-Process -Id $_.OwningProcess -Force }

# Bật lại
Start-ScheduledTask RemoteAgentConsole

# Tắt tự chạy khi mở máy
Disable-ScheduledTask RemoteAgentConsole
# Bật lại tự chạy khi mở máy
Enable-ScheduledTask RemoteAgentConsole

# Gỡ cài đặt (gỡ tác vụ; tắt daemon đang chạy bằng lệnh "Tắt ngay" ở trên)
powershell -ExecutionPolicy Bypass -File D:\Remote\scripts\uninstall-startup.ps1
```

Xem trạng thái:

```powershell
(Get-ScheduledTask RemoteAgentConsole).State          # Running / Ready / Disabled
Get-Content "$env:APPDATA\RemoteAgentConsole\daemon.log" -Tail 20
```

> Tắt daemon thì các phiên agent đang chạy trong đó cũng dừng. **Lịch sử vẫn còn** — mở phiên trong app và bấm **Tiếp tục** để chạy lại.

Khôi phục chế độ ngủ cũ: `powercfg /change standby-timeout-ac 30`.

## 7. Bật xác thực hai lớp (MFA) với Microsoft Authenticator

Nên bật khi dùng qua Tailscale hoặc điện thoại: kể cả khi lộ mã ghép đôi, người khác vẫn không vào được nếu không có điện thoại của bạn.

**Bật:**
1. Mở app → **Tài khoản** → mục **Bảo mật · Xác thực hai lớp** → **Bật MFA**.
2. Trên điện thoại mở **Microsoft Authenticator** → **+** → **Tài khoản khác (Google, Facebook…)** → quét mã QR.
   Không quét được? Chọn nhập mã thủ công và gõ **khoá** hiện dưới mã QR.
3. Nhập mã 6 số đang hiện trong Authenticator → MFA bật, thiết bị hiện tại được tin cậy.

**Khi đã bật:**
- Thiết bị mới cần **mã ghép đôi** + **mã 6 số**. Sau đó thiết bị được tin cậy **30 ngày**.
- Mỗi mã chỉ dùng **một lần**; nhập sai **5 lần** sẽ bị khoá **5 phút**.
- Danh sách **Thiết bị tin cậy** trong cùng mục: **Thu hồi** thiết bị lạ, **Đăng xuất** thiết bị hiện tại.

**Tắt:** bấm **Tắt MFA** và nhập mã hiện tại — mọi thiết bị tin cậy bị đăng xuất.

**Mất điện thoại:** trên máy tính ở nhà chạy

```powershell
cd D:\Remote
npm run mfa:reset
```

rồi khởi động lại daemon (mục 6). MFA tắt, mọi thiết bị tin cậy bị xoá; vào app bằng mã ghép đôi và bật MFA lại với điện thoại mới.

## 8. Sử dụng hằng ngày

### Chọn dự án
Nút dự án ở đầu thanh bên → chọn dự án có sẵn hoặc **Mở thư mục khác…** để thêm thư mục. Agent chỉ được làm việc trong các thư mục đã thêm. Chọn **Tất cả dự án** để xem mọi phiên.

### Giao việc (phiên mới)
**Phiên mới** (nút `+`) → chọn agent (Claude / Codex / Agy), tài khoản, thư mục, mức effort → nhập yêu cầu → gửi. Agent chạy trong terminal thật trên máy tính.

### Chat & tiếp tục phiên
- Mở một phiên ở **Sessions** để xem toàn bộ hội thoại (tin nhắn, lệnh đã chạy, diff file).
- Nhập vào ô **Giao việc…** và nhấn **Enter** (desktop) hoặc nút gửi (điện thoại). **Shift+Enter** để xuống dòng.
- Phiên đã kết thúc: gửi tin nhắn sẽ **Tiếp tục** phiên đó (`claude --resume`, `codex resume`, `agy --conversation`).

### Terminal
Tab **Terminal** hiển thị màn hình thật của agent; gõ phím trực tiếp như ngồi trước máy. Dùng khi cần chọn menu, xem tiến trình chi tiết, hoặc với Agy.

### Duyệt lệnh
Khi agent hỏi quyền chạy lệnh/sửa file, thẻ **Cần bạn xử lý** xuất hiện ở Tổng quan và trong phiên — chọn cho phép hoặc từ chối.

### Files
Tab **Files** (hoặc mục Files ở thanh bên): duyệt cây thư mục, xem nội dung file **chỉ đọc**, có tô màu cú pháp và trạng thái git (`M` sửa, `?` mới).

### Bảng việc & Dòng thời gian
- **Bảng việc**: phiên theo trạng thái — Đang chạy, Cần bạn, Hết hạn mức & Lỗi, Xong.
- **Dòng thời gian**: các phiên theo giờ, theo agent — thấy được agent nào làm gì, khi nào; liên kết khi Claude giao việc cho Codex.

### Tài khoản & hạn mức
**Tài khoản** hiển thị từng agent, phiên bản, tài khoản, phần trăm hạn mức đã dùng.
- **Thêm tài khoản** (ví dụ Claude Work + Claude Personal) → **Đăng nhập** để hoàn tất trong terminal.
- Khi một tài khoản hết hạn mức, dùng **Đổi tài khoản** trong phiên: agent khởi động lại bằng tài khoản khác và **giữ nguyên lịch sử** phiên.
- Sắp xếp **Ưu tiên** để chọn tài khoản dùng trước.

### Làm việc khi vắng mặt
Giao việc xong bạn có thể khoá điện thoại, tắt trình duyệt — máy tính vẫn làm tiếp. Mở lại app để xem kết quả và tiếp tục.

## 9. Bảo mật

| Lớp | Chi tiết |
|---|---|
| Mạng | Chỉ nghe ở `127.0.0.1` và địa chỉ Tailscale, không bao giờ `0.0.0.0`. Tường lửa chỉ cho dải `100.64.0.0/10` |
| Mã ghép đôi | Bắt buộc cho mọi request REST và WebSocket, so sánh thời gian hằng |
| MFA | TOTP (RFC 6238), chống dùng lại mã, khoá sau 5 lần sai, phiên thiết bị 30 ngày lưu dạng băm SHA-256 |
| File | Chỉ đọc; chặn `..`, symlink/junction thoát khỏi thư mục, tên thiết bị Windows; không cho thêm thư mục home/AppData làm dự án |
| Bí mật | Không gửi `auth.json`, token CLI về trình duyệt; email được che (`a***@gmail.com`); token/phiên được che trong log |
| Agent | Chỉ chạy trong thư mục dự án đã cho phép |

Khuyến nghị: bật MFA, giữ kín mã ghép đôi, không chia sẻ tài khoản Tailscale.

## 10. Cấu hình

File `%APPDATA%\RemoteAgentConsole\config.json`:

| Khoá | Ý nghĩa | Mặc định |
|---|---|---|
| `host` | Địa chỉ nghe, phân tách bằng dấu phẩy. `tailscale` = địa chỉ Tailscale của máy | `127.0.0.1,tailscale` |
| `port` | Cổng | `8787` |
| `token` | Mã ghép đôi. Xoá để tạo mã mới | tự tạo |
| `allowedRoots` | Thư mục agent được làm việc (quản lý trong app) | `[]` |
| `hostName` | Tên máy hiển thị trong app | tên máy Windows |

Biến môi trường (chỉ áp dụng cho lần chạy đó, không ghi vào config): `RAC_HOST`, `RAC_PORT`, `RAC_TOKEN`, `RAC_DATA_DIR`, `RAC_LOG` (mức log, mặc định `info`).

Sửa config xong cần khởi động lại daemon.

## 11. Dữ liệu được lưu ở đâu

| Đường dẫn | Nội dung |
|---|---|
| `%APPDATA%\RemoteAgentConsole\config.json` | Cấu hình, mã ghép đôi |
| `%APPDATA%\RemoteAgentConsole\accounts.json` | Danh sách hồ sơ tài khoản, trạng thái hạn mức |
| `%APPDATA%\RemoteAgentConsole\profiles\` | Thư mục cấu hình cho tài khoản phụ (lịch sử phiên dùng chung qua junction) |
| `%APPDATA%\RemoteAgentConsole\mfa.json`, `devices.json` | Khoá MFA, thiết bị tin cậy (băm) |
| `%APPDATA%\RemoteAgentConsole\daemon.log` | Log khi chạy bằng tác vụ tự khởi động |
| `~/.claude`, `~/.codex`, `~/.gemini/antigravity-cli` | Lịch sử phiên gốc của các CLI (app chỉ **đọc**) |

## 12. Xử lý sự cố

| Hiện tượng | Cách xử lý |
|---|---|
| Điện thoại báo PC **ngoại tuyến** | Trên máy tính chạy `& "C:\Program Files\Tailscale\tailscale.exe" status`. Nếu thấy `Tailscale is starting` / `NoState` thì app Tailscale ở khay chưa chạy: mở Tailscale từ menu Start, rồi bật **Run unattended** (mục 4) để không bị lại |
| Điện thoại không vào được | Kiểm tra Tailscale đang bật trên cả hai máy; `tailscale ip -4` đúng địa chỉ; đã chạy script tường lửa (mục 5); daemon đang chạy |
| Trang báo "Mã ghép đôi không hợp lệ" | Chép lại mã từ `config.json` (mục 3). Nếu vừa xoá token, mọi thiết bị phải ghép lại |
| Hỏi mã 6 số liên tục / mã sai | Kiểm tra giờ trên điện thoại và máy tính đúng (tự động). Đợi mã mới, không dùng lại mã cũ. Bị khoá thì chờ 5 phút |
| Mất điện thoại có Authenticator | `npm run mfa:reset` trên máy tính rồi khởi động lại daemon |
| `EADDRINUSE` / cổng 8787 đang dùng | Đang có daemon khác chạy. Dùng lệnh "Tắt ngay" ở mục 6 rồi bật lại |
| Agent hiện "Chưa đăng nhập" | Mở terminal trên máy, chạy `claude` / `codex login` / `agy` để đăng nhập, rồi tải lại trang Tài khoản |
| Phiên không phản hồi | Mở tab **Terminal** xem agent đang chờ gì (menu, xác nhận). Có thể **Dừng** và **Tiếp tục** lại |
| Chat của Agy trống | Bình thường — xem nội dung ở tab Terminal |
| Daemon không tự chạy sau khi mở máy | `(Get-ScheduledTask RemoteAgentConsole).State` phải khác `Disabled`; xem `daemon.log`; chạy lại `install-startup.ps1` |

Xem log trực tiếp:

```powershell
Get-Content "$env:APPDATA\RemoteAgentConsole\daemon.log" -Tail 50 -Wait
```

## 13. Phát triển

```powershell
npm install
npm run dev:daemon     # daemon :8787 (tsx watch)
npm run dev:web        # Vite :5173, gọi daemon ở :8787
npm test               # vitest cho toàn bộ monorepo
npm run typecheck
node scripts/smoke.mjs claude,codex,agy   # smoke test với CLI thật (cần daemon đang chạy, MFA tắt)
```

Chế độ dữ liệu giả cho giao diện (không cần CLI): trong DevTools của trang dev chạy `localStorage.setItem('rac.mock','1')` rồi tải lại.

Cấu trúc:

```
packages/shared/src/index.ts     hợp đồng API (REST + WebSocket)
packages/daemon/src/
  server.ts                      HTTP, xác thực, WebSocket hub, phục vụ web
  auth/                          TOTP, MFA, thiết bị tin cậy
  pty/                           chạy CLI trong PTY, nhận diện trạng thái, trả lời hộp thoại tin cậy thư mục
  index/                         chỉ mục phiên Claude / Codex / Agy, liên kết giao việc
  projects/                      dự án, cây thư mục, xem file an toàn
  accounts/                      hồ sơ tài khoản, hạn mức
apps/web/src/
  App.tsx, Overview.tsx          khung app, tổng quan
  sessions/                      danh sách phiên, chat, ô giao việc
  features/                      terminal, files, board, timeline, accounts
  security/                      màn MFA, mục Bảo mật
  ui/, styles/tokens.css         thành phần giao diện, design token
```

Quy ước khi đóng góp: xem [`docs/TEAM.md`](TEAM.md).
