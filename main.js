// YouTube Live Chatbox Fetcher - App by Claude & MinhSoora
const { app, BrowserWindow, ipcMain, shell, dialog, screen } = require('electron');
const path = require('path');
const fs = require('fs');

const BASE_URL = 'https://youtube-live-chatbox-fetcher.vercel.app/';
const DEFAULT_SIZE = { width: 420, height: 640 };
const MIN_SIZE = { width: 240, height: 160 };
const DEFAULT_OPACITY = 45; // % độ đậm của nền đen

// User-Agent Chrome thường (bỏ chữ "Electron" để trang/YouTube không xử lý khác đi)
const CHROME_UA =
  `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

let mainWindow = null;
const popups = new Map(); // id -> { win, username, opacity }
let popupCounter = 0;

// ---------- Settings & custom CSS ----------
function clampOpacity(v) {
  v = Number(v);
  if (!Number.isFinite(v)) return DEFAULT_OPACITY;
  return Math.min(100, Math.max(0, Math.round(v)));
}

function settingsPath() { return path.join(app.getPath('userData'), 'settings.json'); }

function loadSettings() {
  try {
    const s = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'));
    return { opacity: clampOpacity(s.opacity), lowMemory: !!s.lowMemory };
  } catch {
    return { opacity: DEFAULT_OPACITY, lowMemory: false };
  }
}

function saveSettings(partial) {
  const cur = loadSettings();
  const next = {
    opacity: partial.opacity !== undefined ? clampOpacity(partial.opacity) : cur.opacity,
    lowMemory: partial.lowMemory !== undefined ? !!partial.lowMemory : cur.lowMemory
  };
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(next));
  } catch { /* bỏ qua */ }
  return next;
}

// ---------- Tối ưu RAM / CPU (phải đặt trước khi app ready) ----------
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=256'); // giới hạn heap JS mỗi tiến trình
app.commandLine.appendSwitch('disable-site-isolation-trials');         // gộp iframe vào cùng tiến trình: bớt 1 renderer/popup
app.commandLine.appendSwitch(
  'disable-features',
  'IsolateOrigins,site-per-process,Translate,MediaRouter,OptimizationHints,AutofillServerCommunication'
);
if (loadSettings().lowMemory) {
  app.disableHardwareAcceleration(); // tắt GPU process: tiết kiệm RAM nhưng tốn CPU hơn một chút
}

// Bản CSS người dùng chỉnh sửa được nằm ở thư mục dữ liệu app; lần đầu được sao từ chat.css
function customCssPath() { return path.join(app.getPath('userData'), 'custom.css'); }

function ensureCustomCss() {
  const p = customCssPath();
  if (!fs.existsSync(p)) {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'chat.css'), p);
  }
  return p;
}

function readCss() {
  try { return fs.readFileSync(customCssPath(), 'utf8'); } catch { /* thử bản gốc */ }
  try { return fs.readFileSync(path.join(__dirname, 'chat.css'), 'utf8'); } catch { return ''; }
}

// ---------- Username ----------
/** Chuẩn hóa username: bỏ khoảng trắng, URL kênh, thêm "@" nếu thiếu. */
function normalizeUsername(raw) {
  if (typeof raw !== 'string') return '';
  let value = raw.trim();
  if (!value) return '';

  const urlMatch = value.match(/youtube\.com\/(@[^/?#\s]+|channel\/[^/?#\s]+)/i);
  if (urlMatch) {
    value = urlMatch[1].replace(/^channel\//i, '');
  }

  value = value.replace(/\s+/g, '');
  if (!value) return '';

  // Channel ID (UC + 22 ký tự) thì giữ nguyên, không thêm "@"
  if (/^UC[\w-]{22}$/.test(value)) return value;

  value = value.replace(/^@+/, '');
  if (!value) return '';
  return '@' + value;
}

function buildUrl(username) {
  return `${BASE_URL}?id=${encodeURIComponent(username).replace(/^%40/, '@')}`;
}

// ---------- Main window ----------
function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 520,
    height: 780,
    minWidth: 440,
    minHeight: 700,
    title: 'YouTube Live Chatbox Fetcher',
    backgroundColor: '#fff5f8',
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webgl: false
    }
  });

  mainWindow.setMenuBarVisibility(false);
  mainWindow.loadFile('index.html');

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function notifyPopupCount() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('popup-count', popups.size);
  }
}

// ---------- Popup (không viền, nền trong suốt) ----------
function popupFor(webContents) {
  for (const p of popups.values()) {
    if (!p.win.isDestroyed() && p.win.webContents === webContents) return p;
  }
  return null;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function errorPage(username, title, detail, retrySeconds) {
  const retry = retrySeconds > 0
    ? `<p style="margin:10px 0 0;color:#ffc9da">Tự thử lại sau ${Math.round(retrySeconds)} giây...</p>`
    : '';
  return `<!doctype html><meta charset="utf-8"><body style="margin:0;display:flex;align-items:center;justify-content:center;height:100vh;background:transparent;font-family:Segoe UI,sans-serif;color:#ffd1e1;text-shadow:0 0 3px #000;text-align:center;padding:16px;box-sizing:border-box">
  <div><div style="font-size:40px">🌸</div><h3 style="margin:6px 0">${esc(title)}</h3>
  <p style="margin:4px 0">${esc(username)}</p><small>${esc(detail)}</small>${retry}</div></body>`;
}

function createPopup(username, url, options = {}) {
  const id = ++popupCounter;
  const width = Math.max(MIN_SIZE.width, Number(options.width) || DEFAULT_SIZE.width);
  const height = Math.max(MIN_SIZE.height, Number(options.height) || DEFAULT_SIZE.height);
  const opacity = clampOpacity(options.opacity);
  const offset = (popups.size % 8) * 28; // xếp so le để popup không đè lên nhau

  const win = new BrowserWindow({
    width,
    height,
    x: 80 + offset,
    y: 80 + offset,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    title: `Live Chat - ${username}`,
    frame: false,              // bỏ thanh tiêu đề Windows (- □ X)
    transparent: true,         // nền cửa sổ trong suốt
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,          // cửa sổ trong suốt: đổi kích thước bằng tay nắm tự vẽ (popup-preload.js)
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: options.alwaysOnTop !== false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'popup-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInSubFrames: true, // để preload chèn CSS vào cả iframe YouTube chat
      sandbox: true,
      spellcheck: false,                // bớt RAM
      webgl: false                      // chat không cần WebGL
    }
  });

  win.setMenuBarVisibility(false);
  win.webContents.setUserAgent(CHROME_UA);
  // 'screen-saver' giúp popup nổi trên cả game / video toàn màn hình khi có thể
  if (options.alwaysOnTop !== false) win.setAlwaysOnTop(true, 'screen-saver');

  // Link bên ngoài mở bằng trình duyệt mặc định
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) shell.openExternal(target);
    return { action: 'deny' };
  });

  // ----- Tải trang + tự thử lại khi lỗi mạng / timeout -----
  let retries = 0;
  let retryTimer = null;
  let lastInside = null;

  const load = () => {
    if (!win.isDestroyed()) win.loadURL(url).catch(() => {});
  };

  const showError = (title, detail, retry) => {
    if (win.isDestroyed()) return;
    clearTimeout(retryTimer);
    const delay = retry ? Math.min(30000, 3000 * Math.pow(2, retries)) : 0;
    if (retry) retries++;
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(errorPage(username, title, detail, delay / 1000)))
      .catch(() => {});
    if (retry) retryTimer = setTimeout(load, delay);
  };

  const isErrorPage = () => /^data:/i.test(win.webContents.getURL());

  win.webContents.on('did-fail-load', (_e, code, desc, failedUrl, isMainFrame) => {
    if (!isMainFrame || code === -3 || /^data:/i.test(failedUrl)) return; // -3 = bị hủy
    showError(
      'Không tải được chatbox',
      `${desc || 'Lỗi ' + code}. Kiểm tra mạng; nếu nhà mạng chặn vercel.app hãy thử VPN hoặc đổi DNS (1.1.1.1).`,
      true
    );
  });

  win.webContents.on('did-navigate', (_e, navUrl, httpCode) => {
    if (/^data:/i.test(navUrl)) return;
    if (httpCode === 404) showError('Không tìm thấy kênh', 'HTTP 404 - hãy kiểm tra lại username.', false);
    else if (httpCode >= 500) showError('Máy chủ fetcher đang lỗi', `HTTP ${httpCode}`, true);
    else if (httpCode >= 200 && httpCode < 400) retries = 0;
  });

  // Lớp dự phòng cho frame chính (preload đã chèn CSS cho mọi frame)
  win.webContents.on('did-finish-load', () => {
    lastInside = null; // gửi lại trạng thái hover cho trang mới
    if (!isErrorPage()) win.webContents.insertCSS(readCss()).catch(() => {});
  });

  // Báo cho renderer biết chuột có đang nằm trong cửa sổ không (để hiện/ẩn thanh công cụ)
  const hoverTimer = setInterval(() => {
    if (win.isDestroyed()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height;
    if (inside !== lastInside) {
      lastInside = inside;
      win.webContents.send('ylcf-hover', inside);
    }
  }, 300);

  load();
  popups.set(id, { win, username, opacity });
  notifyPopupCount();

  win.on('closed', () => {
    clearInterval(hoverTimer);
    clearTimeout(retryTimer);
    popups.delete(id);
    notifyPopupCount();
  });

  return id;
}

// ---------- IPC: launcher ----------
// Không kiểm tra URL bằng mạng của Node nữa: popup tự tải bằng Chromium (dùng proxy/DNS của hệ thống)
// và tự thử lại khi lỗi.
ipcMain.handle('fetch-chatbox', (_event, payload) => {
  const { username: raw, width, height, alwaysOnTop, opacity } = payload || {};
  const username = normalizeUsername(raw);
  if (!username) {
    return { ok: false, error: 'Vui lòng nhập username hoặc Channel ID (ví dụ: @MinhSoora).' };
  }

  const url = buildUrl(username);
  const id = createPopup(username, url, { width, height, alwaysOnTop, opacity });
  return { ok: true, id, username, url };
});

ipcMain.handle('close-all-popups', () => {
  for (const { win } of [...popups.values()]) {
    if (!win.isDestroyed()) win.close();
  }
  return true;
});

ipcMain.handle('get-popup-count', () => popups.size);
ipcMain.handle('get-settings', () => loadSettings());
ipcMain.handle('save-settings', (_e, s) => { saveSettings(s || {}); return true; });

ipcMain.handle('open-custom-css', async () => {
  try {
    const err = await shell.openPath(ensureCustomCss());
    return err ? { ok: false, error: err } : { ok: true };
  } catch (e) {
    return { ok: false, error: String(e.message || e) };
  }
});

ipcMain.handle('open-external', (_e, url) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    shell.openExternal(url);
    return true;
  }
  return false;
});

ipcMain.handle('show-about', () => {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'About',
    message: 'YouTube Live Chatbox Fetcher',
    detail: `Phiên bản ${app.getVersion()}\n\nApp by Claude & MinhSoora`,
    buttons: ['OK']
  });
  return true;
});

ipcMain.handle('get-app-info', () => ({ version: app.getVersion(), baseUrl: BASE_URL }));

// ---------- IPC: popup (chỉ nhận từ cửa sổ popup của app) ----------
ipcMain.on('ylcf-get-css', (e) => { e.returnValue = popupFor(e.sender) ? readCss() : ''; });

ipcMain.on('ylcf-get-init', (e) => {
  const p = popupFor(e.sender);
  e.returnValue = p ? { title: p.username, opacity: p.opacity } : null;
});

ipcMain.on('ylcf-get-bounds', (e) => {
  const p = popupFor(e.sender);
  e.returnValue = p ? p.win.getBounds() : null;
});

ipcMain.on('ylcf-set-bounds', (e, b) => {
  const p = popupFor(e.sender);
  if (!p || !b) return;
  const vals = [b.x, b.y, b.width, b.height].map(Number);
  if (!vals.every(Number.isFinite)) return;
  p.win.setBounds({
    x: Math.round(vals[0]),
    y: Math.round(vals[1]),
    width: Math.max(MIN_SIZE.width, Math.round(vals[2])),
    height: Math.max(MIN_SIZE.height, Math.round(vals[3]))
  });
});

ipcMain.on('ylcf-close', (e) => {
  const p = popupFor(e.sender);
  if (p) p.win.close();
});

ipcMain.on('ylcf-opacity', (e, v) => {
  const p = popupFor(e.sender);
  if (!p) return;
  p.opacity = clampOpacity(v);
  saveSettings({ opacity: p.opacity });
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('settings-changed', { opacity: p.opacity });
  }
});

// ---------- App lifecycle ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // DNS-over-HTTPS: tránh lỗi timeout / không phân giải được tên miền khi DNS nhà mạng chặn vercel.app.
    // Chế độ 'automatic': thử DoH trước, lỗi thì quay về DNS hệ thống.
    try {
      app.configureHostResolver({
        enableBuiltInResolver: true,
        secureDnsMode: 'automatic',
        secureDnsServers: ['https://cloudflare-dns.com/dns-query', 'https://dns.google/dns-query']
      });
    } catch { /* bỏ qua nếu không hỗ trợ */ }

    createMainWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
