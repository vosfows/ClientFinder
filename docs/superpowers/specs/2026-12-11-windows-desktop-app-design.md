# Windows Desktop App Wrapper — Short Design

**Date:** 2026-12-11
**Project:** `C:\Users\Kevin\.gemini\antigravity\scratch\ph-client-finder`
**Size:** Small change (approved by user)

## Intent & Approach
Turn PH Client Finder into a one-click Windows Desktop App (Desktop + Start Menu shortcuts) that launches silently with zero black terminal window, opens in a dedicated chromeless app window (`1360×860`), shows a custom teal **"PH"** app icon, and automatically stops its background Node server when closed.

Chosen approach: silent Windows Script Host launcher (`desktop/launch.vbs`) + Node lifecycle controller (`desktop/launcher.js`) + Chromium `--app` window (Edge → Chrome → Brave fallback) using an isolated `--user-data-dir` (`data/app-profile`). Avoids a ~150 MB Electron runtime while providing native window framing, a separate taskbar icon, and reliable exit detection.

## Deliverables
1. **App Icon & Web Manifest:** Pure-Node generator creating `assets/ph-client-finder.ico`, `public/icon-192.png`, `public/favicon.svg`, and `public/manifest.json` linked in `public/index.html`.
2. **Graceful Server Shutdown & Port Error Handling:** Localhost-only `POST /api/shutdown` (rejecting non-localhost `Host` headers) and clean `EADDRINUSE` handling in `src/server/server.js`.
3. **Silent Desktop Launcher:** `desktop/launch.vbs` + `desktop/launcher.js` managing single-instance server startup, `/api/health` readiness wait, isolated Chromium `--app` launch (`--disable-background-mode`), and automatic server shutdown when closed (leaving pre-existing external servers untouched).
4. **Windows Shortcut Scripts:** `scripts/install-desktop-app.ps1` and `scripts/uninstall-desktop-app.ps1` creating/removing `PH Client Finder.lnk` on Desktop and Start Menu without touching `data/`.
5. **Automated Tests:** `tests/desktop-app.test.js` covering ICO/PNG generation, `/api/shutdown` host validation, browser discovery, and launcher startup/reuse/auto-shutdown lifecycles.
