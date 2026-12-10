// Chupapi Worm - behaviour and drawing.
// Rust side (src-tauri/src/main.rs) owns the tray menu, settings, autostart and sound.
const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const { getCurrentWindow, currentMonitor, primaryMonitor } = window.__TAURI__.window;
const { LogicalPosition, LogicalSize } = window.__TAURI__.dpi;

const win = getCurrentWindow();
const canvas = document.getElementById("worm");
const ctx = canvas.getContext("2d", { willReadFrequently: true });   // read back for click-through

const FRAME_COUNT = 201;
const FPS = 20;                                  // singing animation frame rate
const SONG_MS = Math.round(FRAME_COUNT * 1000 / FPS);
const FRAME_W = 438, FRAME_H = 319;              // size of the frame images
const SIZES = { Small: 0.5, Medium: 0.7, Large: 1.0 };
const FREQUENCIES = { Often: [15, 40], Sometimes: [45, 120], Rarely: [180, 420] };  // seconds
const IDLE_FRAME = 0;

let settings = { walking: true, random_sing: true, muted: false, frequency: "Sometimes", size: "Medium" };
let frames = [];
let scale = SIZES.Medium;
let winW = 0, winH = 0;

// state
let state = "walk";              // walk | rest | sing | drag | fall
let direction = Math.random() < 0.5 ? -1 : 1;
let phase = 0;
let x = 0, y = 0, vy = 0;
let stateUntil = 0, nextSongAt = 0, singStart = 0;
let frameIndex = IDLE_FRAME;
let area = { x: 0, y: 0, w: 1280, h: 720 };   // work area of the current monitor (logical px)
let drag = null;                               // { offX, offY, startX, startY, moved }
let movePending = false;

const now = () => performance.now();
const rand = (a, b) => a + Math.random() * (b - a);

// ------------------------------------------------------------------ loading
function loadFrames() {
  const jobs = [];
  for (let i = 0; i < FRAME_COUNT; i++) {
    const img = new Image();
    img.src = `frames/${String(i).padStart(3, "0")}.webp`;
    frames.push(img);
    jobs.push(img.decode().catch(() => {}));
  }
  return Promise.all(jobs);
}

async function refreshArea() {
  try {
    const m = (await currentMonitor()) || (await primaryMonitor());
    if (!m) return;
    const s = m.scaleFactor;
    const wa = m.workArea || { position: m.position, size: m.size };   // screen minus taskbar/dock
    area = { x: wa.position.x / s, y: wa.position.y / s, w: wa.size.width / s, h: wa.size.height / s };
  } catch (e) { console.warn(e); }
}

const groundY = () => area.y + area.h - winH;

// ------------------------------------------------------------------ sizing
async function applySize() {
  scale = SIZES[settings.size] || SIZES.Medium;
  winW = Math.ceil(FRAME_W * scale * 1.08);
  winH = Math.ceil(FRAME_H * scale * 1.08);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(winW * dpr);
  canvas.height = Math.round(winH * dpr);
  await win.setSize(new LogicalSize(winW, winH));
  if (state !== "drag" && state !== "fall") y = groundY();
  moveWindow(true);
}

function moveWindow(force = false) {
  if (movePending && !force) return;            // don't queue up IPC calls
  movePending = true;
  win.setPosition(new LogicalPosition(Math.round(x), Math.round(y)))
    .catch(() => {})
    .finally(() => { movePending = false; });
}

// ------------------------------------------------------------------ behaviour
function scheduleNextSong() {
  const [lo, hi] = FREQUENCIES[settings.frequency] || FREQUENCIES.Sometimes;
  nextSongAt = now() + rand(lo, hi) * 1000;
}

function startWalking() {
  if (settings.walking) {
    state = "walk";
    stateUntil = now() + rand(3000, 12000);
  } else {
    state = "rest";
    stateUntil = Infinity;
  }
}

function sing() {
  if (state === "drag" || state === "fall") return;
  state = "sing";
  singStart = now();
  invoke("play_song");
}

function stopSinging() {
  invoke("stop_song");
  startWalking();
  scheduleNextSong();
}

let last = now();
function tick() {
  const t = now();
  const dt = Math.min(0.1, (t - last) / 1000);
  last = t;

  if (state === "sing") {
    const elapsed = t - singStart;
    if (elapsed >= SONG_MS) stopSinging();
    else frameIndex = Math.min(FRAME_COUNT - 1, Math.floor(elapsed * FPS / 1000));
  } else if (state === "walk") {
    const speed = 55 * scale;                                  // px per second
    phase += dt * 5;
    // inch-worm motion: moves mostly while stretching
    x += direction * speed * dt * (0.4 + 0.6 * Math.max(0, Math.sin(phase)));
    if (x <= area.x) { x = area.x; direction = 1; }
    else if (x + winW >= area.x + area.w) { x = area.x + area.w - winW; direction = -1; }
    if (t > stateUntil) {
      if (Math.random() < 0.35) { state = "rest"; stateUntil = t + rand(1500, 5000); }
      else { if (Math.random() < 0.4) direction *= -1; stateUntil = t + rand(3000, 12000); }
    }
    y = groundY();
    frameIndex = IDLE_FRAME;
  } else if (state === "rest") {
    phase += dt * 1.5;
    if (t > stateUntil) startWalking();
    y = groundY();
    frameIndex = IDLE_FRAME;
  } else if (state === "fall") {
    vy += 2400 * dt;
    y += vy * dt;
    if (y >= groundY()) { y = groundY(); vy = 0; startWalking(); }
    frameIndex = IDLE_FRAME;
  }

  if ((state === "walk" || state === "rest") && settings.random_sing && t >= nextSongAt) sing();
  if (state !== "drag") moveWindow();
  draw();
}

