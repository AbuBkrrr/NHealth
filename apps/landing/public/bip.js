// Runs before the app loads: keeps the browser's "can install" event so the Install button works with one tap
// even when the event fires before the app has started (it is sent only once per page load).
window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); window.__nhBip = e; });
