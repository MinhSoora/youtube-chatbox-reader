// YouTube Live Chatbox Fetcher (Rust + WebView2) - App by Claude & MinhSoora
#![cfg_attr(windows, windows_subsystem = "windows")]

use std::{
    collections::HashMap,
    fs,
    path::PathBuf,
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};

use tao::{
    dpi::{LogicalPosition, LogicalSize},
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy, EventLoopWindowTarget},
    window::{ResizeDirection, Window, WindowBuilder},
};
use wry::{
    NewWindowResponse, PageLoadEvent, WebContext, WebView, WebViewBuilder, WebViewBuilderExtWindows,
};

const BASE_URL: &str = "https://youtube-live-chatbox-fetcher.vercel.app/";
const DEFAULT_OPACITY: u32 = 45; // % độ đậm của nền đen
const LAUNCHER_HTML: &str = include_str!("../assets/launcher.html");
const POPUP_JS: &str = include_str!("../assets/popup.js");
const DEFAULT_CSS: &str = include_str!("../assets/chat.css");

// Tất cả WebView dùng chung một bộ tham số (bắt buộc khi dùng chung thư mục dữ liệu).
// Giới hạn heap JS để tiết kiệm RAM, tắt vài tính năng Edge không cần.
const BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate --js-flags=--max-old-space-size=256";

static POPUP_COUNT: AtomicUsize = AtomicUsize::new(0);

#[derive(Debug)]
enum UserEvent {
    Launcher(String),
    Popup(u32, String),
    Check(u32, u32), // (popup id, attempt) - kiểm tra trang đã tải xong chưa
    Retry(u32),
    Tick,
}

struct Launcher {
    window: Window,
    webview: WebView,
}

struct Popup {
    window: Window,
    webview: WebView,
    username: String,
    url: String,
    ready: Arc<AtomicBool>,
    attempt: Arc<AtomicU32>,
    retries: u32,
    showing_error: bool,
    hover: Option<bool>,
}

struct State {
    launcher: Option<Launcher>,
    popups: HashMap<u32, Popup>,
    ctx: WebContext,
    proxy: EventLoopProxy<UserEvent>,
    next_id: u32,
}

// ---------- Đường dẫn, cài đặt, CSS ----------
fn data_dir() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("YouTubeLiveChatboxFetcher")
}

fn load_opacity() -> u32 {
    fs::read_to_string(data_dir().join("settings.json"))
        .ok()
        .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
        .and_then(|v| v.get("opacity").and_then(|o| o.as_u64()))
        .map(|o| o.min(100) as u32)
        .unwrap_or(DEFAULT_OPACITY)
}

fn save_opacity(v: u32) {
    let _ = fs::create_dir_all(data_dir());
    let _ = fs::write(
        data_dir().join("settings.json"),
        serde_json::json!({ "opacity": v.min(100) }).to_string(),
    );
}

fn custom_css_path() -> PathBuf {
    data_dir().join("custom.css")
}

fn ensure_custom_css() -> PathBuf {
    let p = custom_css_path();
    if !p.exists() {
        let _ = fs::create_dir_all(data_dir());
        let _ = fs::write(&p, DEFAULT_CSS);
    }
    p
}

fn read_css() -> String {
    fs::read_to_string(custom_css_path()).unwrap_or_else(|_| DEFAULT_CSS.to_string())
}

