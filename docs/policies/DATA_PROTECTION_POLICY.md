# Internal data protection policy

**Company:** the controller named in the server settings (`COMPANY_LEGAL_NAME`, `COMPANY_RC_NUMBER`) · **Owner:** Data Protection Officer · **Applies to:** all staff, contractors and admins of N-Health · **Review:** yearly · **Version:** 2026-12-11

Everyone with access to N-Health systems reads this policy, signs the acknowledgement in `TRAINING.md`, and follows it.

## 1. Principles (NDPA s.24)
We collect only what a feature needs, use it only for the purpose we told the person, keep it accurate, keep it only as long as `DATA_RETENTION.md` says, and protect it. Health data is sensitive personal data (s.30): it is used only to provide care the patient asked for, or with their explicit consent.

## 2. Roles
- **Data Protection Officer (DPO):** advises, keeps the record of processing (`docs/NDPC_AND_TAX.md`), handles privacy requests and complaints, leads breach response, organises training and the yearly audit. Reached through the in-app "Privacy / my personal data" ticket or `DPO_EMAIL`.
- **Engineering lead:** security of the code and servers, backups, access control, incident technical response.
- **Super admins:** grant and remove admin access; review the admin list every quarter.
- **All staff:** follow this policy and report any suspected breach to the DPO **at once**.

## 3. Access control
- Access is by role and need. Admins cannot open patients' medical records; providers see a patient's records only through a booking or treatment, and every opening is logged and shown to the patient.
- **Admin accounts must use two-step verification (2FA).** This is on by default; the admin console makes a new admin set it up before anything else.
- Keep the number of admin and super-admin accounts as small as possible. Remove access on the day someone leaves or changes role.
- **Quarterly access review** (first week of January, April, July, October): a super admin opens admin → Users, filters by Admin, confirms each account is still needed and has 2FA, removes the rest, and records the review in the log below.
- No shared accounts. No passwords or keys in chat, email or code; secrets live only in the server's environment file.

## 4. Data loss prevention (DLP)
- Patient data stays in the production database. It is **not** copied to personal devices, spreadsheets, chat apps or personal email.
- Exports of personal data are only made by the person themselves (Settings → Privacy → Download my data) or by the DPO for a legal request, and every export is logged.
- The admin console shows only what a task needs; bulk lists do not include health data.
- Test and development use made-up data, never production copies.
- Backups are encrypted (`deploy/docker/protect-backups.sh`); the decryption key is kept off the server.
- Lost or stolen device with access to N-Health: report to the DPO within 1 hour; the engineering lead revokes the sessions.
- Marketing tools (ad pixels, email/SMS/WhatsApp campaigns) never receive health data or audiences based on health conditions.

## 5. Sharing and processors
Data goes only to processors listed in `VENDOR_REGISTER.md`, each with a signed or accepted data processing agreement (s.29), and only the minimum they need. Pharmacies, labs, nurses and ambulances get the patient's name and contact for an order, not their health profile. A new processor needs DPO approval and a register entry before any data is sent.

## 6. Privacy requests and complaints (s.34–38, s.46)
Requests (access, correction, deletion, objection, withdrawal of consent) and complaints come through the in-app ticket category "Privacy / my personal data", email to the DPO, or the self-service controls in Settings → Privacy.
- **Acknowledge within 7 days. Resolve within 30 days.** The admin console shows the due date on each privacy ticket.
- Verify the person's identity before acting. Record the outcome in the ticket.
- If we cannot resolve it, tell the person they can complain to the NDPC (ndpc.gov.ng).

## 7. Breaches
Follow `INCIDENT_RESPONSE.md`. The NDPC must be told within **72 hours** of becoming aware of a breach likely to risk people's rights (s.40).

## 8. New features
A feature that collects new personal data, uses data for a new purpose, adds a processor, or tracks location needs a DPO review first and, if high risk, an update to `DPIA.md`.

## 9. Breaking this policy
Breaches of this policy may lead to removal of access and disciplinary action.

## Quarterly admin access review log

| Date | Reviewer | Admin accounts | Removed | All have 2FA? |
|---|---|---|---|---|
| | | | | |
