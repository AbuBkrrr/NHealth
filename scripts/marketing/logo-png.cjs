// Renders the N-Health logo for dark backgrounds (icon + "N-" white + "Health" blue) to a transparent PNG.
// Usage: node scripts/marketing/logo-png.cjs <out.png>
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const LOGO = fs.readFileSync(path.join(__dirname, '../../brand/logo.svg'), 'utf8');
(async () => {
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 2400, height: 800 }, deviceScaleFactor: 1 });
  await p.setContent(`<style>body{margin:0;background:transparent}#l{display:inline-flex;white-space:nowrap;align-items:center;gap:56px;padding:10px;font:900 300px/1 Inter,Arial,sans-serif;letter-spacing:-8px;color:#fff}#l svg{width:330px;height:330px;flex:none;}#l b{color:#3D95FF;font-weight:900}</style><div id="l">${LOGO}<span>N-<b>Health</b></span></div>`);
  await p.locator('#l').screenshot({ path: process.argv[2], omitBackground: true });
  await b.close();
})();
