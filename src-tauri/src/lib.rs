use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager};

#[cfg(target_os = "macos")]
mod vision_ocr {
    use std::ffi::{CStr, CString};
    use std::os::raw::c_char;

    unsafe extern "C" {
        fn deerworks_vision_recognize_text(
            bytes: *const u8,
            length: usize,
            languages_json: *const c_char,
            out_json: *mut *mut c_char,
            out_error: *mut *mut c_char,
        ) -> i32;
        fn deerworks_vision_detect_rectangles(
            bytes: *const u8,
            length: usize,
            out_json: *mut *mut c_char,
            out_error: *mut *mut c_char,
        ) -> i32;
        fn deerworks_vision_free_result(value: *mut c_char);
    }

    /// Run Apple Vision text recognition on an upright image. The browser
    /// normalizes EXIF orientation before sending bytes to this bridge.
    pub fn recognize(image_bytes: &[u8], languages: &[String]) -> Result<serde_json::Value, String> {
        let languages_json = serde_json::to_string(languages).map_err(|e| e.to_string())?;
        let languages_json = CString::new(languages_json).map_err(|e| e.to_string())?;
        let mut out_json: *mut c_char = std::ptr::null_mut();
        let mut out_error: *mut c_char = std::ptr::null_mut();
        let code = unsafe {
            deerworks_vision_recognize_text(
                image_bytes.as_ptr(),
                image_bytes.len(),
                languages_json.as_ptr(),
                &mut out_json,
                &mut out_error,
            )
        };
        let result = if code == 0 && !out_json.is_null() {
            let bytes = unsafe { CStr::from_ptr(out_json) }.to_bytes();
            serde_json::from_slice::<serde_json::Value>(bytes)
                .map_err(|e| format!("Vision returned invalid JSON: {e}"))
        } else if !out_error.is_null() {
            Err(unsafe { CStr::from_ptr(out_error) }.to_string_lossy().into_owned())
        } else {
            Err("Apple Vision failed without an error message".to_string())
        };
        unsafe {
            if !out_json.is_null() {
                deerworks_vision_free_result(out_json);
            }
            if !out_error.is_null() {
                deerworks_vision_free_result(out_error);
            }
        }
        result
    }

    /// Return raw quadrilateral candidates. Device-registry filtering and
    /// nested frame/screen selection are deliberately left to the editor.
    pub fn detect_rectangles(image_bytes: &[u8]) -> Result<serde_json::Value, String> {
        let mut out_json: *mut c_char = std::ptr::null_mut();
        let mut out_error: *mut c_char = std::ptr::null_mut();
        let code = unsafe {
            deerworks_vision_detect_rectangles(
                image_bytes.as_ptr(),
                image_bytes.len(),
                &mut out_json,
                &mut out_error,
            )
        };
        let result = if code == 0 && !out_json.is_null() {
            let bytes = unsafe { CStr::from_ptr(out_json) }.to_bytes();
            serde_json::from_slice::<serde_json::Value>(bytes)
                .map_err(|e| format!("Vision returned invalid JSON: {e}"))
        } else if !out_error.is_null() {
            Err(unsafe { CStr::from_ptr(out_error) }.to_string_lossy().into_owned())
        } else {
            Err("Apple Vision failed without an error message".to_string())
        };
        unsafe {
            if !out_json.is_null() {
                deerworks_vision_free_result(out_json);
            }
            if !out_error.is_null() {
                deerworks_vision_free_result(out_error);
            }
        }
        result
    }
}

/// Recognize promotion text with Apple Vision. This command is intentionally
/// narrow: only image bytes + recognition languages go in, only line-level
/// observations come out. All filtering, grouping and file placement remain
/// in JavaScript and none of this working state is written to the project.
#[tauri::command(async)]
fn vision_recognize_text(
    image_base64: String,
    languages: Option<Vec<String>>,
) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::Engine as _;
        let encoded = image_base64
            .split_once(',')
            .map(|(_, rest)| rest)
            .unwrap_or(&image_base64);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded.as_bytes())
            .map_err(|e| format!("Invalid image data: {e}"))?;
        let langs = languages.unwrap_or_else(|| vec!["en-US".to_string(), "zh-Hans".to_string()]);
        vision_ocr::recognize(&bytes, &langs)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (image_base64, languages);
        Err("Flattened screenshot decomposition is available on macOS only".to_string())
    }
}

/// Find device-like screen candidates in the whole flattened image.
#[tauri::command(async)]
fn vision_detect_rectangles(image_base64: String) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "macos")]
    {
        use base64::Engine as _;
        let encoded = image_base64
            .split_once(',')
            .map(|(_, rest)| rest)
            .unwrap_or(&image_base64);
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(encoded.as_bytes())
            .map_err(|e| format!("Invalid image data: {e}"))?;
        vision_ocr::detect_rectangles(&bytes)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = image_base64;
        Err("Flattened screenshot decomposition is available on macOS only".to_string())
    }
}

// Read the user's Apple App Store storefront (country/region) via
// StoreKit. This is the region the AI availability policy is based on;
// it may change over time, so it is queried on demand and never cached
// on disk.
#[cfg(target_os = "macos")]
#[link(name = "StoreKit", kind = "framework")]
extern "C" {}

#[cfg(target_os = "macos")]
fn read_storefront_country_code() -> Option<String> {
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::ffi::CStr;

    autoreleasepool(|_| unsafe {
        let cls = AnyClass::get(c"SKPaymentQueue")?;
        let queue: *mut AnyObject = objc2::msg_send![cls, defaultQueue];
        if queue.is_null() {
            return None;
        }
        let storefront: *mut AnyObject = objc2::msg_send![queue, storefront];
        if storefront.is_null() {
            return None;
        }
        let country: *mut AnyObject = objc2::msg_send![storefront, countryCode];
        if country.is_null() {
            return None;
        }
        let utf8: *const std::os::raw::c_char = objc2::msg_send![country, UTF8String];
        if utf8.is_null() {
            return None;
        }
        Some(CStr::from_ptr(utf8).to_string_lossy().into_owned())
    })
}

// ===== Watched screenshots folder =================================
// Watches one directory (per project) and notifies the frontend for each
// newly created image file, so screenshots can be auto-imported and
// grouped by resolution.
struct WatchState {
    watcher: std::sync::Mutex<Option<notify::RecommendedWatcher>>,
}

/// Tracks whether the frontend is ready to receive open-file events.
/// Files opened before that are queued and collected via a command.
struct OpenState {
    ready: std::sync::atomic::AtomicBool,
    pending: std::sync::Mutex<Option<String>>,
}

/// UI language of the native chrome (menu bar, window titles).
/// The frontend syncs its choice via the set_app_locale command; the
/// value is persisted so the next launch starts in the same language.
struct LocaleState {
    locale: std::sync::Mutex<String>,
}

/// Pick the right string for the current UI locale (en | zh-CN).
fn l10n<'a>(locale: &str, en: &'a str, zh: &'a str) -> &'a str {
    if locale == "zh-CN" {
        zh
    } else {
        en
    }
}

/// Text for macOS predefined menu items. Passing None keeps the system
/// default (which follows the OS language); zh-CN overrides it so the
/// built-in items (Undo, Copy, Close Window, …) match the app language.
fn l10n_opt<'a>(locale: &str, zh: &'a str) -> Option<&'a str> {
    if locale == "zh-CN" {
        Some(zh)
    } else {
        None
    }
}

/// Localized title for the lazily created child windows.
fn window_title(locale: &str, window: &str) -> String {
    match window {
        "settings" => l10n(locale, "Settings", "设置").to_string(),
        "about" => l10n(locale, "About DeerWorks", "关于第二工场").to_string(),
        "new-project" => l10n(locale, "New Project", "新建项目").to_string(),
        "languages" => l10n(locale, "Project Languages", "项目语言").to_string(),
        "export" => l10n(locale, "Export", "导出").to_string(),
        _ => String::new(),
    }
}

fn normalize_locale(locale: &str) -> String {
    let s = locale.trim().to_lowercase();
    if s.starts_with("zh") {
        "zh-CN".to_string()
    } else {
        "en".to_string()
    }
}

/// Locale is persisted as one line in the app config dir so the menu can
/// be built in the right language before the frontend has run.
fn saved_locale_path(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    let dir = app.path().app_config_dir().ok()?;
    Some(dir.join("ui-locale"))
}

fn read_saved_locale(app: &tauri::AppHandle) -> String {
    saved_locale_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|s| normalize_locale(&s))
        .unwrap_or_else(|| "en".to_string())
}

