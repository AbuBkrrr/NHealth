# Security testing and audit plan

**Owner:** engineering lead, with the DPO · **Version:** 2026-12-11

| Check | How often | Who | Evidence kept |
|---|---|---|---|
| Automated tests (access control, data minimisation, retention) | Every change | GitHub CI | CI history |
| Dependency vulnerabilities (`pnpm audit`) | Weekly + before each release | GitHub Actions "Security audit" | Workflow runs; fix high/critical within 14 days |
| Server hardening (firewall, fail2ban, updates) | On setup, then check quarterly: `ufw status verbose`, `fail2ban-client status sshd` | Engineering | Note in the quarterly review |
| Exposed ports | Quarterly: `docker ps --format '{{.Names}} {{.Ports}}'` - only nhealth-web on 80/443 should be public | Engineering | Note in the quarterly review |
| Backup restore test | Quarterly: `protect-backups.sh --test-restore` | Engineering | `/etc/nhealth/restore-tests.log` |
| Admin access review | Quarterly | Super admin | Log in `DATA_PROTECTION_POLICY.md` |
| External penetration test (web app, API, admin console, server) | Before launch, then yearly and after major changes | Independent tester (CREST/OSCP-certified or similar) | Report + fix list; critical/high fixed before launch |
| NDPA compliance audit | Yearly (file with the NDPC by **31 March**) | Licensed Data Protection Compliance Organisation (DPCO) | Audit report and filing receipt |
| DPIA review | Yearly and before high-risk features | DPO | `DPIA.md` |

## Penetration test scope (to send to testers)
- Web app (`nhealth.com.ng`), API (`/api`), admin console.
- Roles: patient, doctor, nurse, pharmacy, lab, ambulance, admin (test accounts on a staging copy with made-up data, never production patient data).
- Focus: access to another patient's records, provider access outside a booking, admin privilege escalation, payment and coin tampering, file upload and download, authentication (2FA, password reset, OTP), injection, and server exposure.
- Rules: no denial-of-service, no social engineering of real users, report critical findings within 24 hours.
