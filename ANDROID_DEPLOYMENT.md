# Android status

The existing Capacitor MainActivity registers Workspace. Its external HTTPS browser connection does not meet the native workflow requirement. The 707de91 React workspace passed a 390 px desktop-browser layout check only. No Android SDK platform tools were found at the default location and no phone qualification was completed.

Do not point a phone at the laptop loopback address. A controlled reachable HTTPS test endpoint and an authorised device are needed. Keep remote content isolated from native capabilities. Require scoped photo access, permission checks, encrypted offline storage, idempotent sync, conflict handling and expiry tests before enabling field writes.