fn persist_locale(app: &tauri::AppHandle, locale: &str) {
    if let Some(p) = saved_locale_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, locale);
    }
}

/// Frontend reports the UI language chosen in Settings (en | zh-CN).
/// Rebuilds the native menu and retitles open child windows.
#[tauri::command]
fn set_app_locale(
    app: tauri::AppHandle,
    state: tauri::State<'_, LocaleState>,
    locale: String,
) -> Result<(), String> {
    let norm = normalize_locale(&locale);
    {
        let mut current = state.locale.lock().unwrap();
        if *current == norm {
            return Ok(());
        }
        *current = norm.clone();
    }

    // Rebuild the menu BEFORE persisting: if the rebuild fails we must not
    // remember a language the native chrome couldn't apply
    #[cfg(target_os = "macos")]
    {
        let menu = build_app_menu(&app, &norm).map_err(|e| e.to_string())?;
        app.set_menu(menu).map_err(|e| e.to_string())?;
        #[cfg(target_os = "macos")]
        apply_app_menu_name(&norm);
    }

    persist_locale(&app, &norm);

    for name in ["settings", "about", "new-project", "languages", "export"] {
        if let Some(w) = app.get_webview_window(name) {
            let _ = w.set_title(&window_title(&norm, name));
        }
    }
    Ok(())
}

#[tauri::command]
fn frontend_ready(state: tauri::State<'_, OpenState>) {
    state.ready.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
fn take_pending_open_file(state: tauri::State<'_, OpenState>) -> Option<String> {
    state.pending.lock().unwrap().take()
}

/// Whether this is a debug build. The frontend keeps the WKWebView devtools
/// context menu (Reload / Inspect Element) in debug builds and suppresses
/// it in release ones.
#[tauri::command]
fn is_dev_build() -> bool {
    cfg!(debug_assertions)
}

/// F12 in debug builds: open/close the WKWebView devtools for the
/// focused webview (main window as fallback). No-op in release builds.
#[tauri::command]
fn open_devtools_window(app: tauri::AppHandle) {
    // WKWebView devtools are compiled in for debug builds only (no
    // `devtools` cargo feature); release builds get a no-op and the
    // frontend gates F12 behind is_dev_build.
    #[cfg(debug_assertions)]
    if let Some(w) = app.get_webview_window("main") {
        if w.is_devtools_open() {
            w.close_devtools();
        } else {
            w.open_devtools();
        }
    }
    #[cfg(not(debug_assertions))]
    {
        let _ = app; // release: no-op, silence unused parameter
    }
}

#[tauri::command]
fn get_default_watch_dir() -> Option<String> {
    std::env::var_os("HOME").map(|h| {
        std::path::PathBuf::from(h)
            .join("Desktop")
            .to_string_lossy()
            .into_owned()
    })
}

#[tauri::command]
fn set_watch_dir(
    app: tauri::AppHandle,
    state: tauri::State<'_, WatchState>,
    path: String,
) -> Result<(), String> {
    use notify::Watcher;

    // Stop any previous watcher
    *state.watcher.lock().unwrap() = None;

    let dir = std::path::PathBuf::from(&path);
    if !dir.is_dir() {
        return Err(format!("Not a directory: {}", path));
    }

    let app_handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
        if let Ok(event) = res {
            let relevant = matches!(
                event.kind,
                notify::EventKind::Create(_)
                    | notify::EventKind::Remove(_)
                    | notify::EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            if relevant {
                let has_image = event.paths.iter().any(|p| {
                    let ext = p
                        .extension()
                        .map(|e| e.to_string_lossy().to_lowercase())
                        .unwrap_or_default();
                    matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic")
                });
                if has_image {
                    let _ = app_handle.emit("watch-folder-changed", serde_json::json!({}));
                }
            }
        }
    })
    .map_err(|e| e.to_string())?;

    watcher
        .watch(&dir, notify::RecursiveMode::NonRecursive)
        .map_err(|e| e.to_string())?;

    *state.watcher.lock().unwrap() = Some(watcher);
    Ok(())
}

// Watches every folder of the current project's Gallery (recursively only
// when the Source asks for it). Any change emits "gallery-changed" and the
// frontend re-scans the (small) list.
#[derive(serde::Deserialize)]
struct GalleryWatchSource {
    path: String,
    #[serde(default)]
    recursive: bool,
}

#[tauri::command]
fn set_gallery_watch_dirs(
    app: tauri::AppHandle,
    state: tauri::State<'_, WatchState>,
    sources: Vec<GalleryWatchSource>,
) -> Result<(), String> {
    use notify::Watcher;

    // Stop the previous project's watcher, if any.
    *state.watcher.lock().unwrap() = None;
    if sources.is_empty() {
        return Ok(());
    }

    let app_handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: Result<notify::Event, notify::Error>| {
        if let Ok(event) = res {
            let structural = matches!(
                event.kind,
                notify::EventKind::Create(_)
                    | notify::EventKind::Remove(_)
                    | notify::EventKind::Modify(notify::event::ModifyKind::Name(_))
            );
            let data_modified = matches!(
                event.kind,
                notify::EventKind::Modify(notify::event::ModifyKind::Data(_))
            );
            let has_image = event.paths.iter().any(|p| {
                let ext = p
                    .extension()
                    .map(|e| e.to_string_lossy().to_lowercase())
                    .unwrap_or_default();
                matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "bmp")
            });
            if structural || (data_modified && has_image) {
                let _ = app_handle.emit("gallery-changed", serde_json::json!({}));
            }
        }
    })
    .map_err(|e| e.to_string())?;

    for src in &sources {
        let p = std::path::Path::new(&src.path);
        if p.is_dir() {
            // A single inaccessible folder must not kill the watcher for
            // the other folders; the frontend marks it as missing.
            let mode = if src.recursive { notify::RecursiveMode::Recursive } else { notify::RecursiveMode::NonRecursive };
            let _ = watcher.watch(p, mode);
        }
    }

    *state.watcher.lock().unwrap() = Some(watcher);
    Ok(())
}

/// Write a .deer project file atomically (temp file + rename).
#[tauri::command]
fn save_project_file(path: String, contents: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    let tmp = p.with_extension("deerworks.tmp");
    std::fs::write(&tmp, contents.as_bytes()).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, p).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(())
}

#[derive(serde::Serialize)]
struct DirImage {
    name: String,
    path: String,
    rel: String,
    modified: u64,
    size: u64,
}

/// List image files in a directory (with optional recursive descent),
/// newest first. `rel` is the path relative to the source root.
#[tauri::command]
fn list_directory_images(
    path: String,
    recursive: Option<bool>,
    skip_dirs: Option<Vec<String>>,
) -> Result<Vec<DirImage>, String> {
    let recursive = recursive.unwrap_or(false);
    // Source-relative directory paths to leave out of the recursive scan.
    // A skipped directory also skips everything below it.
    let skip_dirs: Vec<String> = skip_dirs
        .unwrap_or_default()
        .into_iter()
        .map(|s| s.replace('\\', "/").trim_matches('/').to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    let mut stack: Vec<(std::path::PathBuf, String)> = vec![(std::path::PathBuf::from(&path), String::new())];
    let mut items = Vec::new();
    while let Some((dir_path, prefix)) = stack.pop() {
        let dir = match std::fs::read_dir(&dir_path) {
            Ok(d) => d,
            Err(e) => {
                if prefix.is_empty() { return Err(e.to_string()); }
                continue;
            }
        };
        for entry in dir.flatten() {
            // Hidden files / directories are ignored in gallery listings.
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') { continue; }
            let p = entry.path();
            let ft = match entry.file_type() { Ok(t) => t, Err(_) => continue };
            let rel = if prefix.is_empty() { name.clone() } else { format!("{}/{}", prefix, name) };
            if ft.is_dir() {
                if recursive {
                    let rel_lower = rel.to_lowercase();
                    let is_skipped = skip_dirs.iter().any(|skip| {
                        rel_lower == *skip || rel_lower.starts_with(&format!("{skip}/"))
                    });
                    if !is_skipped { stack.push((p, rel)); }
                }
                continue;
            }
            if !ft.is_file() && !p.is_file() { continue; }
            let ext = p
                .extension()
                .map(|e| e.to_string_lossy().to_lowercase())
                .unwrap_or_default();
            if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "bmp") {
                continue;
            }
            let modified = entry
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            items.push(DirImage {
                name: p.file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default(),
                path: p.to_string_lossy().into_owned(),
                rel,
                modified,
                size: entry.metadata().map(|m| m.len()).unwrap_or(0),
            });
        }
    }
    items.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(items)
}

