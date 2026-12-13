// Nhúng icon vào file .exe khi build cho Windows
fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = winres::WindowsResource::new();
        res.set_icon("assets/icon.ico");
        res.set("ProductName", "YouTube Live Chatbox Fetcher");
        res.set("FileDescription", "YouTube Live Chatbox Fetcher");
        res.set("LegalCopyright", "App by Claude & MinhSoora");
        // Cross-compile từ Linux sang windows-gnu: dùng bộ công cụ mingw-w64
        if std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("gnu") && !cfg!(windows) {
            res.set_windres_path("x86_64-w64-mingw32-windres");
            res.set_ar_path("x86_64-w64-mingw32-ar");
        }
        if let Err(e) = res.compile() {
            println!("cargo:warning=Khong nhung duoc icon: {e}");
        }
    }
    println!("cargo:rerun-if-changed=assets/icon.ico");
}
