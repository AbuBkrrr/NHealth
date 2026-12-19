
## Release notes
For every user-facing feature or fix, add (or extend) the top entry of `apps/landing/public/whats-new.json`
(newest first; `version` like `2026.12.03` or `2026.12.03.1`). A new version makes the app show "Update now"
with these notes. Update notifications are never sent automatically: only a super admin sends one to all users (admin → App updates).
Write notes for users, not engineers: a short benefit-first title, one plain sentence per item (what they can now do, no technical causes), and an optional `"message"` (one or two sentences ending with "Tap Update now…") used as the announcement text.
Set `"announce": false` for silent fixes (no "what's new" pop-up). Set `"admin": true` for admin-only changes (only admins see them in the app).