/// Read an arbitrary local file as bytes (used by the watched-folder
/// importer; bypasses the fs-plugin scope which only covers grants).
#[tauri::command]
fn read_binary_file(path: String) -> Result<Vec<u8>, String> {
    std::fs::read(&path).map_err(|e| e.to_string())
}

/// Read a .deer project file.
#[tauri::command]
fn read_project_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------
// App Store Connect account verification.
//
// The JWT (ES256) is signed in the webview with WebCrypto using the user's
// .p8 key — the private key never leaves the app. This command only makes
// the authenticated GET request (via the system curl binary, so no HTTP
// client crate is needed) and returns { status, body }.
// ---------------------------------------------------------------------

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AppStoreConnectResponse {
    status: u16,
    body: String,
}

#[tauri::command]
async fn appstore_connect_get(jwt: String, path: Option<String>) -> Result<AppStoreConnectResponse, String> {
    // Async + spawn_blocking: a synchronous Tauri command runs on the main
    // thread, so the blocking curl call would freeze the UI (paint delayed
    // until the request finishes).
    tauri::async_runtime::spawn_blocking(move || {
        let path = path.unwrap_or_else(|| "/v1/apps?limit=1".to_string());
        if !path.starts_with("/v1/") || path.contains("..") {
            return Err("invalid App Store Connect API path".to_string());
        }
        let target = format!("https://api.appstoreconnect.apple.com{}", path);
        let auth = format!("Authorization: Bearer {}", jwt);
        let out = std::process::Command::new("curl")
            .args([
                "-g", "-sS", "--max-time", "30", "-w", "\n%{http_code}",
                "-H", &auth, &target,
            ])
            .output()
            .map_err(|e| format!("curl failed: {e}"))?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let (body, status) = match text.rsplit_once('\n') {
            Some((b, s)) => (b.to_string(), s.trim().parse::<u16>().unwrap_or(0)),
            None => (text, 0),
        };
        if status == 0 {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() { "network request failed".to_string() } else { err });
        }
        Ok(AppStoreConnectResponse { status, body })
    }).await.map_err(|e| format!("task failed: {e}"))?
}

/// Write-side counterpart of appstore_connect_get (create a new App Store
/// version and its localizations). Only the two write methods the Release
/// form needs are allowed, and the path stays on the same /v1/ surface.
#[tauri::command]
async fn appstore_connect_send(
    jwt: String,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<AppStoreConnectResponse, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !path.starts_with("/v1/") || path.contains("..") {
            return Err("invalid App Store Connect API path".to_string());
        }
        let method = method.trim().to_ascii_uppercase();
        if !matches!(method.as_str(), "POST" | "PATCH") {
            return Err("unsupported App Store Connect API method".to_string());
        }
        let target = format!("https://api.appstoreconnect.apple.com{}", path);
        let auth = format!("Authorization: Bearer {}", jwt);
        let mut args: Vec<String> = vec![
            "-g".into(), "-sS".into(), "--max-time".into(), "30".into(),
            "-w".into(), "\n%{http_code}".into(),
            "-X".into(), method,
            "-H".into(), auth,
        ];
        if let Some(body) = body {
            args.push("-H".into());
            args.push("Content-Type: application/json".into());
            args.push("--data-binary".into());
            args.push(body);
        }
        args.push(target);
        let out = std::process::Command::new("curl")
            .args(&args)
            .output()
            .map_err(|e| format!("curl failed: {e}"))?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        let (body, status) = match text.rsplit_once('\n') {
            Some((b, s)) => (b.to_string(), s.trim().parse::<u16>().unwrap_or(0)),
            None => (text, 0),
        };
        if status == 0 {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if err.is_empty() { "network request failed".to_string() } else { err });
        }
        Ok(AppStoreConnectResponse { status, body })
    }).await.map_err(|e| format!("task failed: {e}"))?
}

/// Only Apple's image/CDN hosts may be fetched with the asset commands.
fn asc_asset_url_ok(url: &str) -> bool {
    url.starts_with("https://") && (url.contains(".mzstatic.com/") || url.contains(".apple.com/"))
}

/// Download an App Store Connect image asset (app icon / screenshots)
/// into memory. Used for thumbnails in the account page.
#[tauri::command]
async fn appstore_fetch_asset(url: String) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !asc_asset_url_ok(&url) {
            return Err("unsupported asset url".to_string());
        }
        let out = std::process::Command::new("curl")
            .args(["-g", "-sS", "-L", "--max-time", "120", &url])
            .output()
            .map_err(|e| format!("curl failed: {e}"))?;
        if !out.status.success() || out.stdout.is_empty() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        Ok(out.stdout)
    }).await.map_err(|e| format!("task failed: {e}"))?
}

/// Download an App Store Connect image asset straight to a local file
/// (App Store screenshot artwork saved next to the project).
#[tauri::command]
async fn appstore_download_file(url: String, path: String) -> Result<u64, String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !asc_asset_url_ok(&url) {
            return Err("unsupported asset url".to_string());
        }
        if let Some(p) = std::path::Path::new(&path).parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        let out = std::process::Command::new("curl")
            .args(["-g", "-sS", "-L", "--max-time", "180", "-o", &path, &url])
            .output()
            .map_err(|e| format!("curl failed: {e}"))?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
        }
        std::fs::metadata(&path).map(|m| m.len()).map_err(|e| e.to_string())
    }).await.map_err(|e| format!("task failed: {e}"))?
}

// ---------------------------------------------------------------------
// .deer directory package I/O (Data Contract v1).
//
// A package is a directory tree (manifest.json, Designs/, Captures/, ...).
// All operations below verify that the target stays inside the given root
// and reject traversal segments.

#[derive(serde::Serialize)]
struct DirEntryInfo {
    name: String,
    #[serde(rename = "isDir")]
    is_dir: bool,
}

/// List a directory's entries (name + kind), sorted by name.
#[tauri::command]
fn list_dir(path: String) -> Result<Vec<DirEntryInfo>, String> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(&path).map_err(|e| e.to_string())?.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        out.push(DirEntryInfo { name, is_dir });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

/// True when `path` exists and is a regular file.
#[tauri::command]
fn path_is_file(path: String) -> Result<bool, String> {
    Ok(std::path::Path::new(&path).is_file())
}

/// Kind of a path: "file" | "dir" | "missing".
#[tauri::command]
fn path_kind(path: String) -> Result<String, String> {
    let p = std::path::Path::new(&path);
    Ok(if p.is_file() {
        "file".into()
    } else if p.is_dir() {
        "dir".into()
    } else {
        "missing".into()
    })
}

/// Probe a save location: accessibility + an app-icon candidate found
/// near it (AppIcon.icon package, .icns, Xcode/Flutter asset catalogs,
/// Android mipmaps). Used by the New Project window.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SaveLocationProbe {
    accessible: bool,
    kind: String,
    error: Option<String>,
    icon_base64: Option<String>,
    icon_source: Option<String>,
}

fn find_largest_png_in_dir(dir: &std::path::Path) -> Option<(Vec<u8>, String)> {
    let mut best: Option<(u64, Vec<u8>, String)> = None;
    if let Ok(rd) = std::fs::read_dir(dir) {
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let name_ok = p
                .extension()
                .map(|e| e.to_string_lossy().to_ascii_lowercase() == "png")
                .unwrap_or(false);
            if !name_ok {
                continue;
            }
            if let Ok(md) = p.metadata() {
                let size = md.len();
                if best.as_ref().map(|(s, _, _)| size > *s).unwrap_or(true) {
                    if let Ok(bytes) = std::fs::read(&p) {
                        best = Some((size, bytes, p.to_string_lossy().into_owned()));
                    }
                }
            }
        }
    }
    best.map(|(_, bytes, src)| (bytes, src))
}

