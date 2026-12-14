#[allow(
    non_snake_case,
    non_upper_case_globals,
    non_camel_case_types,
    dead_code,
    clippy::all
)]
pub mod Microsoft {
    pub mod Web {
        pub mod WebView2 {
            pub mod Win32 {
                mod windows_link {
                    // MSVC: liên kết tĩnh như bản gốc
                    #[cfg(target_env = "msvc")]
                    macro_rules! link_webview2 {
                        ($library:literal $abi:literal fn $($function:tt)*) => (
                            #[link(name = "WebView2LoaderStatic", kind = "static")]
                            extern $abi {
                                pub fn $($function)*;
                            }
                        )
                    }

                    // GNU (build chéo): nạp WebView2Loader.dll lúc chạy từ bản nhúng trong file .exe,
                    // nên không cần file DLL đi kèm.
                    #[cfg(not(target_env = "msvc"))]
                    macro_rules! link_webview2 {
                        ($library:literal $abi:literal fn $name:ident($($arg:ident : $argty:ty),* $(,)?) -> $ret:ty) => (
                            pub unsafe fn $name($($arg: $argty),*) -> $ret {
                                type F = unsafe extern $abi fn($($argty),*) -> $ret;
                                let p = $crate::loader::resolve(concat!(stringify!($name), "\0"));
                                let f: F = ::core::mem::transmute::<usize, F>(p);
                                f($($arg),*)
                            }
                        )
                    }

                    pub(crate) use link_webview2 as link;
                }

                include!("bindings.rs");
            }
        }
    }
}

pub mod declared_interfaces;

#[cfg(test)]
mod test {
    use windows_core::w;

    use crate::Microsoft::Web::WebView2::Win32::*;

    #[test]
    fn compare_eq() {
        let mut result = 1;
        unsafe { CompareBrowserVersions(w!("1.0.0"), w!("1.0.0"), &mut result) }.unwrap();
        assert_eq!(0, result);
    }

    #[test]
    fn compare_lt() {
        let mut result = 0;
        unsafe { CompareBrowserVersions(w!("1.0.0"), w!("1.0.1"), &mut result) }.unwrap();
        assert_eq!(-1, result);
    }

    #[test]
    fn compare_gt() {
        let mut result = 0;
        unsafe { CompareBrowserVersions(w!("2.0.0"), w!("1.0.1"), &mut result) }.unwrap();
        assert_eq!(1, result);
    }
}

/// Nạp WebView2Loader.dll nhúng sẵn trong file .exe (chỉ dùng cho target GNU).
#[cfg(not(target_env = "msvc"))]
pub mod loader {
    use std::{
        ffi::c_void,
        fs,
        path::PathBuf,
        sync::OnceLock,
    };

    #[link(name = "kernel32")]
    extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn GetProcAddress(module: *mut c_void, name: *const u8) -> *mut c_void;
    }

    static DLL: &[u8] = include_bytes!("../x64/WebView2Loader.dll");
    static HANDLE: OnceLock<usize> = OnceLock::new();

    fn wide(s: &std::ffi::OsStr) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        s.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn extract() -> Option<PathBuf> {
        let base = std::env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(std::env::temp_dir)
            .join("YouTubeLiveChatboxFetcher")
            .join("bin");
        fs::create_dir_all(&base).ok()?;
        let target = base.join(format!("WebView2Loader-{}.dll", DLL.len()));
        let ok = fs::metadata(&target).map(|m| m.len() == DLL.len() as u64).unwrap_or(false);
        if !ok {
            // Ghi ra file tạm rồi đổi tên để tránh file dở dang
            let tmp = base.join(format!("WebView2Loader-{}.{}.tmp", DLL.len(), std::process::id()));
            fs::write(&tmp, DLL).ok()?;
            if fs::rename(&tmp, &target).is_err() {
                let _ = fs::remove_file(&tmp);
                if !target.exists() {
                    return None;
                }
            }
        }
        Some(target)
    }

    fn module() -> usize {
        *HANDLE.get_or_init(|| unsafe {
            let mut h = std::ptr::null_mut();
            if let Some(p) = extract() {
                h = LoadLibraryW(wide(p.as_os_str()).as_ptr());
            }
            if h.is_null() {
                // Dự phòng: DLL nằm cạnh file .exe hoặc trong PATH
                h = LoadLibraryW(wide(std::ffi::OsStr::new("WebView2Loader.dll")).as_ptr());
            }
            h as usize
        })
    }

    /// `name` phải kết thúc bằng '\0'.
    pub fn resolve(name: &str) -> usize {
        let m = module();
        if m == 0 {
            panic!("Khong nap duoc WebView2Loader.dll");
        }
        let p = unsafe { GetProcAddress(m as *mut c_void, name.as_ptr()) } as usize;
        if p == 0 {
            panic!("WebView2Loader.dll thieu ham {}", name.trim_end_matches('\0'));
        }
        p
    }
}
