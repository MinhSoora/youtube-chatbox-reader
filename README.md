# YouTube Live Chatbox Fetcher

**App by Claude & MinhSoora**

Ứng dụng Windows (Electron.js): nhập username kênh YouTube để mở Live Chatbox trong cửa sổ popup không viền, nền đen mờ (giống chat overlay của TikTok Studio), luôn nổi trên cùng.

Nguồn dữ liệu: `https://youtube-live-chatbox-fetcher.vercel.app/?id=@username`

## Cấu trúc

```
main.js          Main process: cửa sổ, popup, IPC, chuẩn hóa username, settings
preload.js       Cầu nối an toàn cho cửa sổ chính
popup-preload.js Chạy trong popup: chèn CSS, nền đen mờ, thanh công cụ, đổi kích thước
chat.css         Custom CSS mặc định cho chatbox
index.html       Giao diện chính
style.css        Giao diện trắng - hồng Sakura
renderer.js      Logic giao diện chính
build/icon.ico   Icon
```

## Chạy thử

```bash
npm install
npm start
```

## Build .exe (Windows x64)

```bash
npm run build
```

File cài đặt NSIS nằm trong `dist/`. Người dùng cuối không cần cài Node.js.

## Popup chatbox

- Không có thanh tiêu đề Windows (- □ X). Rê chuột vào popup sẽ hiện thanh nhỏ phía trên:
  kéo để di chuyển, thanh trượt **BG** chỉnh độ đậm nền đen (0-100%), nút **×** để đóng.
- Kéo mép hoặc góc cửa sổ để đổi kích thước.
- Độ đậm nền được nhớ cho lần mở sau. Cũng chỉnh được trong cửa sổ chính trước khi Fetch.
- Mở nhiều popup cùng lúc, mỗi popup độc lập.

## Custom CSS

Bấm **Chỉnh sửa Custom CSS** trong cửa sổ chính để mở file `custom.css`
(lần đầu được sao từ `chat.css`, nằm trong `%APPDATA%\youtube-live-chatbox-fetcher\`).
Sửa, lưu, rồi mở popup mới để áp dụng. Xóa file `custom.css` để quay về CSS mặc định.

CSS được chèn vào cả trang chính và các iframe (kể cả khung chat YouTube).
Nếu `@import` Google Fonts bị chặn, font tự chuyển sang Segoe UI / Arial.
