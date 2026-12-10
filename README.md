# 🪱 Chupapi Worm

A tiny desktop pet: a pink worm that crawls along your taskbar and every now and then sings *«чупапи муняня»*.

Runs on **Windows, macOS and Linux**. The download is about 5 MB.

## What it does

- Crawls back and forth along the bottom of the screen (on top of the taskbar or dock), and stops for a rest now and then
- Sings at random times, with its mouth synced to the song
- **Click** the worm to make it sing, or click again to stop it
- **Drag** it anywhere and let go: it falls back down to the taskbar
- **Left-click the tray icon** to make it sing
- **Right-click** the worm or the tray icon to open the menu:
  - Sing now
  - Walk around (on/off)
  - Sing randomly (on/off), and how often: Often, Sometimes or Rarely
  - Mute
  - Size: Small, Medium or Large
  - Start with computer
  - Quit

Settings are remembered between runs. If you launch it a second time, the running worm sings instead of a second worm appearing.

## Download

Go to **Releases** and pick your file:

| System | File | Notes |
|---|---|---|
| Windows | `ChupapiWorm-portable.exe` | No install needed: just run it. Needs WebView2, which Windows 10 and 11 already have. If SmartScreen appears, click *More info → Run anyway*. |
| Windows | `ChupapiWorm_x.y.z_x64-setup.exe` | Installer version, with a Start menu entry and an uninstaller. |
| macOS | `ChupapiWorm_x.y.z_universal.dmg` | Works on Intel and Apple Silicon. The first time, **right-click → Open**, because the app isn't signed. |
| Linux | `.deb` / `.rpm` | For Ubuntu/Debian or Fedora/openSUSE. |
| Linux | `.AppImage` | Portable: `chmod +x` it and run. It's a bigger file because it carries its own libraries. |

> Linux: the window is transparent only when a compositor is running (GNOME, KDE and most modern desktops have one). On GNOME, the tray icon needs the *AppIndicator* extension. Without it, right-click the worm to open the menu.

## Build it yourself

You need [Rust](https://rustup.rs) and [Node.js](https://nodejs.org) 18 or newer. On Linux you also need the system libraries:

```bash
sudo apt install libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev libxdo-dev libssl-dev libasound2-dev
```

Then:

```bash
npm install
npx tauri dev      # run it while developing
npx tauri build    # make the app + installers
```

The results go to `src-tauri/target/release/` (the bare program) and `src-tauri/target/release/bundle/` (installers).

## Automatic builds (GitHub Actions)

Every push to `main` builds all three systems. You can download the results from the **Actions** tab, under *Artifacts*.

To publish a release:

1. Bump the version in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`. The tray menu reads it from there.
2. Tag and push it:
   ```bash
   git tag v0.1.1
   git push origin v0.1.1
   ```

## Project layout

```
src/                 the worm itself (HTML + JS)
  main.js            walking, singing, dragging, drawing
  frames/000-200.webp  animation frames (20 fps; frame 000 is also used for walking)
src-tauri/
  src/main.rs        window, tray menu, settings, autostart, sound
  assets/song.ogg    the song (built into the program)
  icons/             app icons (regenerate with: npx tauri icon my-icon.png)
  tauri.conf.json    app name, version, window options
```

To swap in a different song, keep it the same length as the frames (201 frames ÷ 20 fps ≈ 10 s), or change `FRAME_COUNT` and `FPS` in `src/main.js`.

## Credits

The worm animation and the song come from a TikTok video by [@werton4ix](https://www.tiktok.com/@werton4ix) and are used with permission.