fn find_largest_icns_png(icns_path: &std::path::Path) -> Option<Vec<u8>> {
    let bytes = std::fs::read(icns_path).ok()?;
    if bytes.len() < 8 || &bytes[0..4] != b"icns" {
        return None;
    }
    // Modern icon types store PNG payloads; prefer the largest.
    const PNG_TYPES: &[&[u8; 4]] = &[
        b"ic16", b"ic15", b"ic14", b"ic13", b"ic12", b"ic11", b"ic10", b"ic09",
        b"ic08", b"ic07", b"icp6", b"icp5", b"icp4",
    ];
    let mut best: Option<(usize, Vec<u8>)> = None;
    let mut off = 8usize;
    while off + 8 <= bytes.len() {
        let ctype = &bytes[off..off + 4];
        let clen =
            u32::from_be_bytes([bytes[off + 4], bytes[off + 5], bytes[off + 6], bytes[off + 7]])
                as usize;
        if clen < 8 || off + clen > bytes.len() {
            break;
        }
        let data = &bytes[off + 8..off + clen];
        let is_png_type = PNG_TYPES.iter().any(|t| &t[..] == ctype);
        if is_png_type && data.len() > 8 && data[0..4] == *b"\x89PNG" {
            let rank = PNG_TYPES.iter().position(|t| &t[..] == ctype).unwrap_or(99);
            if best.as_ref().map(|(r, _)| rank < *r).unwrap_or(true) {
                best = Some((rank, data.to_vec()));
            }
        }
        off += clen;
    }
    best.map(|(_, data)| data)
}

fn find_app_icon_near(path: &std::path::Path) -> Option<(Vec<u8>, String)> {
    // Roots to search: the package/package dir itself and its parent
    // (a .deer package usually sits next to the app project folder).
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    if path.is_dir() {
        roots.push(path.to_path_buf());
    }
    if let Some(parent) = path.parent() {
        roots.push(parent.to_path_buf());
    }

    for root in &roots {
        // 1. AppIcon.icon package (Xcode 26+)
        let appicon = root.join("AppIcon.icon");
        if appicon.is_dir() {
            if let Some((bytes, src)) = find_largest_png_in_dir(&appicon) {
                return Some((bytes, src));
            }
        }
        // 2. .icns next to it
        if let Ok(rd) = std::fs::read_dir(root) {
            for entry in rd.flatten() {
                let p = entry.path();
                if p.is_file()
                    && p.extension()
                        .map(|e| e.to_string_lossy().to_ascii_lowercase() == "icns")
                        .unwrap_or(false)
                {
                    if let Some(png) = find_largest_icns_png(&p) {
                        return Some((png, p.to_string_lossy().into_owned()));
                    }
                }
            }
        }
        // 3/4. Xcode asset catalogs (Flutter ios/macos layouts included)
        for rel in [
            "ios/Runner/Assets.xcassets/AppIcon.appiconset",
            "macos/Runner/Assets.xcassets/AppIcon.appiconset",
            "Assets.xcassets/AppIcon.appiconset",
            "Runner/Assets.xcassets/AppIcon.appiconset",
        ] {
            let dir = root.join(rel);
            if dir.is_dir() {
                if let Some((bytes, src)) = find_largest_png_in_dir(&dir) {
                    return Some((bytes, src));
                }
            }
        }
        // 5. Flutter/Android launcher mipmap
        for rel in [
            "android/app/src/main/res/mipmap-xxxhdpi",
            "android/app/src/main/res/mipmap-xxhdpi",
            "android/app/src/main/res/mipmap-xhdpi",
        ] {
            let dir = root.join(rel);
            if dir.is_dir() {
                if let Some((bytes, src)) = find_largest_png_in_dir(&dir) {
                    return Some((bytes, src));
                }
            }
        }
    }
    None
}

/// File metadata for a capture source (name/size/mtime) — the Mockup
/// cards show the file time next to the capture name.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct FileMeta {
    name: String,
    size: u64,
    modified_ms: Option<u64>,
}

#[tauri::command]
fn file_meta(path: String) -> Result<FileMeta, String> {
    let p = std::path::Path::new(&path);
    let md = std::fs::metadata(p).map_err(|e| e.to_string())?;
    let modified_ms = md
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64);
    Ok(FileMeta {
        name: p
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        size: md.len(),
        modified_ms,
    })
}

#[tauri::command]
fn probe_save_location(path: String) -> Result<SaveLocationProbe, String> {
    let p = std::path::Path::new(&path);
    let (accessible, kind, error) = match std::fs::metadata(p) {
        Ok(md) => {
            let kind = if md.is_dir() { "dir" } else { "file" };
            // A read probe: metadata can succeed while reads are denied.
            let readable = if md.is_dir() {
                std::fs::read_dir(p).is_ok()
            } else {
                std::fs::File::open(p).is_ok()
            };
            (readable, kind.to_string(), None)
        }
        Err(e) => {
            // A NEW project's .deer file does not exist yet — that is the
            // normal save case. Check the PARENT directory instead: it must
            // exist and be writable (probe by creating a temp file in it).
            let parent = p.parent().filter(|d| !d.as_os_str().is_empty());
            let mut writable = false;
            if let Some(dir) = parent {
                if std::fs::metadata(dir).map(|m| m.is_dir()).unwrap_or(false) {
                    let nanos = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_nanos())
                        .unwrap_or(0);
                    let probe = dir.join(format!(
                        ".deerworks-write-probe-{}-{}", std::process::id(), nanos));
                    if std::fs::OpenOptions::new()
                        .write(true).create_new(true).open(&probe).is_ok()
                    {
                        let _ = std::fs::remove_file(&probe);
                        writable = true;
                    }
                }
            }
            if writable {
                (true, "new".to_string(), None)
            } else {
                (false, "missing".to_string(), Some(e.to_string()))
            }
        }
    };
    if !accessible {
        return Ok(SaveLocationProbe {
            accessible,
            kind,
            error,
            icon_base64: None,
            icon_source: None,
        });
    }
    let icon = find_app_icon_near(p);
    use base64::Engine as _;
    let engine = base64::engine::general_purpose::STANDARD;
    Ok(SaveLocationProbe {
        accessible: true,
        kind,
        error: None,
        icon_base64: icon
            .as_ref()
            .map(|(bytes, _)| engine.encode(bytes)),
        icon_source: icon.map(|(_, src)| src),
    })
}

/// Absolute real path (resolves symlinks).
#[tauri::command]
fn canonicalize_path(path: String) -> Result<String, String> {
    std::fs::canonicalize(&path)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

/// Reject rel paths with traversal segments; returns the joined path.
fn safe_join(root: &std::path::Path, rel: &str) -> Result<std::path::PathBuf, String> {
    let rel_path = std::path::Path::new(rel);
    for comp in rel_path.components() {
        match comp {
            std::path::Component::Normal(_) | std::path::Component::CurDir => {}
            _ => return Err(format!("unsafe path segment in {}", rel)),
        }
    }
    Ok(root.join(rel_path))
}

#[derive(serde::Serialize)]
struct PackageFileEntry {
    #[serde(rename = "relPath")]
    rel_path: String,
    #[serde(rename = "contentsBase64")]
    contents_base64: String,
}

/// Walk a package directory and return every file (rel path + base64).
#[tauri::command]
async fn read_package_tree(root: String) -> Result<Vec<PackageFileEntry>, String> {
    // Reading and base64-encoding a full package is CPU/IO-heavy; keep it
    // off the Tauri main thread too (used when opening a project).
    tauri::async_runtime::spawn_blocking(move || read_package_tree_sync(root))
        .await
        .map_err(|e| format!("task failed: {e}"))?
}

fn read_package_tree_sync(root: String) -> Result<Vec<PackageFileEntry>, String> {
    use base64::Engine as _;
    let root_path = std::path::PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("not a directory: {}", root));
    }
    let engine = base64::engine::general_purpose::STANDARD;
    let mut out = Vec::new();
    fn walk(
        dir: &std::path::Path,
        rel: String,
        engine: &base64::engine::GeneralPurpose,
        out: &mut Vec<PackageFileEntry>,
    ) -> Result<(), String> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            let child_rel = if rel.is_empty() {
                name.clone()
            } else {
                format!("{}/{}", rel, name)
            };
            let p = entry.path();
            if p.is_dir() {
                walk(&p, child_rel, engine, out)?;
            } else if p.is_file() {
                let bytes = std::fs::read(&p).map_err(|e| e.to_string())?;
                out.push(PackageFileEntry {
                    rel_path: child_rel,
                    contents_base64: engine.encode(bytes),
                });
            }
        }
        Ok(())
    }
    walk(&root_path, String::new(), &engine, &mut out)?;
    Ok(out)
}

#[derive(serde::Deserialize)]
struct PackageFileIn {
    #[serde(rename = "relPath")]
    rel_path: String,
    #[serde(rename = "contentsBase64")]
    contents_base64: String,
}

