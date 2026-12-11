# Data retention schedule

**Owner:** Data Protection Officer · **Approved by:** management · **Review:** every year, and when a new kind of data is added · **Version:** 2026-12-11

NDPA s.24(1)(d): personal data is kept no longer than needed for the purpose it was collected for. Items marked **auto** are deleted or trimmed by the app every night (`apps/backend/src/services/retention.ts`; change that file and this table together).

| Data | Kept for | How it ends | Why this long |
|---|---|---|---|
| Account and profile (name, contact, photo, settings) | While the account is open | Erased when the user deletes the account (Settings → Privacy) | Needed to provide the service |
| Medical records (consultations, prescriptions, lab results, vitals) | While the account is open; after deletion, kept **without identity** for at least 10 years from the last entry | Identity removed on account deletion | Medical-record keeping rules and medico-legal claims |
| Payments, invoices, payouts, coin ledger | 6 years after the transaction | Kept without identity after account deletion | Tax and company law (FIRS, CAMA) |
| Identity checks (KYC result, provider licences, CAC documents) | While the provider account is open + 6 years | Deleted on request after that period | Proof of due diligence, fraud prevention |
| Record-access log (who opened a patient's record) | 6 years | Kept with the medical record | Patient's right to know; investigations |
| Admin audit log | 6 years | Manual review yearly | Accountability (NDPA s.24(3)) |
| Login / verification codes | 1 day after use or expiry | **auto** delete | Security only |
| In-app notifications | Read: 12 months. Any: 24 months | **auto** delete | Convenience only |
| Support tickets and privacy requests | 3 years after closing | **auto** delete | Proof of how complaints and rights requests were handled |
| Marketing visits (campaign link opens) | 24 months; precise location trimmed after 90 days | **auto** | Campaign measurement |
| Provider page visits | 24 months | **auto** delete | Provider statistics |
| Marketing contacts (leads) | Until they unsubscribe or 24 months without engagement | On unsubscribe the name is cleared after 30 days (**auto**); the email/phone stays on a do-not-contact list | So they are never messaged again |
| Data export / deletion request log | 6 years | Manual | Proof that rights were honoured |
| Server backups | 14 days, encrypted | **auto** (backup job) | Disaster recovery |
| Server and application logs | Up to 30 MB per container (about 1-4 weeks), then overwritten | Docker log rotation | Security investigations |

**Legal hold:** if data is needed for a dispute, investigation or regulator request, the DPO can pause deletion for that data and records the reason in the breach/incident register.
