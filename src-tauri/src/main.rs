// Chupapi Worm: a tiny desktop pet. The worm's behaviour and drawing live in ../src/main.js;
// this file owns the window, tray menu, settings, autostart and sound.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::Cursor;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, Runtime, State, WebviewWindow, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};

static SONG: &[u8] = include_bytes!("../assets/song.ogg");
const FREQUENCIES: [&str; 3] = ["Often", "Sometimes", "Rarely"];
const SIZES: [&str; 3] = ["Small", "Medium", "Large"];

// ---------------------------------------------------------------- settings
#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
struct Settings {
    walking: bool,
    random_sing: bool,
    muted: bool,
    frequency: String,
    size: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            walking: true,
            random_sing: true,
            muted: false,
            frequency: "Sometimes".into(),
            size: "Medium".into(),
        }
    }
}

fn settings_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

fn load_settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    settings_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn save_settings<R: Runtime>(app: &AppHandle<R>, s: &Settings) {
    if let Some(p) = settings_path(app) {
        let _ = std::fs::create_dir_all(p.parent().unwrap());
        let _ = std::fs::write(p, serde_json::to_string_pretty(s).unwrap_or_default());
    }
}

// ---------------------------------------------------------------- sound
enum Sound {
    Play,
    Stop,
}

/// Audio runs on its own thread, which owns the output device for the whole run.
fn start_audio_thread() -> Sender<Sound> {
    let (tx, rx) = channel::<Sound>();
    std::thread::spawn(move || {
        let device = match rodio::DeviceSinkBuilder::open_default_sink() {
            Ok(d) => d,
            Err(e) => {
                eprintln!("no audio output: {e}");
                // keep draining so senders never block or fail loudly
                for _ in rx {}
                return;
            }
        };
        let mut current: Option<rodio::Player> = None;
        for msg in rx {
            if let Some(p) = current.take() {
                p.stop();
            }
            if let Sound::Play = msg {
                match rodio::play(device.mixer(), Cursor::new(SONG)) {
                    Ok(p) => current = Some(p),
                    Err(e) => eprintln!("cannot play song: {e}"),
                }
            }
        }
    });
    tx
}

// ---------------------------------------------------------------- app state
struct Items {
    walking: CheckMenuItem<Wry>,
    random_sing: CheckMenuItem<Wry>,
    muted: CheckMenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
    frequency: Vec<(String, CheckMenuItem<Wry>)>,
    size: Vec<(String, CheckMenuItem<Wry>)>,
}

struct AppState {
    settings: Mutex<Settings>,
    sound: Mutex<Sender<Sound>>,
    menu: Menu<Wry>,
    items: Items,
}

impl AppState {
    /// Make every tick-mark in the menu match the settings.
    fn sync_menu(&self, app: &AppHandle) {
        let s = self.settings.lock().unwrap();
        let i = &self.items;
        let _ = i.walking.set_checked(s.walking);
        let _ = i.random_sing.set_checked(s.random_sing);
        let _ = i.muted.set_checked(s.muted);
        for (name, item) in &i.frequency {
            let _ = item.set_checked(*name == s.frequency);
        }
        for (name, item) in &i.size {
            let _ = item.set_checked(*name == s.size);
        }
        let _ = i.autostart.set_checked(app.autolaunch().is_enabled().unwrap_or(false));
    }
}

