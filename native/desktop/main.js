// N-Health for Windows: a window onto www.nhealth.com.ng, like WhatsApp Desktop.
// The app itself is the website, so every website update reaches desktop users at once (no reinstall),
// and the website's service worker keeps it opening offline after the first start.
const { app, BrowserWindow, shell, session, Menu } = require('electron');

const ORIGIN = 'https://www.nhealth.com.ng';
const START = ORIGIN + '/?source=desktop';
const ALLOWED = new Set(['media', 'geolocation', 'notifications', 'clipboard-sanitized-write', 'fullscreen']);
const ours = (u) => { try { const h = new URL(u).hostname; return h === 'www.nhealth.com.ng' || h === 'nhealth.com.ng'; } catch { return false; } };

app.setAppUserModelId('ng.com.nhealth.desktop'); // Windows notifications show "N-Health"
if (!app.requestSingleInstanceLock()) app.quit();

let win;
function create() {
  win = new BrowserWindow({
    width: 1200, height: 820, minWidth: 380, minHeight: 600,
    title: 'N-Health', backgroundColor: '#1A73E8', autoHideMenuBar: true, show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  win.webContents.setUserAgent(win.webContents.getUserAgent() + ' NHealthDesktop');
  win.once('ready-to-show', () => win.show());
  // Links to other sites (maps, payment pages, tel:, mailto:) open in the normal browser or phone app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (!ours(url)) shell.openExternal(url); return { action: ours(url) ? 'allow' : 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!ours(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.loadURL(START);
}

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  // Microphone/camera (calls), location (care near me, emergencies) and notifications: only for N-Health pages.
  session.defaultSession.setPermissionRequestHandler((wc, perm, cb) => cb(ours(wc.getURL()) && ALLOWED.has(perm)));
  session.defaultSession.setPermissionCheckHandler((wc, perm, origin) => ours(origin || (wc && wc.getURL()) || '') && ALLOWED.has(perm));
  create();
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