// ---------- Username ----------
fn is_channel_id(v: &str) -> bool {
    v.len() == 24
        && v.starts_with("UC")
        && v.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

/// Chấp nhận "@name", "name", link kênh YouTube hoặc Channel ID (UC...).
fn normalize_username(raw: &str) -> String {
    let mut v = raw.trim().to_string();
    if v.is_empty() {
        return String::new();
    }

    let lower = v.to_ascii_lowercase();
    if let Some(pos) = lower.find("youtube.com/") {
        let rest = v[pos + "youtube.com/".len()..].to_string();
        let stop = |c: char| c == '/' || c == '?' || c == '#' || c.is_whitespace();
        if rest.starts_with('@') {
            let end = rest.find(stop).unwrap_or(rest.len());
            v = rest[..end].to_string();
        } else if rest.to_ascii_lowercase().starts_with("channel/") {
            let r2 = &rest["channel/".len()..];
            let end = r2.find(stop).unwrap_or(r2.len());
            v = r2[..end].to_string();
        }
    }

    let v: String = v.chars().filter(|c| !c.is_whitespace()).collect();
    if v.is_empty() {
        return String::new();
    }
    if is_channel_id(&v) {
        return v;
    }
    let v = v.trim_start_matches('@');
    if v.is_empty() {
        String::new()
    } else {
        format!("@{v}")
    }
}

fn pct_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn build_url(username: &str) -> String {
    let (prefix, body) = match username.strip_prefix('@') {
        Some(rest) => ("@", rest),
        None => ("", username),
    };
    format!("{BASE_URL}?id={prefix}{}", pct_encode(body))
}

// ---------- Tiện ích ----------
fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn error_html(username: &str, secs: u64) -> String {
    format!(
        "<!doctype html><meta charset=\"utf-8\"><body style=\"margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:transparent;font-family:Segoe UI,sans-serif;color:#ffd1e1;text-shadow:0 0 3px #000;text-align:center;padding:16px;box-sizing:border-box\">\
         <div><div style=\"font-size:40px\">🌸</div><h3 style=\"margin:6px 0\">Không tải được chatbox</h3>\
         <p style=\"margin:4px 0\">{}</p>\
         <small>Kiểm tra mạng. Nếu nhà mạng chặn vercel.app hãy thử VPN hoặc đổi DNS (1.1.1.1).</small>\
         <p style=\"margin:10px 0 0;color:#ffc9da\">Tự thử lại sau {} giây...</p></div></body>",
        esc(username),
        secs
    )
}

fn open_external(url: &str) {
    if url.starts_with("http://") || url.starts_with("https://") {
        let _ = Command::new("explorer").arg(url).spawn();
    }
}

#[cfg(windows)]
#[link(name = "user32")]
extern "system" {
    fn MessageBoxW(hwnd: *mut std::ffi::c_void, text: *const u16, caption: *const u16, utype: u32) -> i32;
}

/// Hộp thoại Windows. `utype`: 0x10 = lỗi, 0x40 = thông tin, +0x1 = OK/Cancel. Trả về 1 nếu bấm OK.
fn message_box_ex(title: &str, text: &str, utype: u32) -> i32 {
    #[cfg(windows)]
    {
        let t: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let c: Vec<u16> = title.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe { MessageBoxW(std::ptr::null_mut(), t.as_ptr(), c.as_ptr(), utype) }
    }
    #[cfg(not(windows))]
    {
        let _ = utype;
        eprintln!("{title}: {text}");
        1
    }
}

fn message_box(title: &str, text: &str) {
    message_box_ex(title, text, 0x10);
}

#[cfg(windows)]
fn hidden(cmd: &mut Command) -> &mut Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(0x0800_0000) // CREATE_NO_WINDOW
}
#[cfg(not(windows))]
fn hidden(cmd: &mut Command) -> &mut Command {
    cmd
}

const WEBVIEW2_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";

