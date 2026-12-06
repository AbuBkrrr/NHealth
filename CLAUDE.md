
## Release notes
For every user-facing feature or fix, add (or extend) the top entry of `apps/landing/public/whats-new.json`
(newest first; `version` like `2026.12.03` or `2026.12.03.1`). A new version makes the app show "Update now"
with these notes. Super admins choose which updates are also sent to all users as a notification (admin → App updates),
unless they turned on automatic announcements. Set `"announce": false` for silent fixes (never auto-announced, and no "what's new" pop-up). Set `"admin": true` for admin-only changes (only admins see them in the app).
