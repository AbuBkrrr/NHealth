# Processor and transfer register

**Owner:** Data Protection Officer · **Review:** every 6 months and before adding a vendor · **Version:** 2026-12-11

NDPA s.29 requires a written contract (data processing agreement, DPA) with every processor. s.41–43 allow transfers out of Nigeria only with a safeguard: an adequacy decision by the NDPC, binding corporate rules, standard contractual clauses or another approved contract, or the person's informed consent.

How to complete a row: find the vendor's published DPA (usually under Legal / Privacy / DPA on their website or in the account dashboard), accept or sign it, save the PDF in the company drive, and fill in the date. "Country" is where the vendor says it stores data; **confirm it in their DPA** (entries marked *confirm* are our best understanding, not verified).

| Vendor | Purpose | Data shared | Country of processing | Transfer safeguard | DPA status (date / file) | Data minimised? |
|---|---|---|---|---|---|---|
| VPS host (server at 102.68.85.97) | Hosts the app, database and backups | Everything | *confirm* (Nigeria expected) | None needed if in Nigeria | ☐ | Backups encrypted; disk encryption ☐ |
| Paystack | Card / bank payments | Name, email, amount, payment reference | Nigeria; parent company Stripe (US) *confirm* | DPA with SCCs | ☐ | No health data |
| Flutterwave | Payments | Name, email, amount | Nigeria / US *confirm* | DPA with SCCs | ☐ | No health data |
| PayScrow | Escrow for orders | Name, email, amount | Nigeria *confirm* | None needed if in Nigeria | ☐ | No health data |
| Didit | Identity checks (KYC) | ID document, selfie, name, date of birth | EU (Spain) *confirm* | DPA with SCCs, plus consent at verification | ☐ | Only for providers / users who verify |
| Resend | Account emails | Email, name, message content (codes, receipts, reminders) | US *confirm* | DPA with SCCs | ☐ | Account and care emails only; no marketing |
| Brevo | Marketing email | Email, name of opted-in contacts | EU (France) *confirm* | DPA (GDPR-grade) | ☐ | Opted-in only; no health data |
| SMSala | Marketing SMS | Phone number, message | *confirm* | DPA or consent | ☐ | Opted-in only; no health data |
| Meta - WhatsApp Business API | Account and care messages | Phone number, message content | US / EU *confirm* | Meta DPA with SCCs | ☐ | Opted-in users only |
| WhatsApp account used by WAHA (self-hosted) | Marketing WhatsApp | Phone number, message | Meta: US / EU | Meta terms; WAHA itself runs on our server | ☐ | Opted-in only |
| Meta Pixel, Google Analytics / Ads, TikTok Pixel | Ad measurement on public pages | Page views, sign-up/lead events, device data (after cookie consent) | US / Singapore *confirm* | Vendor DPAs + cookie consent | ☐ | Never on health screens |
| Cloudinary (if enabled) | File storage | Uploaded files (photos, documents) | US *confirm* | DPA with SCCs | ☐ | Private files use authenticated storage |
| GitHub | Source code and container images | No personal data | US | Not a processor of personal data | n/a | Production data never in the repository |

**Before adding a vendor:** DPO approval, a row here, the DPA signed, and the privacy notice updated (sign-up → Privacy).