/// Tự tải bộ cài WebView2 Runtime (Evergreen bootstrapper, ~2 MB) của Microsoft rồi cài im lặng.
fn install_webview2_runtime() -> Result<(), String> {
    let dir = data_dir().join("setup");
    fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục tạm: {e}"))?;
    let exe = dir.join("MicrosoftEdgeWebview2Setup.exe");
    let _ = fs::remove_file(&exe);
    let size_ok = |p: &PathBuf| fs::metadata(p).map(|m| m.len() > 100_000).unwrap_or(false);

    // Cách 1: PowerShell (có sẵn trên mọi Windows 10/11)
    let out = exe.display().to_string().replace('\'', "''");
    let ps = format!(
        "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;\
         $ProgressPreference='SilentlyContinue';\
         Invoke-WebRequest -UseBasicParsing -Uri '{WEBVIEW2_URL}' -OutFile '{out}'"
    );
    let _ = hidden(Command::new("powershell").args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &ps])).status();

    // Cách 2: curl.exe (Windows 10 1803+)
    if !size_ok(&exe) {
        let _ = hidden(Command::new("curl.exe").args(["-L", "-s", "-o"]).arg(&exe).arg(WEBVIEW2_URL)).status();
    }
    if !size_ok(&exe) {
        return Err(format!(
            "Không tải được bộ cài WebView2. Hãy kiểm tra kết nối Internet, hoặc tự tải tại:\n{WEBVIEW2_URL}"
        ));
    }

    let status = Command::new(&exe)
        .args(["/silent", "/install"])
        .status()
        .map_err(|e| format!("Không chạy được bộ cài WebView2: {e}"))?;
    let _ = fs::remove_file(&exe);
    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Cài WebView2 Runtime không thành công (mã {}). Hãy tự cài tại:\n{WEBVIEW2_URL}",
            status.code().unwrap_or(-1)
        ))
    }
}

// ---------- Tạo cửa sổ ----------
fn create_launcher(
    target: &EventLoopWindowTarget<UserEvent>,
    ctx: &mut WebContext,
    proxy: &EventLoopProxy<UserEvent>,
) -> Result<Launcher, Box<dyn std::error::Error>> {
    let window = WindowBuilder::new()
        .with_title("YouTube Live Chatbox Fetcher")
        .with_inner_size(LogicalSize::new(480.0, 700.0))
        .with_min_inner_size(LogicalSize::new(440.0, 640.0))
        .build(target)?;

    let p = proxy.clone();
    let webview = WebViewBuilder::new_with_web_context(ctx)
        .with_additional_browser_args(BROWSER_ARGS)
        .with_html(LAUNCHER_HTML)
        .with_ipc_handler(move |req| {
            let _ = p.send_event(UserEvent::Launcher(req.body().clone()));
        })
        .build(&window)?;

    Ok(Launcher { window, webview })
}

