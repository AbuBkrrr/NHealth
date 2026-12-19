// Runs before the app loads: keeps the browser's "can install" event so the Install button works with one tap
// even when the event fires before the app has started (it is sent only once per page load).
window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__nhBip = e; });

// Old phones (e.g. Android 8 with an outdated Chrome or WebView) can fail to run the app and sit on the splash forever.
// Plain old JavaScript on purpose, so it still runs there: after 25 s show what to do instead of an endless spinner.
setTimeout(function () {
  var s = document.getElementById('splash');
  if (!s || document.getElementById('nh-stuck')) return;
  var d = document.createElement('div');
  d.id = 'nh-stuck';
  d.setAttribute('style', 'margin:24px 16px 0;padding:16px;background:#fff;color:#1f2937;border-radius:12px;font:15px/1.45 sans-serif;text-align:center');
  d.innerHTML = '<b>N-Health could not start on this phone.</b><br>Check your internet, then update <b>Google Chrome</b> and <b>Android System WebView</b> from the Play Store.' +
    '<div style="margin-top:12px"><a href="#" id="nh-retry" style="display:inline-block;margin:4px;padding:10px 16px;background:#1A73E8;color:#fff;border-radius:8px;text-decoration:none">Retry</a>' +
    '<a href="https://play.google.com/store/apps/details?id=com.android.chrome" style="display:inline-block;margin:4px;padding:10px 16px;border:1px solid #1A73E8;color:#1A73E8;border-radius:8px;text-decoration:none">Update Chrome</a>' +
    '<a href="https://play.google.com/store/apps/details?id=com.google.android.webview" style="display:inline-block;margin:4px;padding:10px 16px;border:1px solid #1A73E8;color:#1A73E8;border-radius:8px;text-decoration:none">Update WebView</a></div>';
  (s.querySelector('.splash-screen') || s).appendChild(d);
  document.getElementById('nh-retry').onclick = function (e) { e.preventDefault(); location.reload(); };
}, 25000);
