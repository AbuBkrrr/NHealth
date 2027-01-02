# N-Health on cPanel + Supabase

This setup runs N-Health on shared hosting (cPanel "Setup Node.js App") with the database on Supabase.
Every push to `main` builds three upload files. Download them from GitHub → **Releases → "cPanel packages (latest)"**:

| File | Goes to | What it is |
|---|---|---|
| `nhealth-api.zip` | `/home/<you>/nhealth-api` | The API (Node.js app) for **api.nhealth.com.ng** |
| `nhealth-web.zip` | `public_html` | The web app for **www.nhealth.com.ng** |
| `nhealth-admin.zip` | the admin subdomain's folder | The admin console for **admin.nhealth.com.ng** |

---

## A. One-time set-up

### 1. Supabase (the database)
1. Go to **supabase.com → New project**. Name it `nhealth`, choose a strong database password and save it, and pick region **West EU (London)** or the closest one.
2. When the project is ready, click **Connect** (top of the page) → **Session pooler**. Copy the URI. It looks like
   `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres`
3. This becomes your `DATABASE_URL`. Add these settings to the end of it:
   `?sslmode=require&connection_limit=5&pool_timeout=20`
   Use the **Session pooler** URI, not the "Direct connection" one: shared hosting usually cannot reach the direct address.
4. **Turn off the Data API:** Project Settings → **Data API** → switch it off (or remove `public` from the exposed schemas).
   N-Health doesn't use it, and it would otherwise publish the tables to anyone with the project's publishable key.
   As a second lock, the app turns on row level security for every table when it starts, so the Data API returns nothing even if it is left on.
   The N-Health server itself is not affected: it connects with the database password and owns the tables.

### 2. Move your existing data from the VPS (do this before you cancel it)
On the VPS:
```bash
cd /opt/nhealth
docker exec nhealth-db pg_dump -U nhealth -d nhealth --no-owner --no-privileges > nhealth.sql
docker run --rm -i postgres:17-alpine psql "PASTE_YOUR_SUPABASE_DATABASE_URL" < nhealth.sql
docker cp nhealth-api:/app/apps/backend/uploads ./uploads && tar czf uploads.tgz uploads
```
- `nhealth.sql` is a full copy of the database, and the `psql` line loads it into Supabase.
- `uploads.tgz` holds the files people uploaded (photos, ID documents, results). Download it; you'll upload it to cPanel in step 4.
- Also copy the keys from `/opt/nhealth/backend.env` (Paystack, email, WhatsApp, Google…). You'll paste them into the new `.env`.
- Keep the VPS running until the cPanel site works.

### 3. Domains in cPanel
1. **Domains → Create a new domain (or Subdomains):** add `api.nhealth.com.ng` and `admin.nhealth.com.ng`. Note each one's document root.
2. Point the DNS of `nhealth.com.ng`, `www`, `api` and `admin` to your Go54 hosting. Either switch the nameservers to Go54's, or change the **A records** to the hosting IP shown in cPanel.
3. **SSL/TLS Certificates (AutoSSL):** run it once the DNS points to Go54, so all four names get HTTPS.

### 4. The API
1. **File Manager:** create the folder `/home/<you>/nhealth-api` (outside `public_html`). Upload `nhealth-api.zip` there and **Extract**.
2. If you moved from the VPS, upload `uploads.tgz` into the same folder and extract it there, so you get `nhealth-api/uploads/…`.
3. Copy `.env.example` to `.env` (in File Manager, turn on "Show hidden files") and fill it in. At least these:
   ```
   NODE_ENV=production
   DATABASE_URL=<Supabase session pooler URI>?sslmode=require&connection_limit=5&pool_timeout=20
   JWT_SECRET=<the same value as on the VPS, or a new 64-character random text>
   APP_URL=https://www.nhealth.com.ng
   CORS_ORIGIN=https://www.nhealth.com.ng,https://nhealth.com.ng,https://admin.nhealth.com.ng
   ```
   Then add the other keys from your old `backend.env`.
   Keep the **same JWT_SECRET** as before, or everyone will have to sign in again.
4. **Setup Node.js App → Create application:**
   - Node.js version: **20** or newer (22 if offered)
   - Application mode: **Production**
   - Application root: `nhealth-api`
   - Application URL: `api.nhealth.com.ng`
   - Application startup file: `app.js`
   Click **Create**, then **Run NPM Install** (takes a few minutes), then **Restart**.
5. Open `https://api.nhealth.com.ng/health`. It should show `{"status":"ok"…}`. The first start takes about a minute: it updates the database tables and loads the facility directory.

### 5. Web app and admin console
1. **File Manager → public_html:** upload `nhealth-web.zip` and **Extract**. It includes the `.htaccess` file.
2. In the admin subdomain's folder, upload `nhealth-admin.zip` and **Extract**.
   (Skip this if your admin console already runs on Vercel.)
3. Open `https://www.nhealth.com.ng` and sign in.

### 6. Keep the API awake (important)
Shared hosting puts idle apps to sleep, which stops reminders and live updates.
In **Cron Jobs**, add a job that runs every 5 minutes (`*/5 * * * *`):
```bash
curl -s https://api.nhealth.com.ng/health > /dev/null
```

---

## B. Updating (after each merge)
1. Download the new zips from GitHub → Releases → "cPanel packages (latest)".
2. **API:** upload `nhealth-api.zip` into `nhealth-api` and Extract, overwriting files. Your `.env` and `uploads/` are not in the zip, so they stay as they are.
   Then in **Setup Node.js App**: **Run NPM Install**, then **Restart**. Database changes are applied automatically on start.
3. **Web:** upload `nhealth-web.zip` into `public_html` and Extract, overwriting files.
4. **Admin:** the same with `nhealth-admin.zip` in the admin folder.

## C. If something doesn't work
- **API shows an error page:** in Setup Node.js App, open the app and check the log file named there (often `stderr.log` in `nhealth-api`).
  - "Can't reach database server": check `DATABASE_URL` (Session pooler URI, password, `sslmode=require`).
- **"Run NPM Install" says "Could not find Prisma Schema":** the zip is from before 3 Jan 2027. Download the latest `nhealth-api.zip`, or in Terminal run `source ~/nodevenv/nhealth-api/22/bin/activate && cd ~/nhealth-api && npm install --omit=dev --ignore-scripts && npx prisma generate --schema="$HOME/nhealth-api/prisma/schema.prisma"`.
- **Log says "Cannot find module '@nhealth/shared-utils'":** the zip is from before 3 Jan 2027. Download the latest `nhealth-api.zip` and extract it over the old files (your `.env` and `uploads/` stay), then Restart.
- **Never click Destroy on the Node.js app:** recreating it can empty the application folder. Use Restart.
- **"Run NPM Install" fails or runs out of memory:** try again. If it keeps failing, ask Go54 support to raise the memory (LVE) limit for npm install.
- **Live chat, calls or emergency tracking keep disconnecting:** ask Go54 support to enable **WebSockets** for the Node.js app and to keep it to **one process**.
- **Pages like /find or /health-tips:** these open on api.nhealth.com.ng. That is expected on shared hosting.