#[allow(clippy::too_many_arguments)]
fn create_popup(
    target: &EventLoopWindowTarget<UserEvent>,
    ctx: &mut WebContext,
    proxy: &EventLoopProxy<UserEvent>,
    id: u32,
    username: &str,
    url: &str,
    width: f64,
    height: f64,
    on_top: bool,
    opacity: u32,
    offset: f64,
) -> Result<Popup, Box<dyn std::error::Error>> {
    let window = WindowBuilder::new()
        .with_title(format!("Live Chat - {username}"))
        .with_decorations(false) // bỏ thanh tiêu đề Windows (- □ X)
        .with_transparent(true) // nền cửa sổ trong suốt
        .with_always_on_top(on_top)
        .with_inner_size(LogicalSize::new(width, height))
        .with_min_inner_size(LogicalSize::new(240.0, 160.0))
        .with_position(LogicalPosition::new(80.0 + offset, 80.0 + offset))
        .build(target)?;

    let ready = Arc::new(AtomicBool::new(false));
    let attempt = Arc::new(AtomicU32::new(0));

    let script = POPUP_JS
        .replace("__CSS_JSON__", &serde_json::to_string(&read_css())?)
        .replace("__TITLE_JSON__", &serde_json::to_string(username)?)
        .replace("__OPACITY__", &opacity.to_string());

    let ipc_proxy = proxy.clone();
    let load_proxy = proxy.clone();
    let ready_l = ready.clone();
    let attempt_l = attempt.clone();

    let webview = WebViewBuilder::new_with_web_context(ctx)
        .with_additional_browser_args(BROWSER_ARGS)
        .with_transparent(true)
        .with_initialization_script(script) // chạy trong mọi frame (kể cả iframe YouTube chat)
        .with_ipc_handler(move |req| {
            let _ = ipc_proxy.send_event(UserEvent::Popup(id, req.body().clone()));
        })
        .with_on_page_load_handler(move |event, _url| match event {
            PageLoadEvent::Started => {
                ready_l.store(false, Ordering::SeqCst);
                let a = attempt_l.fetch_add(1, Ordering::SeqCst) + 1;
                let p = load_proxy.clone();
                // Treo quá lâu (không tải xong) thì coi như lỗi
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(45));
                    let _ = p.send_event(UserEvent::Check(id, a));
                });
            }
            PageLoadEvent::Finished => {
                let a = attempt_l.load(Ordering::SeqCst);
                let p = load_proxy.clone();
                // Tải xong mà trang chưa báo "ready" => đang ở trang lỗi của trình duyệt
                thread::spawn(move || {
                    thread::sleep(Duration::from_secs(4));
                    let _ = p.send_event(UserEvent::Check(id, a));
                });
            }
        })
        .with_new_window_req_handler(|u, _features| {
            open_external(&u);
            NewWindowResponse::Deny
        })
        .with_url(url)
        .build(&window)?;

    // Lớp dự phòng nếu sự kiện tải trang không bao giờ được gửi
    let p = proxy.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(50));
        let _ = p.send_event(UserEvent::Check(id, 0));
    });

    Ok(Popup {
        window,
        webview,
        username: username.to_string(),
        url: url.to_string(),
        ready,
        attempt,
        retries: 0,
        showing_error: false,
        hover: None,
    })
}

// ---------- Xử lý logic ----------
fn js_str(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

fn launcher_eval(state: &State, js: &str) {
    if let Some(l) = &state.launcher {
        let _ = l.webview.evaluate_script(js);
    }
}

fn launcher_status(state: &State, kind: &str, msg: &str) {
    launcher_eval(state, &format!("window.__status({},{})", js_str(kind), js_str(msg)));
}

fn update_count(state: &State) {
    POPUP_COUNT.store(state.popups.len(), Ordering::SeqCst);
    launcher_eval(state, &format!("window.__count({})", state.popups.len()));
}

fn show_failure(p: &mut Popup, proxy: &EventLoopProxy<UserEvent>, id: u32) {
    p.showing_error = true;
    p.hover = None;
    let delay = (3u64 * 2u64.pow(p.retries.min(4))).min(30);
    p.retries += 1;
    let _ = p.webview.load_html(&error_html(&p.username, delay));
    let px = proxy.clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(delay));
        let _ = px.send_event(UserEvent::Retry(id));
    });
}