// ------------------------------------------------------------------ drawing
function draw() {
  const dpr = canvas.width / winW;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const img = frames[frameIndex];
  if (!img || !img.complete) return;

  let sx = 1, sy = 1;
  if (state === "walk") { const s = Math.sin(phase); sx = 1 + 0.05 * s; sy = 1 - 0.05 * s; }
  else if (state === "rest") { sy = 1 + 0.015 * Math.sin(phase); }
  const flip = direction < 0 && state !== "sing" ? -1 : 1;

  const w = FRAME_W * scale, h = FRAME_H * scale;
  ctx.setTransform(dpr * sx * flip, 0, 0, dpr * sy, (winW / 2) * dpr, winH * dpr);   // anchor: bottom centre
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, -w / 2, -h, w, h);
}

// ------------------------------------------------------------------ mouse
canvas.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  drag = { offX: e.screenX - x, offY: e.screenY - y, startX: e.screenX, startY: e.screenY, moved: false };
});

canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  if (!drag.moved && Math.abs(e.screenX - drag.startX) + Math.abs(e.screenY - drag.startY) > 6) {
    drag.moved = true;
    if (state === "sing") invoke("stop_song");
    state = "drag";
    canvas.classList.add("dragging");
  }
  if (drag.moved) {
    x = e.screenX - drag.offX;
    y = e.screenY - drag.offY;
    moveWindow();
  }
});

canvas.addEventListener("pointerup", async (e) => {
  if (e.button !== 0 || !drag) return;
  const wasDrag = drag.moved;
  drag = null;
  canvas.classList.remove("dragging");
  if (wasDrag) {
    await refreshArea();            // it may have been dropped on another monitor
    vy = 0;
    state = "fall";
  } else if (state === "sing") {
    stopSinging();
  } else {
    sing();
  }
});

canvas.addEventListener("contextmenu", (e) => {
  e.preventDefault();
  invoke("show_menu");
});

// ------------------------------------------------------------------ click-through
// The window is a transparent rectangle much bigger than the worm. Only the worm's own pixels
// should catch the mouse; everywhere else clicks go to whatever is underneath (Dock, taskbar, apps).
let ignoring = null;           // last value sent to setIgnoreCursorEvents
let hitBusy = false;

function overWorm(px, py) {
  if (px < 0 || py < 0 || px >= winW || py >= winH) return false;
  const dpr = canvas.width / winW;
  const r = Math.round(4 * dpr);                      // a few px of slack around the outline
  const cx = Math.round(px * dpr), cy = Math.round(py * dpr);
  const x0 = Math.max(0, cx - r), y0 = Math.max(0, cy - r);
  const w = Math.min(canvas.width, cx + r + 1) - x0, h = Math.min(canvas.height, cy + r + 1) - y0;
  if (w <= 0 || h <= 0) return false;
  const a = ctx.getImageData(x0, y0, w, h).data;
  for (let i = 3; i < a.length; i += 4) if (a[i] > 24) return true;
  return false;
}

async function updateClickThrough() {
  if (hitBusy) return;
  hitBusy = true;
  try {
    let ignore = false;                                // while dragging, keep the mouse
    if (!drag) {
      const p = await invoke("cursor_in_window");
      ignore = !(p && overWorm(p[0], p[1]));
    }
    if (ignore !== ignoring) {
      ignoring = ignore;
      await win.setIgnoreCursorEvents(ignore);
    }
  } catch (e) { /* try again next time */ }
  finally { hitBusy = false; }
}

// ------------------------------------------------------------------ start
async function start() {
  settings = await invoke("get_settings");
  await loadFrames();
  await refreshArea();
  await applySize();
  x = rand(area.x, Math.max(area.x, area.x + area.w - winW));
  y = groundY();
  moveWindow(true);
  startWalking();
  scheduleNextSong();
  draw();
  await win.show();

  await listen("sing", () => sing());
  await listen("settings", async (ev) => {
    const old = settings;
    settings = ev.payload;
    if (old.size !== settings.size) await applySize();
    if (old.walking !== settings.walking && (state === "walk" || state === "rest")) startWalking();
    if (old.frequency !== settings.frequency || old.random_sing !== settings.random_sing) scheduleNextSong();
  });

  setInterval(tick, 33);              // ~30 updates per second
  setInterval(updateClickThrough, 50);
  setInterval(refreshArea, 3000);     // follow taskbar / resolution changes
}

start().catch((e) => console.error(e));
