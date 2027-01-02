#!/usr/bin/env bash
# Builds the cPanel upload packages into ./out (run from the repository root after `pnpm install`):
#   nhealth-api.zip    -> the Node.js app folder (e.g. /home/<user>/nhealth-api)
#   nhealth-web.zip    -> public_html (www.nhealth.com.ng)
#   nhealth-admin.zip  -> the admin subdomain's folder (admin.nhealth.com.ng)
set -euo pipefail
API_ORIGIN="${API_ORIGIN:-https://api.nhealth.com.ng}"
ROOT="$(pwd)"; OUT="$ROOT/out"; STAGE="$OUT/stage"
rm -rf "$OUT"; mkdir -p "$STAGE/api" "$STAGE/web" "$STAGE/admin"

# ---------- API
pnpm --filter @nhealth/backend build
A="$STAGE/api"
cp -r apps/backend/dist "$A/dist"
cp -r apps/backend/prisma "$A/prisma"; rm -f "$A/prisma/seed.ts"
mkdir -p "$A/scripts" "$A/data" "$A/landing/public" "$A/vendor/@nhealth"
cp apps/backend/scripts/migrate.cjs apps/backend/scripts/import-facilities.cjs "$A/scripts/"
cp apps/backend/data/*.gz "$A/data/" 2>/dev/null || true
cp apps/landing/public/whats-new.json "$A/landing/public/whats-new.json"
# Our shared packages ship ready to use in vendor/@nhealth (app.js adds vendor/ to Node's search path).
# They are not npm dependencies: cPanel runs npm from its own folder, where "file:" paths break.
for p in shared-types shared-utils; do
  mkdir -p "$A/vendor/@nhealth/$p"; cp packages/$p/package.json "$A/vendor/@nhealth/$p/"; cp -r packages/$p/dist "$A/vendor/@nhealth/$p/dist"
done
cp deploy/cpanel/app.js "$A/app.js"
cp deploy/vps/backend.env.example "$A/.env.example"
# package.json for npm (cPanel "Run NPM Install"): the backend's runtime dependencies, shared packages from this folder
node -e '
  const b = require("./apps/backend/package.json");
  const deps = { ...b.dependencies };
  for (const k of Object.keys(deps)) if (deps[k].startsWith("workspace:")) delete deps[k];
  const pkg = { name: "nhealth-api", version: b.version, private: true, main: "app.js",
    engines: { node: ">=20" },
    scripts: { start: "node app.js", postinstall: "node -e \"const p=require(\x27path\x27),f=require(\x27fs\x27);const d=p.dirname(f.realpathSync(\x27package.json\x27));require(\x27child_process\x27).execFileSync(process.execPath,[require.resolve(\x27prisma/build/index.js\x27),\x27generate\x27,\x27--schema\x27,p.join(d,\x27prisma\x27,\x27schema.prisma\x27)],{stdio:\x27inherit\x27})\"", migrate: "node scripts/migrate.cjs" },
    dependencies: deps };
  require("fs").writeFileSync(process.argv[1] + "/package.json", JSON.stringify(pkg, null, 2) + "\n");
' "$A"
git rev-parse --short HEAD > "$A/VERSION" 2>/dev/null || true

# ---------- Web app and admin console
VITE_API_URL="$API_ORIGIN" pnpm --filter @nhealth/landing build
cp -r apps/landing/dist/. "$STAGE/web/"
cp deploy/cpanel/htaccess-web "$STAGE/web/.htaccess"
VITE_API_URL="$API_ORIGIN/api" pnpm --filter @nhealth/admin-web build
cp -r apps/admin-web/dist/. "$STAGE/admin/"
cp deploy/cpanel/htaccess-admin "$STAGE/admin/.htaccess"

cd "$STAGE/api" && zip -qr "$OUT/nhealth-api.zip" . && cd "$STAGE/web" && zip -qr "$OUT/nhealth-web.zip" . && cd "$STAGE/admin" && zip -qr "$OUT/nhealth-admin.zip" .
cp "$ROOT/deploy/cpanel/README.md" "$OUT/README.md"
ls -la "$OUT"