fn handle_launcher(state: &mut State, target: &EventLoopWindowTarget<UserEvent>, msg: &str) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(msg) else { return };
    match v.get("c").and_then(|c| c.as_str()).unwrap_or("") {
        "init" => {
            launcher_eval(
                state,
                &format!("window.__init({{opacity:{}}});window.__count({})", load_opacity(), state.popups.len()),
            );
        }
        "fetch" => {
            let username = normalize_username(v.get("username").and_then(|x| x.as_str()).unwrap_or(""));
            if username.is_empty() {
                launcher_status(
                    state,
                    "error",
                    "Vui lòng nhập username hoặc Channel ID (ví dụ: @MinhSoora).",
                );
                return;
            }
            let width = v.get("width").and_then(|x| x.as_f64()).unwrap_or(420.0).clamp(240.0, 3000.0);
            let height = v.get("height").and_then(|x| x.as_f64()).unwrap_or(640.0).clamp(160.0, 3000.0);
            let on_top = v.get("top").and_then(|x| x.as_bool()).unwrap_or(true);
            let opacity = v.get("opacity").and_then(|x| x.as_u64()).unwrap_or(DEFAULT_OPACITY as u64).min(100) as u32;
            let url = build_url(&username);
            let id = state.next_id;
            state.next_id += 1;
            let offset = ((state.popups.len() % 8) * 28) as f64;
            let proxy = state.proxy.clone();

            match create_popup(target, &mut state.ctx, &proxy, id, &username, &url, width, height, on_top, opacity, offset) {
                Ok(p) => {
                    state.popups.insert(id, p);
                    update_count(state);
                    launcher_status(
                        state,
                        "success",
                        &format!("Đã mở chatbox của {username}. Nếu chưa thấy chat, popup sẽ tự thử lại."),
                    );
                }
                Err(e) => launcher_status(state, "error", &format!("Không mở được popup: {e}")),
            }
        }
        "closeAll" => {
            state.popups.clear();
            update_count(state);
        }
        "editCss" => {
            let path = ensure_custom_css();
            let _ = Command::new("notepad").arg(&path).spawn();
            launcher_status(state, "success", "Đã mở custom.css. Lưu file rồi mở popup mới để áp dụng.");
        }
        "saveOpacity" => {
            if let Some(o) = v.get("v").and_then(|x| x.as_u64()) {
                save_opacity(o.min(100) as u32);
            }
        }
        _ => {}
    }
}

fn handle_popup(state: &mut State, id: u32, msg: &str) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(msg) else { return };
    let cmd = v.get("c").and_then(|c| c.as_str()).unwrap_or("");
    let proxy = state.proxy.clone();

    match cmd {
        "close" => {
            state.popups.remove(&id);
            update_count(state);
        }
        "opacity" => {
            if let Some(o) = v.get("v").and_then(|x| x.as_u64()) {
                let o = o.min(100) as u32;
                save_opacity(o);
                launcher_eval(state, &format!("window.__setOpacity({{opacity:{o}}})"));
            }
        }
        _ => {
            let Some(p) = state.popups.get_mut(&id) else { return };
            match cmd {
                "ready" => {
                    if !p.showing_error {
                        p.ready.store(true, Ordering::SeqCst);
                        p.retries = 0;
                        p.hover = None;
                    }
                }
                "error" => {
                    if !p.showing_error {
                        show_failure(p, &proxy, id);
                    }
                }
                "drag" => {
                    let _ = p.window.drag_window();
                }
                "resize" => {
                    let dir = match v.get("d").and_then(|d| d.as_str()).unwrap_or("") {
                        "n" => Some(ResizeDirection::North),
                        "s" => Some(ResizeDirection::South),
                        "e" => Some(ResizeDirection::East),
                        "w" => Some(ResizeDirection::West),
                        "ne" => Some(ResizeDirection::NorthEast),
                        "nw" => Some(ResizeDirection::NorthWest),
                        "se" => Some(ResizeDirection::SouthEast),
                        "sw" => Some(ResizeDirection::SouthWest),
                        _ => None,
                    };
                    if let Some(d) = dir {
                        let _ = p.window.drag_resize_window(d);
                    }
                }
                _ => {}
            }
        }
    }
}

fn handle_check(state: &mut State, id: u32, attempt: u32) {
    let proxy = state.proxy.clone();
    if let Some(p) = state.popups.get_mut(&id) {
        if p.attempt.load(Ordering::SeqCst) == attempt && !p.ready.load(Ordering::SeqCst) && !p.showing_error {
            show_failure(p, &proxy, id);
        }
    }
}

fn handle_retry(state: &mut State, id: u32) {
    if let Some(p) = state.popups.get_mut(&id) {
        if p.showing_error {
            p.showing_error = false;
            p.ready.store(false, Ordering::SeqCst);
            p.hover = None;
            let _ = p.webview.load_url(&p.url);
        }
    }
}

