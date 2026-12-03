import { defineConfig } from 'vite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Writes the list of built files (and a version) into dist/sw.js so the service worker can keep them all for offline use. */
function precacheManifest() {
  let outDir = 'dist';
  return {
    name: 'nhealth-precache-manifest',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const dir = path.resolve(outDir);
      const files = [];
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((f) => {
        const p = path.join(d, f.name);
        if (f.isDirectory()) walk(p); else files.push('/' + path.relative(dir, p).split(path.sep).join('/'));
      });
      walk(dir);
      // Only the small icons the app itself shows; the big ones (install, store, splash) are fetched by the phone when needed.
      const keep = files.filter((f) => /^\/assets\//.test(f) || /^\/icons\/(icon\.svg|icon-(32|96|192)\.png)$/.test(f) || f === '/manifest.webmanifest').sort();
      const version = crypto.createHash('sha256').update(keep.join('|') + fs.readFileSync(path.join(dir, 'index.html'))).digest('hex').slice(0, 12);
      const sw = path.join(dir, 'sw.js');
      const src = fs.readFileSync(sw, 'utf8');
      if (!src.includes('self.__PRECACHE__')) throw new Error('sw.js is missing the self.__PRECACHE__ placeholder');
      fs.writeFileSync(sw, src.replace('self.__PRECACHE__', JSON.stringify({ version, files: keep })));
    },
  };
}

// Newest release in public/whats-new.json: the app compares it with the published notes to offer "Update now".
const RELEASE = (() => { try { return JSON.parse(fs.readFileSync(path.resolve('public/whats-new.json'), 'utf8'))[0]?.version || '0'; } catch { return '0'; } })();

export default defineConfig({
  define: { __RELEASE__: JSON.stringify(RELEASE) },
  build: { outDir: 'dist', sourcemap: false, target: 'es2019', chunkSizeWarningLimit: 900 },
  server: { port: 5173 },
  plugins: [precacheManifest()],
});
