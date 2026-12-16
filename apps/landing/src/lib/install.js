// "Install N-Health" prompt, shown on every visit until the app is installed on this device.
// - Android phones and Windows computers: download the real N-Health app (.apk / .exe from /downloads,
//   built by .github/workflows/native-apps.yml), as long as /downloads/apps.json says they are published.
// - Android / desktop Chrome, Edge, Samsung Internet, Opera: one-tap Install (the browser's own prompt).
// - iPhone / iPad: Safari, Chrome and others can't install from a button, so we show the two taps (Share -> Add to Home Screen).
// - WhatsApp, Instagram, Facebook, TikTok... in-app browsers can't install at all: we ask to open the page in the real browser.
// - Firefox, older browsers and desktop: short instructions for that browser.
// "Not now" hides it until the next visit (this browser session only).
import { logo } from './ui.js';

const KEY_DONE = 'nh_installed';
const KEY_LATER = 'nh_install_later';
let deferred = window.__nhBip || null; // caught early by /bip.js
let showSteps = false;
let shown = false;
let native = null; // /downloads/apps.json once loaded: { version, android: { file, bytes }, windows: { file, bytes } }
let fetched = null; // 'android' | 'windows' after the person tapped Download: show how to open the file

const ua = navigator.userAgent || '';
const isIOS = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/i.test(ua);
const isWindows = /Windows NT/i.test(ua) && !/Windows Phone/i.test(ua);
// Inside our own Android app (Trusted Web Activity) or Windows app.
const inNativeApp = /NHealthDesktop/.test(ua) || /[?&]source=(twa|desktop)\b/.test(location.search) || document.referrer.startsWith('android-app://ng.com.nhealth');
const inApp = /FBAN|FBAV|FB_IAB|Instagram|WhatsApp|TikTok|musical_ly|Snapchat|Line\/|Twitter|LinkedInApp|GSA\/|; wv\)/i.test(ua);
const browser = /SamsungBrowser/i.test(ua) ? 'samsung' : /EdgA?|Edg\//i.test(ua) ? 'edge' : /OPR\/|Opera/i.test(ua) ? 'opera'
  : /FxiOS|Firefox/i.test(ua) ? 'firefox' : /CriOS|Chrome/i.test(ua) ? 'chrome' : /Safari/i.test(ua) ? 'safari' : 'other';

export const isInstalled = () => {
  if (window.Capacitor?.isNativePlatform?.() || inNativeApp) return true; // inside the N-Health app itself
  try { if (localStorage.getItem(KEY_DONE)) return true; } catch { /* */ }
  return window.matchMedia?.('(display-mode: standalone)').matches || window.matchMedia?.('(display-mode: minimal-ui)').matches || navigator.standalone === true;
};
const later = () => { try { return sessionStorage.getItem(KEY_LATER); } catch { return null; } };
// Never cover an emergency, a call or a payment.
const quietRoute = () => /^#\/(patient\/emergency|ambulance|institution\/er|chat\/|book\/|patient\/wallet|e\/)/.test(location.hash);

const SHARE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="vertical-align:-3px"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/></svg>';