/// Write a set of files into the package at `root`, creating directories as
/// needed. Every file is written atomically (tmp + rename). Existing files
/// are overwritten; nothing else is touched.
#[tauri::command]
async fn write_package_tree(root: String, files: Vec<PackageFileIn>) -> Result<(), String> {
    // Async + spawn_blocking: a synchronous Tauri command runs on the main
    // thread. Decoding the base64 payloads and writing the files there
    // stalled clicks/paint while an autosave was running. Do the file work
    // on a blocking worker instead of the UI thread.
    tauri::async_runtime::spawn_blocking(move || write_package_tree_sync(root, files))
        .await
        .map_err(|e| format!("task failed: {e}"))?
}

fn write_package_tree_sync(root: String, files: Vec<PackageFileIn>) -> Result<(), String> {
    use base64::Engine as _;
    let root_path = std::path::PathBuf::from(&root);
    std::fs::create_dir_all(&root_path).map_err(|e| e.to_string())?;
    let engine = base64::engine::general_purpose::STANDARD;
    for f in &files {
        let target = safe_join(&root_path, &f.rel_path)?;
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let bytes = engine
            .decode(f.contents_base64.as_bytes())
            .map_err(|e| e.to_string())?;
        let tmp = target.with_extension("deerworks.tmp");
        std::fs::write(&tmp, &bytes).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, &target).map_err(|e| {
            let _ = std::fs::remove_file(&tmp);
            e.to_string()
        })?;
    }
    Ok(())
}

/// List every file path in a package without reading or base64-encoding any
/// contents. Saving only needs this to find stale contract files; the old
/// `read_package_tree` path loaded and serialized the whole multi-hundred-MB
/// package (plus another base64 copy) on the main thread just to get paths.
#[tauri::command]
fn list_package_tree(root: String) -> Result<Vec<String>, String> {
    fn walk(dir: &std::path::Path, rel: &str, out: &mut Vec<String>) -> Result<(), String> {
        let mut entries: Vec<_> = std::fs::read_dir(dir)
            .map_err(|e| e.to_string())?
            .flatten()
            .collect();
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            let child_rel = if rel.is_empty() { name } else { format!("{}/{}", rel, name) };
            let path = entry.path();
            if path.is_dir() {
                walk(&path, &child_rel, out)?;
            } else if path.is_file() {
                out.push(child_rel);
            }
        }
        Ok(())
    }

    let root_path = std::path::PathBuf::from(&root);
    if !root_path.is_dir() {
        return Err(format!("not a directory: {}", root));
    }
    let mut out = Vec::new();
    walk(&root_path, "", &mut out)?;
    Ok(out)
}

/// Remove a file or directory inside the package root.
#[tauri::command]
fn remove_path(root: String, rel: String) -> Result<(), String> {
    let root_path = std::path::PathBuf::from(&root);
    let target = safe_join(&root_path, &rel)?;
    if !target.exists() {
        return Ok(());
    }
    if target.is_dir() {
        std::fs::remove_dir_all(&target).map_err(|e| e.to_string())
    } else {
        std::fs::remove_file(&target).map_err(|e| e.to_string())
    }
}

/// Rename/move a path (used to retire a legacy single-file project when
/// converting to a directory package).
#[tauri::command]
fn rename_path(from: String, to: String) -> Result<(), String> {
    std::fs::rename(&from, &to).map_err(|e| e.to_string())
}

fn current_locale(app: &tauri::AppHandle) -> String {
    app.state::<LocaleState>()
        .locale
        .lock()
        .unwrap()
        .clone()
}

/// Create (or focus) a window that blocks the main window while it is open.
///
/// On macOS the window is presented as a native sheet (attached to the main
/// window). Tauri's `set_enabled(false)` is deliberately not used there: it
/// fakes modality with a 50%-alpha sheet that dims the whole app and swallows
/// clicks meant for the dialog.
fn show_modal_window(
    app: &tauri::AppHandle,
    label: &str,
    url: &str,
    title: String,
    width: f64,
    height: f64,
) {
    if let Some(w) = app.get_webview_window(label) {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }

    // Child sheets/dialogs must inherit the main window's current native
    // theme. Otherwise a window opened from light mode gets a dark native
    // frame + background until its web content paints.
    let main_theme = app.get_webview_window("main")
        .and_then(|w| w.theme().ok())
        .unwrap_or(tauri::Theme::Dark);
    let light_sheet = matches!(main_theme, tauri::Theme::Light);
    let sheet_theme = if light_sheet { tauri::Theme::Light } else { tauri::Theme::Dark };
    let sheet_bg = if light_sheet {
        tauri::window::Color(0xf5, 0xf5, 0xf7, 0xff)
    } else {
        tauri::window::Color(0x1e, 0x1e, 0x20, 0xff)
    };

    #[cfg(target_os = "macos")]
    {
        let built = tauri::WebviewWindowBuilder::new(
            app,
            label,
            tauri::WebviewUrl::App(url.into()),
        )
        .title(title)
        .inner_size(width, height)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .theme(Some(sheet_theme))
        .background_color(sheet_bg)
        // Hidden until AppKit presents it as a sheet, so it never flashes
        // as a normal centered window first
        .visible(false)
        .build();

        if let Ok(win) = built {
            present_as_sheet(app, &win);
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        // No native sheets: disable the parent window so it cannot be used
        // while the dialog is open.
        let main = app.get_webview_window("main");
        if let Some(m) = &main {
            let _ = m.set_enabled(false);
        }

        let builder = tauri::WebviewWindowBuilder::new(
            app,
            label,
            tauri::WebviewUrl::App(url.into()),
        )
        .title(title)
        .inner_size(width, height)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .theme(Some(sheet_theme))
        .background_color(sheet_bg)
        .always_on_top(true)
        .center();

        let built = match &main {
            Some(m) => builder.parent(m).and_then(|b| b.build()),
            None => builder.build(),
        };

        if built.is_err() {
            // Never leave the main window disabled if creation failed
            if let Some(m) = &main {
                let _ = m.set_enabled(true);
            }
        }
        if let Ok(win) = built {
            let app_handle = app.clone();
            win.on_window_event(move |event| {
                if matches!(event, tauri::WindowEvent::Destroyed) {
                    if let Some(main) = app_handle.get_webview_window("main") {
                        let _ = main.set_enabled(true);
                        let _ = main.set_focus();
                    }
                }
            });
        }
    }
}

#[cfg(target_os = "macos")]
fn present_as_sheet(app: &tauri::AppHandle, window: &tauri::WebviewWindow) {
    use objc2_app_kit::NSWindow;

    let label = window.label().to_string();
    let app_handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let (Some(main), Some(modal)) = (
            app_handle.get_webview_window("main"),
            app_handle.get_webview_window(&label),
        ) else {
            return;
        };
        let (Ok(main_ns), Ok(modal_ns)) = (main.ns_window(), modal.ns_window()) else {
            return;
        };
        unsafe {
            let main_window = &*(main_ns.cast::<NSWindow>());
            let sheet = &*(modal_ns.cast::<NSWindow>());
            main_window.beginSheet_completionHandler(sheet, None);
        }
    });
}

fn show_new_project_window(app: &tauri::AppHandle) {
    let locale = current_locale(app);
    show_modal_window(
        app,
        "new-project",
        "new-project.html",
        window_title(&locale, "new-project"),
        560.0,
        540.0,
    );
}

#[tauri::command]
fn open_new_project_window(app: tauri::AppHandle) {
    show_new_project_window(&app);
}

fn show_languages_window(app: &tauri::AppHandle) {
    let locale = current_locale(app);
    show_modal_window(
        app,
        "languages",
        "languages.html",
        window_title(&locale, "languages"),
        580.0,
        780.0,
    );
}

#[tauri::command]
fn open_languages_window(app: tauri::AppHandle) {
    show_languages_window(&app);
}

fn show_export_window(app: &tauri::AppHandle) {
    let locale = current_locale(app);
    show_modal_window(
        app,
        "export",
        "export.html",
        window_title(&locale, "export"),
        480.0,
        420.0,
    );
}

#[tauri::command]
fn open_export_window(app: tauri::AppHandle) {
    show_export_window(&app);
}

/// Returns the App Store storefront country code (ISO 3166-1 alpha-3),
/// e.g. "CHN", "USA", "DEU". None when unavailable (fail-closed for AI).
#[tauri::command]
fn get_storefront_country(app: tauri::AppHandle) -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        // SKPaymentQueue must be touched on the main thread
        let (tx, rx) = std::sync::mpsc::channel();
        if app
            .run_on_main_thread(move || {
                let _ = tx.send(read_storefront_country_code());
            })
            .is_err()
        {
            return None;
        }
        return rx
            .recv_timeout(std::time::Duration::from_secs(3))
            .ok()
            .flatten();
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        None
    }
}

