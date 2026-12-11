# NDPA gap assessment: N-Health platform

Prepared against the DPO's *NDPA Compliance Approach for the Health and Retail Platforms*. Section numbers follow that memo. This is a technical review of what the app does today. It is not legal advice, and the DPO confirms the legal points.

**Status key:**
- ✅ in place
- 🔧 fixed in this change
- ⚠️ gap, with an owner

## 1. Practical steps (first 30 days)

| Memo item | Status | What the app does / what is left |
|---|---|---|
| 1.1 Data map (s.24) | ✅ + 🔧 | `docs/NDPC_AND_TAX.md` holds the record of processing. This change adds merchant onboarding data (pharmacy/lab licences, CAC documents, payout details) and imported marketing contacts. ⚠️ DPO: confirm the lawful basis for each row (s.25, s.30) and sign it off. |
| 1.1 Privacy notice (s.27) | ✅ + 🔧 | In-app privacy policy (sign-up → Privacy). It now names Brevo, SMSala, WhatsApp marketing and the ad pixels, and says what pharmacies, labs, nurses and ambulances receive. ⚠️ Ops: set `COMPANY_LEGAL_NAME`, `COMPANY_RC_NUMBER`, `COMPANY_ADDRESS`, `DPO_EMAIL` on the server so the controller and DPO details show. |
| 1.2 Registration and DPO (s.32, s.44, s.65) | ⚠️ DPO | N-Health processes health data at scale, so it is very likely a controller of major importance. Register with the NDPC and file the DPO appointment. |
| 1.2 Audits and DPIA (s.28) | 🔧 drafted / ⚠️ DPO | DPIA drafted in `docs/policies/DPIA.md` (10 risks, measures, open actions). Audit and pen-test plan in `docs/policies/SECURITY_AUDIT_PLAN.md`; weekly dependency audit runs in GitHub. ⚠️ DPO: review and sign the DPIA, book the DPCO audit and the pen test. |

## 2. Core compliance priorities

| Memo item | Status | What the app does / what is left |
|---|---|---|
| 2.1 Role-based access (s.39) | ✅ | Every API route checks the user's role. Providers reach a patient's records only through a booking or treatment. Admins have no route that opens medical records. Super-admin powers are separate from admin. |
| 2.1 Audit logs (s.39) | ✅ | Every provider opening of a record is logged, and the patient sees it (Settings → Privacy). Admin actions go to the admin audit log. |
| 2.1 Encryption (s.39) | ✅ in transit / ⚠️ at rest | HTTPS everywhere. 2FA secrets are encrypted. KYC and medical files are private (authenticated) storage. 🔧 Backups: `deploy/docker/protect-backups.sh` encrypts them with `age` (key kept off the server), copies them off-site, and tests a restore. ⚠️ Ops: run it once, and turn on the VPS provider's disk encryption. |
| 2.2 Processor contracts (s.29) | 🔧 register / ⚠️ DPO | Register with purpose, data, country and safeguard for each vendor: `docs/policies/VENDOR_REGISTER.md`. Sign or accept a DPA with each processor: Paystack, Flutterwave, PayScrow, Didit, Resend, Brevo, SMSala, Meta (WhatsApp and Pixel), Google, TikTok, Cloudinary and the VPS host. WAHA is self-hosted, so it is not a processor, but the WhatsApp account behind it is Meta's. |
| 2.2 Hosting location and transfers (s.41–43) | 🔧 register / ⚠️ DPO + Ops | See the vendor register. Confirm the country the VPS runs in. Cloudinary, Resend, Brevo, Didit, Meta, Google and TikTok process data outside Nigeria. Record the transfer safeguard for each one (adequacy, standard contract clauses, or consent). |
| 2.3 Data subject rights (s.34–36) | ✅ | Download my data and delete my account (Settings → Privacy). Correct data by editing the profile. Withdraw marketing consent through the unsubscribe link in every email, SMS and WhatsApp campaign, or "Stop promotions". Withdraw health-data sharing in Settings. 🔧 New ticket category "Privacy / my personal data" goes to the DPO by email, is marked urgent, and tells the person: acknowledged within 7 days, resolved within 30 days, with the NDPC complaint route. Admins see the due date. The privacy notice states these times. |
| 2.3 Breach notification (s.40) | 🔧 / ⚠️ names + drill | `docs/policies/INCIDENT_RESPONSE.md`: team roles, timeline (4 h / 24 h / 72 h), breach register and drill scenarios. ⚠️ DPO: fill in the names and run the drill. |

