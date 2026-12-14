# YouTube Live Chatbox Fetcher (Rust)

**App by Claude & MinhSoora**

Bản viết lại bằng Rust (tao + wry, dùng Microsoft Edge WebView2 có sẵn trong Windows).
File chạy chỉ khoảng 0,7 MB, không cần Node.js, không kèm Chromium riêng nên nhẹ RAM hơn bản Electron.

## Chạy ứng dụng

1. Chép `YouTube-Live-Chatbox-Fetcher.exe` ra một thư mục bất kỳ (nên giải nén ra, không chạy trực tiếp trong file zip).
2. Chạy file `.exe`. Chỉ cần đúng một file này, WebView2Loader đã được nhúng sẵn bên trong
   (lần chạy đầu tự giải nén vào `%LOCALAPPDATA%\YouTubeLiveChatboxFetcher\bin`).
3. Nhập `@MinhSoora` (có hoặc không có "@", hoặc dán link kênh, hoặc Channel ID `UC...`), bấm **Fetch Chatbox**.

Yêu cầu: Windows 10/11 x64 và Microsoft Edge WebView2 Runtime (Windows 11 và Windows 10 đã cập nhật thường có sẵn).
Nếu máy chưa có, lần chạy đầu ứng dụng hỏi rồi **tự tải và cài** bộ cài chính thức của Microsoft
(khoảng 2 MB, cần Internet, có thể hiện hộp thoại xin quyền Administrator), sau đó mở lại giao diện.
Link tải thủ công: https://go.microsoft.com/fwlink/p/?LinkId=2124703

## Popup chatbox

- Không viền, không có thanh tiêu đề Windows, nền trong suốt với lớp đen mờ phía sau chat.
- Rê chuột vào popup để hiện thanh nhỏ phía trên: kéo để di chuyển, thanh trượt **BG** chỉnh độ đậm nền (0-100%), nút **×** để đóng.
- Kéo mép hoặc góc cửa sổ để đổi kích thước. Luôn nổi trên cùng (tắt được trước khi Fetch).
- Mở được nhiều popup cùng lúc, mỗi popup độc lập. Độ đậm nền được nhớ cho lần sau.
- Nếu không tải được (mạng lỗi, timeout), popup hiện thông báo và tự thử lại sau 3, 6, 12... tối đa 30 giây.

## Custom CSS

Bấm **Chỉnh sửa Custom CSS** để mở `custom.css` bằng Notepad
(`%LOCALAPPDATA%\YouTubeLiveChatboxFetcher\custom.css`, lần đầu được tạo từ CSS mặc định `assets/chat.css`).
Lưu file rồi mở popup mới để áp dụng. Xóa file này để quay về CSS mặc định.
CSS được áp vào cả trang chính và khung chat bên trong. Dòng `@import` Google Fonts được tải riêng;
nếu bị chặn, chữ tự dùng font dự phòng (Segoe UI / Arial).

## Tự build trên Windows

```
rustup default stable
cargo build --release
```

File nằm ở `target\release\youtube-live-chatbox-fetcher.exe` (build MSVC liên kết tĩnh loader).

## Build chéo từ Linux (cách bản này được tạo)

Cần `gcc-mingw-w64-x86-64`, `binutils-mingw-w64-x86-64`, Rust có mã nguồn std của target `x86_64-pc-windows-gnu`:

```
cp cross-config.toml .cargo/config.toml
RUSTC_BOOTSTRAP=1 cargo build --release
```

Thư mục `vendor/webview2-com-sys` là bản vá nhỏ của thư viện: với target GNU, `WebView2Loader.dll` được nhúng vào file `.exe`
và nạp lúc chạy (không cần file DLL đi kèm).