// Read the macOS system accent color (System Settings -> Appearance).
// AppleAccentColor: 0 red, 1 orange, 2 yellow, 3 green, 4 blue,
// 5 purple, 6 pink, -1 graphite; unset = blue.
#[tauri::command]
fn get_system_accent_color() -> Result<std::collections::HashMap<&'static str, String>, String> {
    let read_default = |key: &str| -> Option<String> {
        std::process::Command::new("defaults")
            .args(["read", "-g", key])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
    };

    let accent_key = read_default("AppleAccentColor").unwrap_or_else(|| "unset".into());
    let _dark = read_default("AppleInterfaceStyle").as_deref() == Some("Dark");

    let (light, dark_color) = match accent_key.as_str() {
        "-1" => ("#7C7C80", "#98989D"),
        "0" => ("#FF3B30", "#FF453A"),
        "1" => ("#FF9500", "#FF9F0A"),
        "2" => ("#FFCC00", "#FFD60A"),
        "3" => ("#34C759", "#30D158"),
        "5" => ("#AF52DE", "#BF5AF2"),
        "6" => ("#FF2D55", "#FF375F"),
        _ => ("#007AFF", "#0A84FF"), // unset and "4" are both blue
    };

    let mut map = std::collections::HashMap::new();
    map.insert("light", light.to_string());
    map.insert("dark", dark_color.to_string());
    Ok(map)
}

/// The macOS app-menu title (bold text next to ) follows the app UI
/// language rather than the system language: the bundle info dictionary is
/// mutated (CFBundleName / CFBundleDisplayName) and the first menu item is
/// retitled directly on NSApp.mainMenu.
#[cfg(target_os = "macos")]
fn apply_app_menu_name(locale: &str) {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};
    let name = l10n(locale, "DeerWorks", "第二工场");
    autoreleasepool(|_| unsafe {
        let to_ns_string = |s: &str| -> *mut AnyObject {
            let cls = AnyClass::get(c"NSString").unwrap();
            let c = std::ffi::CString::new(s).unwrap();
            msg_send![cls, stringWithUTF8String: c.as_ptr()]
        };
        let bundle_cls = AnyClass::get(c"NSBundle").unwrap();
        let bundle: *mut AnyObject = msg_send![bundle_cls, mainBundle];
        if bundle.is_null() {
            return;
        }
        let info: *mut AnyObject = msg_send![bundle, infoDictionary];
        if !info.is_null() {
            let key_name = to_ns_string("CFBundleName");
            let key_display = to_ns_string("CFBundleDisplayName");
            let value = to_ns_string(name);
            let _: () = msg_send![info, setObject: value, forKey: key_name];
            let _: () = msg_send![info, setObject: value, forKey: key_display];
        }
        // Retitle the first menu item (the app menu) of any installed menu
        let app_cls = AnyClass::get(c"NSApplication").unwrap();
        let ns_app: *mut AnyObject = msg_send![app_cls, sharedApplication];
        if ns_app.is_null() {
            return;
        }
        let main_menu: *mut AnyObject = msg_send![ns_app, mainMenu];
        if main_menu.is_null() {
            return;
        }
        let items: *mut AnyObject = msg_send![main_menu, itemArray];
        if items.is_null() {
            return;
        }
        let first: *mut AnyObject = msg_send![items, objectAtIndex: 0usize];
        if first.is_null() {
            return;
        }
        let title = to_ns_string(name);
        let _: () = msg_send![first, setTitle: title];
    });
    // CFBundleName only changes the app menu. The Dock hover tooltip and
    // the app switcher read the LaunchServices registration, which keeps
    // the launch-time name until updated through the same SPI macOS
    // itself uses for this purpose.
    set_launch_services_display_name(name);
}

/// Rename this process's LaunchServices display name (Dock tooltip / App
/// switcher). Private but widely used SPI (Chromium/Firefox/WebKit use the
/// same `_LSSetApplicationInformationItem` + `_LSDisplayNameKey` pair).
#[cfg(target_os = "macos")]
fn set_launch_services_display_name(name: &str) {
    use objc2::msg_send;
    use objc2::rc::autoreleasepool;
    use objc2::runtime::{AnyClass, AnyObject};
    use std::ffi::{c_void, CString};

    type GetAsnFn = unsafe extern "C" fn() -> *mut c_void;
    type SetInfoFn = unsafe extern "C" fn(i32, *mut c_void, *mut c_void, *mut c_void, *mut *mut c_void) -> i32;
    type GetProcessFn = unsafe extern "C" fn(*mut u8) -> i16;

    unsafe {
        extern "C" {
            fn dlsym(handle: *mut c_void, symbol: *const std::ffi::c_char) -> *mut c_void;
        }
        let rtld_default = -2isize as *mut c_void;
        let get_asn_sym = dlsym(rtld_default, c"_LSGetCurrentApplicationASN".as_ptr());
        let set_info_sym = dlsym(rtld_default, c"_LSSetApplicationInformationItem".as_ptr());
        if get_asn_sym.is_null() || set_info_sym.is_null() {
            return;
        }
        let get_asn: GetAsnFn = std::mem::transmute(get_asn_sym);
        let set_info: SetInfoFn = std::mem::transmute(set_info_sym);

        // macOS needs the process registered with Process Manager before
        // LaunchServices accepts an information-item update.
        let get_process_sym = dlsym(rtld_default, c"GetCurrentProcess".as_ptr());
        if !get_process_sym.is_null() {
            let get_process: GetProcessFn = std::mem::transmute(get_process_sym);
            let mut psn = [0u8; 8];
            let _ = get_process(psn.as_mut_ptr());
        }
        let asn = get_asn();
        if asn.is_null() {
            return;
        }
        autoreleasepool(|_| {
            let ns_cls = match AnyClass::get(c"NSString") {
                Some(c) => c,
                None => return,
            };
            let name_c = match CString::new(name) { Ok(v) => v, Err(_) => return };
            let key_c = match CString::new("LSDisplayName") { Ok(v) => v, Err(_) => return };
            let ns_name: *mut AnyObject = msg_send![ns_cls, stringWithUTF8String: name_c.as_ptr()];
            let ns_key: *mut AnyObject = msg_send![ns_cls, stringWithUTF8String: key_c.as_ptr()];
            if ns_name.is_null() || ns_key.is_null() {
                return;
            }
            let _: i32 = set_info(-2, asn, ns_key as *mut c_void, ns_name as *mut c_void, std::ptr::null_mut());
            // Also make Activity Monitor / process-facing tooling follow
            // the UI language (not required for the Dock tooltip).
            if let Some(pi_cls) = AnyClass::get(c"NSProcessInfo") {
                let pi: *mut AnyObject = msg_send![pi_cls, processInfo];
                if !pi.is_null() {
                    let _: () = msg_send![pi, setProcessName: ns_name];
                }
            }
        });
    }
}

