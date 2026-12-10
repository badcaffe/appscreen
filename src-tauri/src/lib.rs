use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::{Emitter, Manager};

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

#[tauri::command]
fn frontend_ready(state: tauri::State<'_, OpenState>) {
    state.ready.store(true, std::sync::atomic::Ordering::SeqCst);
}

#[tauri::command]
fn take_pending_open_file(state: tauri::State<'_, OpenState>) -> Option<String> {
    state.pending.lock().unwrap().take()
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

/// Write a .shotsuno project file atomically (temp file + rename).
#[tauri::command]
fn save_project_file(path: String, contents: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);
    let tmp = p.with_extension("shotsuno.tmp");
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
    modified: u64,
}

/// List image files in a directory (for the screenshot library tab),
/// newest first.
#[tauri::command]
fn list_directory_images(path: String) -> Result<Vec<DirImage>, String> {
    let dir = std::fs::read_dir(&path).map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for entry in dir.flatten() {
        let p = entry.path();
        if !p.is_file() {
            continue;
        }
        let ext = p
            .extension()
            .map(|e| e.to_string_lossy().to_lowercase())
            .unwrap_or_default();
        if !matches!(ext.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp" | "heic") {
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
            modified,
        });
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

/// Read a .shotsuno project file.
#[tauri::command]
fn read_project_file(path: String) -> Result<String, String> {
    std::fs::read_to_string(&path).map_err(|e| e.to_string())
}

/// Create (or focus) the New Project window.
fn show_new_project_window(app: &tauri::AppHandle) {
    // Modal behaviour: the window is parented to the main window, kept on
    // top, and the main window is disabled (non-interactive) while open.
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_enabled(false);
    }

    if let Some(w) = app.get_webview_window("new-project") {
        let _ = w.show();
        let _ = w.set_focus();
    } else {
        let mut builder = tauri::WebviewWindowBuilder::new(
            app,
            "new-project",
            tauri::WebviewUrl::App("new-project.html".into()),
        )
        .title("New Project")
        .inner_size(560.0, 540.0)
        .resizable(false)
        .minimizable(false)
        .maximizable(false)
        .always_on_top(true)
        .center();

        let built = if let Some(main) = app.get_webview_window("main") {
            builder.parent(&main).and_then(|b| b.build())
        } else {
            builder.build()
        };
        if built.is_err() {
            // Never leave the main window disabled if creation failed
            if let Some(main) = app.get_webview_window("main") {
                let _ = main.set_enabled(true);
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

#[tauri::command]
fn open_new_project_window(app: tauri::AppHandle) {
    show_new_project_window(&app);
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
    let dark = read_default("AppleInterfaceStyle").as_deref() == Some("Dark");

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

pub fn run() {
    let app = tauri::Builder::default()
        .manage(WatchState { watcher: std::sync::Mutex::new(None) })
        .manage(OpenState {
            ready: std::sync::atomic::AtomicBool::new(false),
            pending: std::sync::Mutex::new(None),
        })
        .invoke_handler(tauri::generate_handler![
            get_system_accent_color,
            get_storefront_country,
            save_project_file,
            read_project_file,
            open_new_project_window,
            get_default_watch_dir,
            set_watch_dir,
            read_binary_file,
            list_directory_images,
            frontend_ready,
            take_pending_open_file
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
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

            // Build macOS app menu with standard items
            #[cfg(target_os = "macos")]
            let settings_item = MenuItemBuilder::with_id("settings", "Settings...")
                .accelerator("CmdOrCtrl+,")
                .build(handle)?;

            #[cfg(target_os = "macos")]
            // Custom About item so the menu opens the in-app about modal
            // (forwarded to the frontend) instead of the empty native panel
            let about_item =
                MenuItemBuilder::with_id("about", "About ShotsUno").build(handle)?;
            let app_menu = {
                SubmenuBuilder::new(handle, "ShotsUno")
                    .item(&about_item)
                    .separator()
                    .item(&settings_item)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?
            };

            // Build File menu
            let new_project = MenuItemBuilder::with_id("new-project", "New Project")
                .accelerator("CmdOrCtrl+N")
                .build(handle)?;
            let import_screenshots =
                MenuItemBuilder::with_id("import-screenshots", "Import Screenshots...")
                    .accelerator("CmdOrCtrl+O")
                    .build(handle)?;
            let open_project =
                MenuItemBuilder::with_id("open-project", "Open Project...")
                    .accelerator("CmdOrCtrl+Shift+O")
                    .build(handle)?;
            let save_project =
                MenuItemBuilder::with_id("save-project", "Save")
                    .accelerator("CmdOrCtrl+S")
                    .build(handle)?;
            let export_current = MenuItemBuilder::with_id("export-current", "Export Current")
                .accelerator("CmdOrCtrl+E")
                .build(handle)?;
            let export_all = MenuItemBuilder::with_id("export-all", "Export All")
                .accelerator("CmdOrCtrl+Shift+E")
                .build(handle)?;

            let file_menu = SubmenuBuilder::new(handle, "File")
                .item(&new_project)
                .item(&open_project)
                .item(&save_project)
                .separator()
                .item(&import_screenshots)
                .separator()
                .item(&export_current)
                .item(&export_all)
                .separator()
                .close_window()
                .build()?;

            // Build Edit menu
            let edit_menu = SubmenuBuilder::new(handle, "Edit")
                .undo()
                .redo()
                .separator()
                .cut()
                .copy()
                .paste()
                .separator()
                .select_all()
                .build()?;

            // Build View menu
            let view_menu = SubmenuBuilder::new(handle, "View")
                .fullscreen()
                .build()?;

            // Build Window menu
            let window_menu = SubmenuBuilder::new(handle, "Window")
                .minimize()
                .maximize()
                .separator()
                .close_window()
                .build()?;

            // Build Help menu
            let documentation = MenuItemBuilder::with_id("documentation", "Documentation")
                .build(handle)?;
            let report_issue =
                MenuItemBuilder::with_id("report-issue", "Report Issue").build(handle)?;
            let visit_website =
                MenuItemBuilder::with_id("visit-website", "Visit yuzuhub.com").build(handle)?;

            let help_menu = SubmenuBuilder::new(handle, "Help")
                .item(&documentation)
                .item(&report_issue)
                .separator()
                .item(&visit_website)
                .build()?;

            // Build the full menu bar
            let mut builder = MenuBuilder::new(handle);
            #[cfg(target_os = "macos")]
            {
                builder = builder.item(&app_menu);
            }
            let menu = builder
                .items(&[
                    &file_menu,
                    &edit_menu,
                    &view_menu,
                    &window_menu,
                    &help_menu,
                ])
                .build()?;

            app.set_menu(menu)?;

            // Handle menu events
            app.on_menu_event(move |app_handle, event| {
                let id = event.id().0.as_str();
                match id {
                    // New Project uses its own window (name / duplicate /
                    // save location)
                    "new-project" => {
                        show_new_project_window(app_handle);
                    }
                    // Settings & About open dedicated independent windows
                    "settings" => {
                        if let Some(w) = app_handle.get_webview_window("settings") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        } else {
                            let _ = tauri::WebviewWindowBuilder::new(
                                app_handle,
                                "settings",
                                tauri::WebviewUrl::App("settings.html".into()),
                            )
                            .title("Settings")
                            .inner_size(720.0, 640.0)
                            .resizable(false)
                            .minimizable(false)
                            .maximizable(false)
                            .center()
                            .build();
                        }
                    }
                    "about" => {
                        if let Some(w) = app_handle.get_webview_window("about") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        } else {
                            let _ = tauri::WebviewWindowBuilder::new(
                                app_handle,
                                "about",
                                tauri::WebviewUrl::App("about.html".into()),
                            )
                            .title("About ShotsUno")
                            .inner_size(420.0, 540.0)
                            .resizable(false)
                            .minimizable(false)
                            .maximizable(false)
                            .center()
                            .build();
                        }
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
        // macOS: a .shotsuno file was double-clicked or dropped on the app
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