/// Báo cho trang biết chuột có đang nằm trong cửa sổ không (để hiện/ẩn thanh công cụ).
fn handle_tick(state: &mut State) {
    for p in state.popups.values_mut() {
        let (Ok(cur), Ok(pos)) = (p.window.cursor_position(), p.window.outer_position()) else { continue };
        let size = p.window.outer_size();
        let inside = cur.x >= pos.x as f64
            && cur.x < pos.x as f64 + size.width as f64
            && cur.y >= pos.y as f64
            && cur.y < pos.y as f64 + size.height as f64;
        if p.hover != Some(inside) {
            p.hover = Some(inside);
            let _ = p.webview.evaluate_script(&format!("window.__ylcfHover&&window.__ylcfHover({inside})"));
        }
    }
}

fn main() {
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let web_dir = data_dir().join("webview");
    let _ = fs::create_dir_all(&web_dir);
    let mut ctx = WebContext::new(Some(web_dir));
    let launcher = match create_launcher(&event_loop, &mut ctx, &proxy) {
        Ok(l) => Some(l),
        Err(first_err) => {
            // Thường do máy chưa có Microsoft Edge WebView2 Runtime (mã 0x80070002): tự cài rồi thử lại
            let ask = format!(
                "Không khởi động được giao diện:\n{first_err}\n\n\
                 Nhiều khả năng máy chưa có Microsoft Edge WebView2 Runtime.\n\
                 Bấm OK để ứng dụng tự tải và cài đặt (cần Internet, mất khoảng 1 phút, \
                 có thể hiện hộp thoại xin quyền Administrator).\n\
                 Bấm Cancel để thoát."
            );
            if message_box_ex("YouTube Live Chatbox Fetcher", &ask, 0x41) != 1 {
                return;
            }
            if let Err(msg) = install_webview2_runtime() {
                message_box("YouTube Live Chatbox Fetcher", &msg);
                return;
            }
            match create_launcher(&event_loop, &mut ctx, &proxy) {
                Ok(l) => Some(l),
                Err(e) => {
                    message_box(
                        "YouTube Live Chatbox Fetcher",
                        &format!(
                            "Đã cài WebView2 nhưng vẫn không khởi động được:\n{e}\n\n\
                             Hãy khởi động lại máy rồi mở lại ứng dụng."
                        ),
                    );
                    return;
                }
            }
        }
    };

    // Luồng nhỏ báo "tick" mỗi 400ms khi có popup (để hiện/ẩn thanh công cụ khi rê chuột)
    let tick_proxy = proxy.clone();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_millis(400));
        if POPUP_COUNT.load(Ordering::SeqCst) > 0 && tick_proxy.send_event(UserEvent::Tick).is_err() {
            break;
        }
    });

    let mut state = State { launcher, popups: HashMap::new(), ctx, proxy, next_id: 1 };

    event_loop.run(move |event, target, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::UserEvent(ue) => match ue {
                UserEvent::Launcher(msg) => handle_launcher(&mut state, target, &msg),
                UserEvent::Popup(id, msg) => handle_popup(&mut state, id, &msg),
                UserEvent::Check(id, attempt) => handle_check(&mut state, id, attempt),
                UserEvent::Retry(id) => handle_retry(&mut state, id),
                UserEvent::Tick => handle_tick(&mut state),
            },
            Event::WindowEvent { event: WindowEvent::CloseRequested, window_id, .. } => {
                if state.launcher.as_ref().map(|l| l.window.id()) == Some(window_id) {
                    state.launcher = None; // popup đang mở vẫn chạy tiếp
                } else {
                    let found = state
                        .popups
                        .iter()
                        .find(|(_, p)| p.window.id() == window_id)
                        .map(|(id, _)| *id);
                    if let Some(id) = found {
                        state.popups.remove(&id);
                    }
                    update_count(&state);
                }
            }
            _ => {}
        }

        if state.launcher.is_none() && state.popups.is_empty() {
            *control_flow = ControlFlow::Exit;
        }
    });
}