/// Build the full macOS menu bar with labels for the given UI locale.
/// Called at startup and again whenever set_app_locale switches language.
fn build_app_menu(
    handle: &tauri::AppHandle,
    locale: &str,
) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    #[cfg(target_os = "macos")]
    apply_app_menu_name(locale);
    // App menu (macOS)
    #[cfg(target_os = "macos")]
    let settings_item = MenuItemBuilder::with_id("settings", l10n(locale, "Settings...", "设置…"))
        .accelerator("CmdOrCtrl+,")
        .build(handle)?;

    #[cfg(target_os = "macos")]
    // Custom About item so the menu opens the in-app About sheet instead of
    // the empty native panel
    let about_item = MenuItemBuilder::with_id("about", l10n(locale, "About DeerWorks", "关于第二工场"))
        .build(handle)?;

    #[cfg(target_os = "macos")]
    let app_menu = {
        let services_item =
            tauri::menu::PredefinedMenuItem::services(handle, l10n_opt(locale, "服务"))?;
        let hide_item =
            tauri::menu::PredefinedMenuItem::hide(handle, l10n_opt(locale, "隐藏第二工场"))?;
        let hide_others_item =
            tauri::menu::PredefinedMenuItem::hide_others(handle, l10n_opt(locale, "隐藏其他"))?;
        let show_all_item =
            tauri::menu::PredefinedMenuItem::show_all(handle, l10n_opt(locale, "全部显示"))?;
        let quit_item =
            tauri::menu::PredefinedMenuItem::quit(handle, l10n_opt(locale, "退出第二工场"))?;
        SubmenuBuilder::new(handle, "DeerWorks")
            .item(&about_item)
            .separator()
            .item(&settings_item)
            .separator()
            .item(&services_item)
            .separator()
            .item(&hide_item)
            .item(&hide_others_item)
            .item(&show_all_item)
            .separator()
            .item(&quit_item)
            .build()?
    };

    // File menu
    let new_project = MenuItemBuilder::with_id("new-project", l10n(locale, "New Project", "新建项目"))
        .accelerator("CmdOrCtrl+N")
        .build(handle)?;
    let import_screenshots = MenuItemBuilder::with_id(
        "import-screenshots",
        l10n(locale, "Import Screenshots...", "导入截图…"),
    )
    .accelerator("CmdOrCtrl+O")
    .build(handle)?;
    let open_project = MenuItemBuilder::with_id(
        "open-project",
        l10n(locale, "Open Project...", "打开项目…"),
    )
    .accelerator("CmdOrCtrl+Shift+O")
    .build(handle)?;
    let save_project = MenuItemBuilder::with_id("save-project", l10n(locale, "Save", "存储"))
        .accelerator("CmdOrCtrl+S")
        .build(handle)?;
    let export_current = MenuItemBuilder::with_id(
        "export-current",
        l10n(locale, "Export Current", "导出当前"),
    )
    .accelerator("CmdOrCtrl+E")
    .build(handle)?;
    let export_all = MenuItemBuilder::with_id("export-all", l10n(locale, "Export All", "导出全部"))
        .accelerator("CmdOrCtrl+Shift+E")
        .build(handle)?;

    let file_close_item =
        tauri::menu::PredefinedMenuItem::close_window(handle, l10n_opt(locale, "关闭窗口"))?;
    let file_menu = SubmenuBuilder::new(handle, l10n(locale, "File", "文件"))
        .item(&new_project)
        .item(&open_project)
        .item(&save_project)
        .separator()
        .item(&import_screenshots)
        .separator()
        .item(&export_current)
        .item(&export_all)
        .separator()
        .item(&file_close_item)
        .build()?;

    // Edit menu: predefined items with explicit zh titles (None = system
    // default on English, which follows the OS language)
    let undo_item = tauri::menu::PredefinedMenuItem::undo(handle, l10n_opt(locale, "撤销"))?;
    let redo_item = tauri::menu::PredefinedMenuItem::redo(handle, l10n_opt(locale, "重做"))?;
    let cut_item = tauri::menu::PredefinedMenuItem::cut(handle, l10n_opt(locale, "剪切"))?;
    let copy_item = tauri::menu::PredefinedMenuItem::copy(handle, l10n_opt(locale, "拷贝"))?;
    let paste_item = tauri::menu::PredefinedMenuItem::paste(handle, l10n_opt(locale, "粘贴"))?;
    let select_all_item =
        tauri::menu::PredefinedMenuItem::select_all(handle, l10n_opt(locale, "全选"))?;
    let edit_menu = SubmenuBuilder::new(handle, l10n(locale, "Edit", "编辑"))
        .item(&undo_item)
        .item(&redo_item)
        .separator()
        .item(&cut_item)
        .item(&copy_item)
        .item(&paste_item)
        .separator()
        .item(&select_all_item)
        .build()?;

    // View menu
    let fullscreen_item =
        tauri::menu::PredefinedMenuItem::fullscreen(handle, l10n_opt(locale, "进入全屏幕"))?;
    let zoom_in_item = MenuItemBuilder::with_id("zoom-in", l10n(locale, "Zoom In", "放大"))
        .accelerator("CmdOrCtrl+=")
        .build(handle)?;
    let zoom_out_item = MenuItemBuilder::with_id("zoom-out", l10n(locale, "Zoom Out", "缩小"))
        .accelerator("CmdOrCtrl+-")
        .build(handle)?;
    let zoom_reset_item =
        MenuItemBuilder::with_id("zoom-reset", l10n(locale, "Actual Size", "实际大小"))
            .accelerator("CmdOrCtrl+0")
            .build(handle)?;
    let view_menu = SubmenuBuilder::new(handle, l10n(locale, "View", "显示"))
        .item(&fullscreen_item)
        .separator()
        .item(&zoom_in_item)
        .item(&zoom_out_item)
        .item(&zoom_reset_item)
        .build()?;

    // Window menu
    let minimize_item =
        tauri::menu::PredefinedMenuItem::minimize(handle, l10n_opt(locale, "最小化"))?;
    let zoom_item = tauri::menu::PredefinedMenuItem::maximize(handle, l10n_opt(locale, "缩放"))?;
    let window_close_item =
        tauri::menu::PredefinedMenuItem::close_window(handle, l10n_opt(locale, "关闭窗口"))?;
    let window_menu = SubmenuBuilder::new(handle, l10n(locale, "Window", "窗口"))
        .item(&minimize_item)
        .item(&zoom_item)
        .separator()
        .item(&window_close_item)
        .build()?;

    // Help menu
    let documentation =
        MenuItemBuilder::with_id("documentation", l10n(locale, "Documentation", "文档"))
            .build(handle)?;
    let report_issue =
        MenuItemBuilder::with_id("report-issue", l10n(locale, "Report Issue", "报告问题"))
            .build(handle)?;
    let visit_website = MenuItemBuilder::with_id(
        "visit-website",
        l10n(locale, "Visit yuzuhub.com", "访问 yuzuhub.com"),
    )
    .build(handle)?;

    let help_menu = SubmenuBuilder::new(handle, l10n(locale, "Help", "帮助"))
        .item(&documentation)
        .item(&report_issue)
        .separator()
        .item(&visit_website)
        .build()?;

    // Full menu bar
    let mut builder = MenuBuilder::new(handle);
    #[cfg(target_os = "macos")]
    {
        builder = builder.item(&app_menu);
    }
    builder
        .items(&[
            &file_menu,
            &edit_menu,
            &view_menu,
            &window_menu,
            &help_menu,
        ])
        .build()
}

/// Apply the saved app theme to the native window before it is shown.
/// The webview background is painted before CSS, so setting only the DOM
/// theme is too late and produces a dark flash when the app is in light mode.
#[tauri::command]
fn set_native_theme(app: tauri::AppHandle, theme: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window("main") {
        let light = theme == "light";
        let _ = window.set_theme(Some(if light {
            tauri::Theme::Light
        } else {
            tauri::Theme::Dark
        }));
        let _ = window.set_background_color(Some(if light {
            tauri::window::Color(0xf5, 0xf5, 0xf7, 0xff)
        } else {
            tauri::window::Color(0x1e, 0x1e, 0x20, 0xff)
        }));
    }
    Ok(())
}

