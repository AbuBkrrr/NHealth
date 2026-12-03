
## Release notes
For every user-facing feature or fix, add (or extend) the top entry of `apps/landing/public/whats-new.json`
(newest first; `version` like `2026.12.03` or `2026.12.03.1`). A new version makes the app show "Update now"
with these notes, and the API notifies all users once after deploy. Set `"announce": false` for silent fixes.
