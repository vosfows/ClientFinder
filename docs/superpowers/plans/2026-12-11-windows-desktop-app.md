# Windows Desktop App Wrapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Package PH Client Finder as a one-click, zero-terminal Windows desktop app with Desktop & Start Menu shortcuts, custom `.ico` icon, dedicated Chromium `--app` window, and automatic server cleanup.

**Architecture:** Pure Node.js 24 (`node:zlib`) icon builder, localhost-guarded `POST /api/shutdown` route, hidden VBScript + Node lifecycle launcher (`desktop/launch.vbs` + `desktop/launcher.js`) with isolated browser `--user-data-dir`, and PowerShell `.lnk` installer/uninstaller scripts.

**Spec:** `docs/superpowers/specs/2026-12-11-windows-desktop-app-design.md`

## Global Constraints
- Zero external npm dependencies (Node.js 24 built-ins only).
- Server binds strictly to `127.0.0.1:3456`; `POST /api/shutdown` rejects non-localhost `Host` headers (`403`).
- Installer never overwrites or deletes `data/ph-client-finder.db`.

## Review Focus
1. **Double-clicking the shortcut while already open** — must detect existing `/api/health`, NOT spawn a duplicate server, and NOT shut down the running server when the second launcher exits.
2. **Edge Startup Boost / background mode** — must pass isolated `--user-data-dir` + `--disable-background-mode` so closing the window exits the spawned process cleanly.
3. **Host-header protection on `/api/shutdown`** — must reject requests with non-local `Host` headers (`403`).

## Tasks
- [ ] **Task 1:** Pure-Node PNG/ICO icon generator (`src/utils/ico-generator.js`), icon build script (`scripts/build-icon.js`), `public/favicon.svg`, `public/manifest.json`, and `public/index.html` links.
- [ ] **Task 2:** Localhost-guarded `POST /api/shutdown` + `EADDRINUSE` handling in `src/server/api-routes.js` and `src/server/server.js`.
- [ ] **Task 3:** Silent launcher (`desktop/launcher.js`, `desktop/launch.vbs`), Windows shortcut installer/uninstaller (`scripts/install-desktop-app.ps1`, `scripts/uninstall-desktop-app.ps1`), and `README.md` update.
- [ ] **Task 4:** Full `node --test tests/*.test.js` verification, merge to `main`, and run `scripts/install-desktop-app.ps1` to place Desktop & Start Menu shortcuts.
