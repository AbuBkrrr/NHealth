# Data protection impact assessment (DPIA) - draft

**Controller:** as set in `COMPANY_LEGAL_NAME` · **Prepared:** 2026-12-11 (draft by engineering) · **To be reviewed and signed by:** the DPO · **Next review:** before any major new feature, and yearly
NDPA s.28 requires a DPIA where processing is likely to result in a high risk. N-Health processes health data at scale, tracks location for emergencies, and runs marketing, so a DPIA is required.

## 1. What we process
A telehealth and health-commerce platform for Nigeria: patients book doctors and nurses, order medicines and lab tests, request ambulances, and keep their records. Providers (doctors, nurses, pharmacies, labs, ambulances, ER hospitals) receive what they need to serve a patient. Full data map: `docs/NDPC_AND_TAX.md` (record of processing).

| Processing | Data | Lawful basis | Who receives it |
|---|---|---|---|
| Accounts | Name, email, phone, password hash | Contract | Us |
| Consultations and records | Symptoms, diagnoses, prescriptions, vitals, files | Contract + explicit consent for health data (s.30) | The treating provider |
| Orders (pharmacy, lab, nurse, ambulance) | Name, contact, address, the order | Contract | That provider only - name and contact, no health profile |
| Emergencies | Live location, emergency contact, emergency card | Vital interest (s.25(1)(d)) | Nearest ambulances / doctors, the emergency contact |
| Payments | Amount, reference, payout details | Contract, legal obligation | Payment processors |
| Identity checks | ID document, selfie | Legal obligation / consent | Didit |
| Marketing | Contact details of opted-in people, campaign visits | Consent | Brevo, SMSala, WhatsApp, ad pixels (public pages only) |

## 2. Necessity and proportionality
- Providers get only what an order needs (fixed and tested: no blood type, allergies, conditions or emergency token to pharmacies, labs, nurses, ambulances).
- Location is collected only during an emergency request or a delivery, and for marketing only if the visitor allows it (trimmed after 90 days).
- Retention limits are set and enforced automatically (`DATA_RETENTION.md`).
- People can download and delete their data and withdraw consent in the app.

## 3. Risks and measures

| # | Risk to people | Likelihood | Severity | Measures in place | Residual |
|---|---|---|---|---|---|
| 1 | Unauthorised access to health records (hacked account or server) | Medium | High | HTTPS, role-based access, logged record access visible to patients, admin 2FA required, firewall + fail2ban, security updates, encrypted backups, rate limits | Medium → Low after disk encryption and pen test |
| 2 | Provider staff misuse patient data | Medium | High | Minimum data per order, access tied to bookings, access log, provider briefing, complaint route | Low |
| 3 | Staff / admin over-access | Low | High | Admins cannot open medical records, audit log, quarterly access review | Low |
| 4 | Health data leaking to advertisers | Low | High | Pixels only on public pages after consent, page reload before health screens, no condition-based audiences | Low |
| 5 | Loss of data (server failure, ransomware) | Medium | High | Nightly encrypted backups, off-server copy, quarterly restore test | Low |
| 6 | Transfers outside Nigeria without safeguards | Medium | Medium | Vendor register with DPAs and SCCs | Low once DPAs are signed |
| 7 | Clinical and retail data in one database | Medium | Medium | Separation by role checks in the API, tested; reviewed yearly | Accepted (DPO to confirm) |
| 8 | Unwanted marketing | Medium | Low | Opt-in, unsubscribe in every message, do-not-contact list | Low |
| 9 | Location tracking beyond what's needed | Low | Medium | Collected only on emergency/delivery or with permission, trimmed after 90 days | Low |
| 10 | Slow response to rights requests or breaches | Medium | Medium | Privacy ticket route with 7/30-day deadlines, incident plan with 72-hour NDPC notice and drill | Low |

## 4. Open actions
- [ ] Turn on disk encryption at the VPS provider.
- [ ] Sign the DPAs in `VENDOR_REGISTER.md`.
- [ ] Book the penetration test and yearly audit (`SECURITY_AUDIT_PLAN.md`).
- [ ] Run the incident drill.
- [ ] DPO decision on risk 7 (one database).

## 5. Sign-off
| Role | Name | Decision | Date |
|---|---|---|---|
| DPO | | Approved / approved with actions / not approved | |
| Management | | | |