// ---------------------------------------------------------------- commands (called from JS)
#[tauri::command]
fn get_settings(state: State<AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn play_song(state: State<AppState>) {
    let muted = state.settings.lock().unwrap().muted;
    if !muted {
        let _ = state.sound.lock().unwrap().send(Sound::Play);
    }
}

#[tauri::command]
fn stop_song(state: State<AppState>) {
    let _ = state.sound.lock().unwrap().send(Sound::Stop);
}

#[tauri::command]
fn show_menu(window: WebviewWindow, state: State<AppState>) {
    let _ = window.popup_menu(&state.menu);
}

// ---------------------------------------------------------------- menu
fn build_menu(app: &AppHandle) -> tauri::Result<(Menu<Wry>, Items)> {
    let check = |id: &str, text: &str| CheckMenuItem::with_id(app, id, text, true, false, None::<&str>);

    let walking = check("walking", "Walk around")?;
    let random_sing = check("random_sing", "Sing randomly")?;
    let muted = check("muted", "Mute")?;
    let autostart = check("autostart", "Start with computer")?;

    let frequency: Vec<_> = FREQUENCIES
        .iter()
        .map(|n| Ok((n.to_string(), check(&format!("freq:{n}"), n)?)))
        .collect::<tauri::Result<_>>()?;
    let size: Vec<_> = SIZES
        .iter()
        .map(|n| Ok((n.to_string(), check(&format!("size:{n}"), n)?)))
        .collect::<tauri::Result<_>>()?;

    let freq_menu = Submenu::with_items(
        app,
        "How often to sing",
        true,
        &frequency.iter().map(|(_, i)| i as &dyn tauri::menu::IsMenuItem<Wry>).collect::<Vec<_>>(),
    )?;
    let size_menu = Submenu::with_items(
        app,
        "Size",
        true,
        &size.iter().map(|(_, i)| i as &dyn tauri::menu::IsMenuItem<Wry>).collect::<Vec<_>>(),
    )?;

    let menu = Menu::with_items(
        app,
        &[
            // version label (greyed out, not clickable)
            &MenuItem::with_id(app, "version", format!("Chupapi Worm v{}", app.package_info().version), false, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "sing", "Sing now", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &walking,
            &random_sing,
            &muted,
            &freq_menu,
            &size_menu,
            &PredefinedMenuItem::separator(app)?,
            &autostart,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?,
        ],
    )?;
    Ok((menu, Items { walking, random_sing, muted, autostart, frequency, size }))
}

fn on_menu(app: &AppHandle, id: &str) {
    let state = app.state::<AppState>();
    match id {
        "sing" => {
            let _ = app.emit("sing", ());
            return;
        }
        "quit" => {
            app.exit(0);
            return;
        }
        "autostart" => {
            let al = app.autolaunch();
            let res = if al.is_enabled().unwrap_or(false) { al.disable() } else { al.enable() };
            if let Err(e) = res {
                eprintln!("autostart: {e}");
            }
        }
        "version" => return,
        _ => {
            let mut s = state.settings.lock().unwrap();
            match id {
                "walking" => s.walking = !s.walking,
                "random_sing" => s.random_sing = !s.random_sing,
                "muted" => {
                    s.muted = !s.muted;
                    if s.muted {
                        let _ = state.sound.lock().unwrap().send(Sound::Stop);
                    }
                }
                _ => {
                    if let Some(f) = id.strip_prefix("freq:") {
                        s.frequency = f.to_string();
                    } else if let Some(z) = id.strip_prefix("size:") {
                        s.size = z.to_string();
                    }
                }
            }
            save_settings(app, &s);
            let _ = app.emit("settings", s.clone());
        }
    }
    state.sync_menu(app);
}

// ---------------------------------------------------------------- main
fn main() {
    tauri::Builder::default()
        // a second launch just makes the running worm sing
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let _ = app.emit("sing", ());
        }))
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, None))
        .invoke_handler(tauri::generate_handler![get_settings, play_song, stop_song, show_menu])
        .setup(|app| {
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory); // no Dock icon

            let handle = app.handle().clone();
            let (menu, items) = build_menu(&handle)?;
            let state = AppState {
                settings: Mutex::new(load_settings(&handle)),
                sound: Mutex::new(start_audio_thread()),
                menu: menu.clone(),
                items,
            };
            app.manage(state);
            app.state::<AppState>().sync_menu(&handle);

            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip(format!("Chupapi Worm v{}", app.package_info().version))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_tray_icon_event(|tray, e| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = e
                    {
                        let _ = tray.app_handle().emit("sing", ());
                    }
                })
                .build(app)?;

            // handles both the tray menu and the right-click menu on the worm
            app.on_menu_event(|app, e| on_menu(app, e.id().as_ref()));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Chupapi Worm");
}