## 3. Immediate risks the memo flags

| Memo risk | Status | Detail |
|---|---|---|
| 3.1 Mixing clinical and retail databases | ⚠️ accepted for now | One database, separated by role checks in the API, not by separate databases. This is common and lawful if access control is enforced (above). The DPIA should record the decision. Splitting into two databases is possible later if the DPO requires it. |
| 3.1 Full medical history exposed during pharmacy fulfilment | 🔧 fixed | Orders, prescriptions and requests sent to **pharmacies, labs, nurses, ambulances, ER hospitals and doctors' order lists** carried the patient's whole health profile: blood type, genotype, allergies, chronic conditions, medications, NHIS number, date of birth and the **emergency-card token**. The screens never showed these fields, but the data still reached those providers' devices. They now get only the patient's ID, name and contact. A test checks this. |
| 3.1 Condition-specific data shared with marketing tools | 🔧 fixed | Ad pixels (Meta, Google, TikTok) load only on the public pitch page, after cookie consent. They send only page views and sign-up/lead events, never health data. Previously a person who accepted cookies and then signed up kept the pixels loaded while using health screens in the same visit. The app now reloads the page before any screen other than the pitch, sign-up and legal pages, so the pixels are gone. Page addresses sent to Google no longer include the in-app route. ⚠️ Marketing: in GA4, turn off *Enhanced measurement → Page changes based on browser history events*. Campaign audiences are chosen by role, country, interest and uploaded list, never by condition or purchase. |
| 3.2 Broad staff access to live records | ✅ | Admins cannot open medical records. KYC documents are visible only to admins, and admin actions are audited. ⚠️ DPO: keep the number of admin and super-admin accounts small, and review the list every quarter (log in `docs/policies/DATA_PROTECTION_POLICY.md`). 🔧 Admin 2FA is now required by default. |
| 3.2 Launching without hosting clarity, contracts, notices or a breach plan | ⚠️ DPO | Covered by the open items in sections 1.2, 2.2 and 2.3. |

## Order of work

1. **Done in code:** data minimisation for providers, the pixel guard, and the privacy-notice and record-of-processing updates.
2. **This week (Ops):** set the company/DPO server variables, encrypt backups, confirm disk encryption and the VPS country, and change the GA4 setting.
3. **First 30 days (DPO):**
   - NDPC registration;
   - DPAs with every processor;
   - transfer safeguards;
   - DPIA;
   - breach register and drill;
   - review of admin accounts.

## Policies and controls added (2026-12-11)

| Gap | Now | Still needs a person |
|---|---|---|
| Firewall | `harden-host.sh` (ufw: only SSH, 80, 443; fail2ban; nightly security updates; warns about Docker ports that bypass ufw) | Ops: run it on the server and keep the output |
| Data loss prevention | Rules in `policies/DATA_PROTECTION_POLICY.md` §4; exports only by the user or DPO and logged; encrypted backups | Staff sign the policy |
| Off-server backups and restore tests | `protect-backups.sh --offsite` and `--test-restore` (logged) | Ops: choose the off-site machine; test quarterly |
| Backup and disk encryption | Backups encrypted with `age` | Ops: disk encryption at the VPS provider |
| Written retention periods | `policies/DATA_RETENTION.md`, enforced nightly by `services/retention.ts` (tested) | DPO: approve the periods |
| Internal data protection policy | `policies/DATA_PROTECTION_POLICY.md` | Management: approve; staff: sign |
| Incident team, breach register, drill | `policies/INCIDENT_RESPONSE.md` | Names, phone numbers, drill date |
| Training | `policies/TRAINING.md` (course, provider briefing, attendance log) | Run the sessions |
| Grievance response times | In-app privacy route, 7 / 30 days, in the privacy notice | DPO answers the tickets |
| Security audits and pen test | `policies/SECURITY_AUDIT_PLAN.md`, weekly `pnpm audit` workflow | Book the DPCO audit and pen tester |
| DPAs and transfer safeguards | `policies/VENDOR_REGISTER.md` | Accept/sign each DPA, confirm countries |
| DPIA | `policies/DPIA.md` draft | DPO review and sign-off |
| Admin 2FA and quarterly review | 2FA required for admins by default; review log in the policy | Super admin: do the quarterly review |
| NDPC registration | - | DPO: register as a controller of major importance and file the DPO appointment |