pub fn run() {
    let app = tauri::Builder::default()
        .manage(WatchState { watcher: std::sync::Mutex::new(None) })
        .manage(OpenState {
            ready: std::sync::atomic::AtomicBool::new(false),
            pending: std::sync::Mutex::new(None),
        })
        .manage(LocaleState {
            locale: std::sync::Mutex::new(String::new()),
        })
        .invoke_handler(tauri::generate_handler![
            get_system_accent_color,
            get_storefront_country,
            save_project_file,
            read_project_file,
            appstore_connect_get,
            appstore_connect_send,
            appstore_fetch_asset,
            appstore_download_file,
            open_new_project_window,
            open_languages_window,
            open_export_window,
            get_default_watch_dir,
            set_watch_dir,
            set_gallery_watch_dirs,
            read_binary_file,
            list_directory_images,
            list_dir,
            path_is_file,
            path_kind,
            canonicalize_path,
            probe_save_location,
            file_meta,
            read_package_tree,
            list_package_tree,
            write_package_tree,
            remove_path,
            rename_path,
            frontend_ready,
            take_pending_open_file,
            set_app_locale,
            set_native_theme,
            is_dev_build,
            open_devtools_window,
            vision_recognize_text,
            vision_detect_rectangles
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(
                    tauri_plugin_window_state::StateFlags::SIZE
                        | tauri_plugin_window_state::StateFlags::POSITION
                        | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .setup(|app| {
            let handle = app.handle();

            // Purge the WebKit *HTTP cache* on every launch. WKWebView keeps
            // stale responses for the tauri:// scheme, which serves an old
            // index.html after an update (symptom: blank window). We only
            // delete the Caches subdirectory — IndexedDB/localStorage live
            // under ~/Library/WebKit and are never touched.
            #[cfg(target_os = "macos")]
            {
                let bundle_id = app.config().identifier.clone();
                if let Some(home) = std::env::var_os("HOME") {
                    let cache_dir = std::path::PathBuf::from(home)
                        .join("Library")
                        .join("Caches")
                        .join(bundle_id);
                    let _ = std::fs::remove_dir_all(&cache_dir);
                }
            }

            // Start the native chrome in the language persisted by the
            // previous session (the frontend re-syncs it once loaded)
            let initial_locale = read_saved_locale(handle);
            *handle.state::<LocaleState>().locale.lock().unwrap() = initial_locale.clone();

            let menu = build_app_menu(handle, &initial_locale)?;
            app.set_menu(menu)?;
            apply_app_menu_name(&initial_locale);

            // Persist the window geometry immediately when the main window is
            // closed; the window-state plugin otherwise flushes on RunEvent::Exit.
            if let Some(main_window) = app.get_webview_window("main") {
                let save_handle = handle.clone();
                main_window.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                        use tauri_plugin_window_state::AppHandleExt;
                        let _ = save_handle.save_window_state(
                            tauri_plugin_window_state::StateFlags::SIZE
                                | tauri_plugin_window_state::StateFlags::POSITION
                                | tauri_plugin_window_state::StateFlags::MAXIMIZED,
                        );
                    }
                });
            }

            // Handle menu events
            app.on_menu_event(move |app_handle, event| {
                let id = event.id().0.as_str();
                match id {
                    // New Project uses its own window (name / duplicate /
                    // save location)
                    "new-project" => {
                        show_new_project_window(app_handle);
                    }
                    // Settings & About are modal dialogs attached to the
                    // main window, like the New Project window
                    "settings" => {
                        let locale = current_locale(app_handle);
                        show_modal_window(
                            app_handle,
                            "settings",
                            "settings.html",
                            window_title(&locale, "settings"),
                            720.0,
                            640.0,
                        );
                    }
                    "about" => {
                        let locale = current_locale(app_handle);
                        show_modal_window(
                            app_handle,
                            "about",
                            "about.html",
                            window_title(&locale, "about"),
                            420.0,
                            540.0,
                        );
                    }
                    // Export flows live in a dedicated dialog window; both
                    // menu items open it (size is chosen there)
                    "export-current" | "export-all" => {
                        show_export_window(app_handle);
                    }
                    // Help links open directly in system browser
                    "documentation" => {
                        let _ = tauri_plugin_opener::open_url(
                            "https://github.com/YUZU-Hub/appscreen",
                            None::<&str>,
                        );
                    }
                    "report-issue" => {
                        let _ = tauri_plugin_opener::open_url(
                            "https://github.com/YUZU-Hub/appscreen/issues",
                            None::<&str>,
                        );
                    }
                    "visit-website" => {
                        let _ = tauri_plugin_opener::open_url(
                            "https://yuzuhub.com/en",
                            None::<&str>,
                        );
                    }
                    // All other menu actions are forwarded to the frontend
                    _ => {
                        if let Some(window) = app_handle.get_webview_window("main") {
                            let _ = window.emit("menu-action", id);
                        }
                    }
                }
            });

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app_handle, event| {
        // macOS: a .deer file was double-clicked or dropped on the app
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &event {
            use tauri::Manager;
            for url in urls {
                if let Ok(path) = url.to_file_path() {
                    let path_str = path.to_string_lossy().into_owned();
                    if let Some(w) = app_handle.get_webview_window("main") {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                    let open_state = app_handle.state::<OpenState>();
                    if open_state.ready.load(std::sync::atomic::Ordering::SeqCst) {
                        if let Some(w) = app_handle.get_webview_window("main") {
                            let _ = w.emit(
                                "open-project-file",
                                serde_json::json!({ "path": path_str }),
                            );
                        }
                    } else {
                        *open_state.pending.lock().unwrap() = Some(path_str);
                    }
                }
            }
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (&app_handle, &event);
    });
}

#[cfg(test)]
mod save_location_tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn tmp_dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("deerworks_probe_test_{}", name));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    const PNG_1PX: &[u8] = b"\x89PNG\r\n\x1a\n0000000"; // header + junk (probe only reads magic)

    #[test]
    fn icns_png_extraction_prefers_largest_type() {
        let dir = tmp_dir("icns");
        let mut icns: Vec<u8> = b"icns\x00\x00\x00\x00".to_vec();
        let mut chunk = |t: &[u8; 4], data: &[u8]| {
            let mut c = t.to_vec();
            c.extend_from_slice(&(8 + data.len() as u32).to_be_bytes());
            c.extend_from_slice(data);
            icns.extend_from_slice(&c);
        };
        chunk(b"icp5", b"\x89PNG\r\n\x1a\n small");
        chunk(b"ic10", b"\x89PNG\r\n\x1a\n big1024");
        let total = (icns.len() + 8) as u32;
        icns[4..8].copy_from_slice(&total.to_be_bytes());
        let p = dir.join("App.icns");
        fs::write(&p, &icns).unwrap();
        let png = find_largest_icns_png(&p).expect("png extracted");
        assert!(png.windows(8).any(|w| w == b" big1024"), "largest chunk wins");
    }

    #[test]
    fn appicon_package_and_flutter_layouts() {
        // AppIcon.icon package under the parent dir
        let dir = tmp_dir("appicon");
        let pkg = dir.join("My App.deer");
        fs::create_dir_all(&pkg).unwrap();
        let icon_dir = dir.join("AppIcon.icon");
        fs::create_dir_all(&icon_dir).unwrap();
        fs::write(icon_dir.join("icon_256x256.png"), PNG_1PX).unwrap();
        let icon = find_app_icon_near(&pkg);
        assert!(icon.is_some(), "AppIcon.icon found");
    }

    #[test]
    fn flutter_ios_appiconset() {
        let dir = tmp_dir("flutter");
        let pkg = dir.join("app.deer");
        fs::create_dir_all(&pkg).unwrap();
        let set = dir.join("ios/Runner/Assets.xcassets/AppIcon.appiconset");
        fs::create_dir_all(&set).unwrap();
        fs::write(set.join("AppIcon60x60@2x.png"), PNG_1PX).unwrap();
        fs::write(set.join("Icon-App-1024x1024@1x.png"), PNG_1PX).unwrap();
        let icon = find_app_icon_near(&pkg);
        assert!(icon.is_some(), "flutter ios appiconset found");
    }

    #[test]
    fn nothing_found_returns_none() {
        let dir = tmp_dir("empty");
        let pkg = dir.join("x.deer");
        fs::create_dir_all(&pkg).unwrap();
        assert!(find_app_icon_near(&pkg).is_none());
    }

    #[test]
    fn gallery_scan_skips_configured_subdirectories() {
        let dir = tmp_dir("gallery_skip");
        fs::create_dir_all(dir.join("keep/nested")).unwrap();
        fs::create_dir_all(dir.join("build/nested")).unwrap();
        fs::create_dir_all(dir.join("assets/build")).unwrap();
        fs::write(dir.join("keep/a.png"), PNG_1PX).unwrap();
        fs::write(dir.join("keep/nested/b.png"), PNG_1PX).unwrap();
        fs::write(dir.join("build/skip.png"), PNG_1PX).unwrap();
        fs::write(dir.join("build/nested/skip2.png"), PNG_1PX).unwrap();
        fs::write(dir.join("assets/build/keep.png"), PNG_1PX).unwrap();
        let path = dir.to_string_lossy().into_owned();

        let all = list_directory_images(path.clone(), Some(true), None).unwrap();
        assert_eq!(all.len(), 5);

        let skipped = list_directory_images(
            path,
            Some(true),
            Some(vec!["BUILD".to_string(), "/keep/nested/".to_string()]),
        ).unwrap();
        let names: Vec<&str> = skipped.iter().map(|f| f.name.as_str()).collect();
        assert!(names.contains(&"a.png"));
        assert!(names.contains(&"keep.png"));
        assert!(!names.contains(&"skip.png"));
        assert!(!names.contains(&"skip2.png"));
        assert!(!names.contains(&"b.png"));
        assert_eq!(skipped.len(), 2);
    }

    #[test]
    fn probe_reports_inaccessible() {
        let res = probe_save_location("/definitely/not/a/real/path/xyz".into())
            .expect("probe ok");
        assert!(!res.accessible);
        assert!(res.icon_base64.is_none());
    }

    #[test]
    fn probe_accepts_new_file_in_existing_dir() {
        let dir = std::env::temp_dir().join(format!("deerworks-probe-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let new_file = dir.join("new-project.deer");
        let res = probe_save_location(new_file.to_string_lossy().into_owned()).expect("probe ok");
        assert!(res.accessible, "a not-yet-created .deer file in an existing dir must be accessible");
        assert_eq!(res.kind, "new");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