function content() {
  if (inApp) {
    const intent = isAndroid ? `intent://${location.host}${location.pathname}${location.search}${location.hash}#Intent;scheme=https;package=com.android.chrome;end` : '';
    return {
      text: `Open this page in ${isIOS ? 'Safari' : 'Chrome'} to install N-Health on your phone.`,
      steps: isIOS ? 'Tap <b>•••</b> or the compass icon, then <b>Open in Safari</b>.' : 'Tap <b>⋮</b>, then <b>Open in Chrome</b> (or your browser).',
      action: intent ? `<a class="btn btn-primary btn-sm" href="${intent}">Open in Chrome</a>` : '<button class="btn btn-primary btn-sm" data-ins="copy">Copy link</button>',
    };
  }
  const ol = (items) => `<ol style="margin:6px 0 0;padding-left:20px;line-height:1.7">${items.map((i) => `<li>${i}</li>`).join('')}</ol>`;
  const mb = (n) => (n ? ` (${Math.max(1, Math.round(n / 1048576))} MB)` : '');
  if (fetched === 'android') return {
    text: 'Almost done. To install the N-Health app:',
    steps: ol(['Open <b>N-Health.apk</b> from the download message or your <b>Downloads</b>.', 'If your phone asks, allow your browser to install apps (<b>Settings</b> → <b>Allow from this source</b>), then go back.', 'Tap <b>Install</b>, then <b>Open</b>.']),
    action: `<a class="btn btn-primary btn-sm" href="/downloads/${native.android.file}" download>Download again</a>`,
  };
  if (fetched === 'windows') return {
    text: 'Almost done. To install N-Health on this computer:',
    steps: ol(['Open <b>N-Health-Setup.exe</b> from your browser\'s downloads (top right, or <b>Ctrl + J</b>).', 'If Windows says <b>"Windows protected your PC"</b>, click <b>More info</b> → <b>Run anyway</b>.', 'N-Health installs and opens by itself, with an icon on your desktop and Start menu.']),
    action: `<a class="btn btn-primary btn-sm" href="/downloads/${native.windows.file}" download>Download again</a>`,
  };
  if (isAndroid && native?.android) return { text: 'Download the N-Health app for Android: it opens full screen, works offline, and gets calls and alerts.', action: `<a class="btn btn-primary btn-sm" href="/downloads/${native.android.file}" download data-ins="got-android">⬇️ Download app${mb(native.android.bytes)}</a>` };
  if (isWindows && native?.windows) return { text: 'Download N-Health for Windows: it opens in its own window, like WhatsApp Desktop.', action: `<a class="btn btn-primary btn-sm" href="/downloads/${native.windows.file}" download data-ins="got-windows">⬇️ Download for Windows${mb(native.windows.bytes)}</a>` };
  if (deferred) return { text: 'Install N-Health for faster access, offline use and alerts.', action: '<button class="btn btn-primary btn-sm" data-ins="go">⬇️ Install</button>' };
  const BTN = (label, a = 'go') => `<button class="btn btn-primary btn-sm" data-ins="${a}">${label}</button>`;
  // iPhone / iPad: Apple lets only the person add a website to the Home Screen (no install button for any website).
  if (isIOS && !showSteps) return { text: 'Add N-Health to your Home Screen: it opens like an app, works offline and sends alerts.', action: BTN('📲 Add to Home Screen', 'how') };
  if (isIOS) return {
    text: 'Two taps to add N-Health:',
    steps: ol([
      browser === 'safari' || browser === 'other' ? `Tap ${SHARE_ICON} <b>Share</b> in the bar at the bottom of the screen.` : `Tap ${SHARE_ICON} <b>Share</b> (at the top right or bottom of the screen).`,
      'Scroll down and tap <b>Add to Home Screen</b> ➕, then <b>Add</b>.',
    ]) + (browser === 'safari' || browser === 'other' ? '' : '<div class="small" style="margin-top:4px">Not there? Open this page in <b>Safari</b> and try again.</div>'),
  };
  // Android and computers (Windows, Mac, Linux) with Chrome, Edge, Samsung Internet or Opera: one-tap install.
  const mac = /Macintosh/i.test(ua);
  if (browser === 'safari' && mac && !showSteps) return { text: 'Add N-Health to your Dock: it opens like an app on your Mac.', action: BTN('🖥️ Add to Dock', 'how') };
  if (browser === 'firefox' && !isAndroid) return { text: 'Firefox on computers can\'t install apps. Open this page in Chrome or Edge to install N-Health on this computer.', action: '<button class="btn btn-primary btn-sm" data-ins="copy">Copy link</button>' };
  if (!showSteps) return { text: isAndroid ? 'Install N-Health on your phone: it opens like an app and works offline.' : `Install N-Health on this ${mac ? 'Mac' : 'computer'}: it opens in its own window, like an app.`, action: BTN('⬇️ Install') };
  if (isAndroid) return {
    text: 'Your browser needs one more step to install N-Health:',
    steps: browser === 'samsung' ? 'Tap <b>≡</b> menu, then <b>Add page to</b> → <b>Home screen</b>.'
      : browser === 'firefox' ? 'Tap <b>⋮</b>, then <b>Install</b> (or <b>Add to Home screen</b>).'
        : 'Tap <b>⋮</b> menu, then <b>Install app</b> or <b>Add to Home screen</b>.',
  };
  return {
    text: 'One more step to install N-Health:',
    steps: browser === 'safari' ? ol(['In the menu bar at the top, click <b>File</b>.', 'Click <b>Add to Dock</b>, then <b>Add</b>.'])
      : ol([`Click the install icon <b>⊕</b> at the right end of the address bar${browser === 'edge' ? ' (or <b>⋯</b> → <b>Apps</b> → <b>Install N-Health</b>)' : ' (or <b>⋮</b> → <b>Cast, save and share</b> → <b>Install N-Health</b>)'}.`, 'Click <b>Install</b>. N-Health opens in its own window and gets an icon on your desktop and taskbar.']),
  };
}

