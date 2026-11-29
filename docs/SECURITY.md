# N-Health security

No system can be guaranteed 100% secure. The goal is defence in depth: every layer assumes the one in front of it
can fail. This page lists what is in place, what the November 2026 review fixed, and what the operator must do.

## What protects patient data

| Layer | Protection |
|---|---|
| Accounts | Passwords hashed with bcrypt (cost 12); common passwords refused; account locks for 15 min after 5 wrong passwords or 2-step codes; one-time codes hashed, 10-minute expiry, 5 tries |
| 2-step verification | Authenticator app or email code for every account; backup codes hashed; super admin can require it for all admins |
| Sessions | Signed tokens (HS256 only); admin sessions last 12 hours, others 7 days; password change, password reset and "sign out everywhere" revoke every session at once; suspended accounts are cut off within seconds (REST and live channel) |
| Access control | Every record is checked against its owner or the provider treating the patient; admin routes need the admin role; super-admin settings need super admin; providers see patients' emergency/home-visit requests only after their licence is verified |
| Private files | ID documents, selfies, proof of address, health documents, lab results and chat attachments are never at a public address: they open only through signed links that expire within 2 hours |
| Web app | Content-Security-Policy (scripts only from N-Health, Google sign-in and consented ad pixels), HSTS, no framing, no MIME sniffing, strict referrer, user text escaped |
| API | Helmet headers; CORS limited to N-Health's own sites; per-IP and per-account rate limits; request size limits; errors never leak internals |
| Payments & identity | Every webhook (Paystack, Flutterwave, PayScrow, Fincra, Monnify, Didit) signature-checked in constant time; forged or replayed calls rejected |
| Database | Prisma only (no SQL built from text); reachable only by the API on a private Docker network without internet access |
| Containers | API runs as an unprivileged user with no Linux capabilities; no-new-privileges on all containers |
| Dependencies | `pnpm audit` clean for everything that runs in production (one remaining lint-only advisory) |
| Privacy (NDPA) | Consent recorded with date and version; access to patient records logged; data export and deletion for users |

## Fixed in the November 2026 review

1. **Private files were reachable by link** (critical): with local storage, ID cards, selfies, health documents and lab
   results were served at public `/uploads/...` addresses. Now only short-lived signed links work; old links stop working.
2. **Chat photos were public** (high): now private like other health files.
3. **Unverified provider accounts could see emergencies** (high): anyone registering as an ambulance or nurse could list
   open emergencies / home visits with patients' names, phones and locations, and received them live. Now only verified,
   active providers do; the nearest-ambulance alert and nurse requests also check verification.
4. **Live channel ignored revoked sessions** (medium): a suspended account or a signed-out token could still connect.
5. **Vulnerable libraries** (critical/high): Express parts (IP spoofing, denial of service), multer, compression,
   follow-redirects (credential leak), ws, morgan, React Router. All upgraded.
6. **Hardening**: CORS no longer trusts any `*.up.railway.app` site or localhost in production; tokens pinned to HS256;
   admin sessions 12 h; common passwords refused; CSP + HSTS on the web app and admin console; container hardening.

## What the operator must do (in this order)

1. **Run `nhealth-update`** to deploy the fixes.
2. **Use SSH keys, not passwords, for the server.** On your computer: `ssh-keygen -t ed25519`, then
   `ssh-copy-id root@YOUR-SERVER`. Test that `ssh root@YOUR-SERVER` logs in without a password.
3. **Harden the server** (firewall, fail2ban, automatic security updates, then keys-only SSH):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/AbuBkrrr/NHealth/main/deploy/docker/harden-host.sh -o harden-host.sh
   sudo bash harden-host.sh
   sudo bash harden-host.sh --keys-only
   ```
4. **Keep every app on the server separate** (the proxy in its own project, each app on its own network to it,
   databases reachable only by their own app, nightly dumps of every app's database):
   ```bash
   curl -fsSL https://raw.githubusercontent.com/AbuBkrrr/NHealth/main/deploy/server/isolate-apps.py -o isolate-apps.py
   python3 isolate-apps.py            # shows the plan, changes nothing
   python3 isolate-apps.py --apply    # undo: bash /opt/edge/rollback.sh
   ```
5. **Turn on 2-step verification** for every admin, then tick "Require two-step verification for every admin account"
   (Admin → Account security). Remove admin accounts nobody uses.
6. **Off-site, encrypted backups.** Backups are nightly but on the same server; a lost server loses them too. Copy
   `/var/backups/nhealth` daily to another place (e.g. Backblaze B2 or S3 with `rclone` and its `crypt` remote), and
   test a restore once a month.
7. **Storage**: configure Cloudinary (private delivery) or keep the server disk encrypted; never copy `/uploads` to a
   public place.
8. **Secrets**: keep `/opt/nhealth/backend.env` readable by root only (`chmod 600`). Never paste keys in chat or email.
   If a key leaks, rotate it at the provider and in `backend.env`, then `docker compose up -d`.
9. **Monitoring**: an uptime check on `https://api.nhealth.com.ng/health` (e.g. UptimeRobot), and read
   `docker logs nhealth-api` after incidents.
10. **Penetration test before scaling**: an independent tester should attack the live system once a year and after
   big changes. Automated scans and this review do not replace that.

## If something goes wrong (incident response)

1. Contain: suspend the affected accounts (Admin → Users), rotate leaked keys, and if needed
   `docker compose stop nhealth-api`.
2. Preserve evidence: copy `docker logs nhealth-api` and the audit log (Admin → Audit Log) before restarting.
3. Notify: under the NDPA, report a personal-data breach to the NDPC within **72 hours** and tell affected users
   without delay if their rights are at risk.
4. Fix, then restore from a backup taken before the incident if data was changed.
