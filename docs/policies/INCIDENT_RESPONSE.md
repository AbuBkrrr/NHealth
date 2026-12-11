# Incident response and breach procedure

**Owner:** Data Protection Officer · **Review:** yearly and after every incident · **Version:** 2026-12-11
Technical steps (logs, restore, rotating keys) are in `docs/SECURITY.md` → "If something goes wrong".

## Incident team
Fill in names and phone numbers and keep a printed copy. Everyone must be reachable within 1 hour.

| Role | Responsibility | Name | Phone | Backup person |
|---|---|---|---|---|
| Incident lead (DPO) | Decides severity, notifies NDPC and users, keeps the register | | | |
| Technical lead | Contains the problem, preserves evidence, restores service | | | |
| Management sign-off | Approves public statements and costs | | | |
| Communications / support | Answers users, posts the in-app notice | | | |
| Legal adviser (external) | Advises on notification and liability | | | |

## Steps and deadlines
| When | What |
|---|---|
| **Immediately** | Anyone who suspects a breach tells the incident lead. Do not delete anything. |
| **Within 4 hours** | Contain: revoke keys or sessions, block the account or IP, take the affected part offline if needed. Save logs (`docker logs nhealth-api > incident-DATE.log`). Open a row in the register below. |
| **Within 24 hours** | Assess: what data, how many people, sensitive (health) or not, is it still happening. Decide whether it is likely to risk people's rights. |
| **Within 72 hours** of becoming aware | If there is a risk: **notify the NDPC** (s.40(2)) through ndpc.gov.ng with: what happened, the data and number of people, likely consequences, what we did, and the DPO contact. If not everything is known, notify anyway and add details later. |
| **Without undue delay** | If there is a **high** risk to people: tell them directly (email + in-app notification) in plain language, with what they should do (s.40(3)). |
| **Within 2 weeks** | Fix the root cause, restore from a clean backup if data was changed, write a short review, update this plan and the DPIA. |

Processors (Paystack, Cloudinary, etc.) must tell us of a breach on their side without delay; the same steps then apply.

## Breach and incident register
Every incident goes here, **including ones not reported to the NDPC** (the NDPC can ask for it).

| # | Date found | What happened | Data / people affected | Risk (none/low/high) | NDPC notified (date) | Users told (date) | Actions taken | Closed |
|---|---|---|---|---|---|---|---|---|
| | | | | | | | | |

## Drill (tabletop exercise)
Run one before launch and then once a year. 60 minutes, whole incident team. Pick a scenario, walk through the steps above with a clock, and note what was slow or unclear.

Scenarios to rotate:
1. A nightly backup file is found on a public web server.
2. A pharmacy staff member's phone with the N-Health app open is stolen.
3. An admin account logs in from an unknown country at 3 a.m.
4. Cloudinary (file storage) reports a breach affecting our uploaded documents.

| Date | Scenario | Who took part | Time to NDPC-ready notice | Lessons / changes |
|---|---|---|---|---|
| | | | | |