function hide() { document.getElementById('install-banner')?.remove(); document.body.classList.remove('has-install'); shown = false; }

function show() {
  if (isInstalled() || later() || quietRoute()) return hide();
  const c = content();
  let b = document.getElementById('install-banner');
  if (!b) { b = document.createElement('div'); b.id = 'install-banner'; b.className = 'install-banner'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Install N-Health'); document.body.appendChild(b); }
  b.innerHTML = `<div class="ib-row">${logo(44)}<div class="ib-text"><b>Get the N-Health app</b><div>${c.text}</div>${c.steps ? `<div class="ib-steps">${c.steps}</div>` : ''}</div><button class="ib-x" data-ins="later" aria-label="Not now">×</button></div>
    <div class="ib-actions"><button class="btn btn-outline btn-sm" data-ins="later">Not now</button>${c.action || ''}</div>`;
  // Sit just above the bottom menu (or the screen edge when there is none), and let the page scroll clear of it.
  b.style.bottom = document.querySelector('#nav-host nav') ? '' : 'calc(12px + env(safe-area-inset-bottom))';
  document.body.classList.add('has-install');
  shown = true;
}

export function initInstallPrompt() {
  if (inNativeApp) { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } return; }
  // Are the Android / Windows apps published? (Missing file: the server answers with the web page, so check the JSON.)
  if (isAndroid || isWindows) {
    fetch('/downloads/apps.json', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).then((j) => {
      if (j && (j.android || j.windows)) { native = j; if (shown) show(); }
    }).catch(() => null);
  }
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; showSteps = false; if (shown || !isInstalled()) show(); });
  // Already installed on this phone (opened in the browser instead): don't ask again.
  navigator.getInstalledRelatedApps?.().then((apps) => { if (apps?.length) { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } hide(); } }).catch(() => null);
  window.addEventListener('appinstalled', () => { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } deferred = null; hide(); });
  // Opened from the Home Screen: remember, so the browser tab doesn't keep asking.
  if (window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true) { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } return; }
  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-ins]');
    if (!b) return;
    const a = b.dataset.ins;
    if (a === 'got-android' || a === 'got-windows') { fetched = a.slice(4); setTimeout(show, 300); return; } // the link downloads the file
    if (a === 'how') { showSteps = true; show(); return; }
    if (a === 'later') { try { sessionStorage.setItem(KEY_LATER, '1'); } catch { /* */ } hide(); }
    if (a === 'go' && !deferred) {
      // The browser has not offered one-tap install yet: wait a moment for it, then show the menu steps.
      b.disabled = true; b.textContent = 'Installing…';
      for (let i = 0; i < 15 && !deferred; i++) await new Promise((r) => setTimeout(r, 200));
      if (!deferred) {
        const apps = await navigator.getInstalledRelatedApps?.().catch(() => []);
        if (apps?.length) { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } hide(); return; } // already installed on this phone
        showSteps = true; show(); return;
      }
    }
    if (a === 'go' && deferred) {
      const d = deferred; deferred = null;
      d.prompt();
      const r = await d.userChoice.catch(() => null);
      if (r?.outcome === 'accepted') { try { localStorage.setItem(KEY_DONE, '1'); } catch { /* */ } hide(); } else show();
    }
    if (a === 'copy') { try { await navigator.clipboard.writeText(location.href); b.textContent = 'Copied ✓'; } catch { prompt('Copy this link and open it in your browser', location.href); } }
  });
  window.addEventListener('hashchange', () => setTimeout(() => (quietRoute() ? hide() : show()), 600));
  // A moment after the app opens, so it never covers the first screen while it loads.
  setTimeout(show, 2500);
}
