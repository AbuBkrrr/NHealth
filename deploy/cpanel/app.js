// N-Health API startup file for cPanel "Setup Node.js App" (Passenger).
// 1. Applies pending database migrations (safe to repeat).
// 2. Starts the API (Passenger connects it to the domain; the port is handled for you).
// 3. Loads the Nigerian facility directory in the background when its data file changed.
// Settings come from the .env file in this folder (copy .env.example to .env and fill it in).
const path = require('path');
const { execFileSync, spawn } = require('child_process');
process.chdir(__dirname);
require('dotenv').config({ path: path.join(__dirname, '.env') });

try {
  execFileSync(process.execPath, [path.join(__dirname, 'scripts/migrate.cjs')], { stdio: 'inherit', env: process.env });
} catch (e) {
  console.error('[startup] Database migration failed - check DATABASE_URL in .env. Starting anyway.');
}

require('./dist/apps/backend/src/server.js');

setTimeout(() => {
  const p = spawn(process.execPath, [path.join(__dirname, 'scripts/import-facilities.cjs')], { stdio: 'inherit', env: process.env, detached: false });
  p.on('error', () => null);
}, 30000);
