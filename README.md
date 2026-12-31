# teams-wayland

> A lightweight, unofficial Microsoft Teams desktop client for Linux built for **native Wayland + PipeWire screen sharing** out of the box.

![Platform](https://img.shields.io/badge/platform-Linux%20(Wayland%20%7C%20X11)-informational)
![Electron](https://img.shields.io/badge/electron-37-47848F)
![Snap](https://img.shields.io/badge/snap-core24%20%7C%20strict-82BEA0)
![License](https://img.shields.io/badge/license-MIT-blue)

[![Get it from the Snap Store](https://snapcraft.io/en/light/install.svg)](https://snapcraft.io/teams-wayland)

[![teams-wayland](https://snapcraft.io/teams-wayland/badge.svg)](https://snapcraft.io/teams-wayland)
[![teams-wayland](https://snapcraft.io/teams-wayland/trending.svg?name=0)](https://snapcraft.io/teams-wayland)

![Teams Wayland screenshot](assets/screenshot.png)

---

## Why `teams-wayland`?

Screen sharing on Microsoft Teams under Wayland has long been painful on Linux. After inspecting existing options, we built `teams-wayland` to be a minimal, reliable wrapper that handles Wayland/PipeWire screen sharing cleanly without hacks or DOM injection.

| Option | Key Limitations |
|---|---|
| **Official Teams PWA** *(Chrome / Edge)* | Microsoft discontinued the native Linux client. Requires Chrome/Edge installed, mixes with browser runtime settings, and lacks a dedicated tray unread dot, Work/Personal switcher, always-on-top pin, or keep-screen-awake toggle. |
| **`teams-linux` (Snap `1.0.2`)** | Missing `setDisplayMediaRequestHandler` (screen sharing cannot work), sets `DISABLE_WAYLAND: '1'` (forces XWayland), omits `WebRTCPipeWireCapturer`, uses an older `core20` + `gnome-3-28-1804` base, hardcodes a stale `Chrome/116.0.0.0` User-Agent, lacks permission handlers, and only opens `teams.live.com/v2` (personal accounts). |
| **`IsmaelMartinez/teams-for-linux`** | Feature-rich community client, but users regularly report Wayland + Snap screen-sharing issues (blank share trays, camera freezes, `"Bind context provider failed"`, content-sharing errors) and occasional double-picker / source-ID mismatches with `xdg-desktop-portal`. |
| **Plain browser tab** *(e.g. Firefox)* | Easy to lose among tabs, no dedicated system tray unread badge, and Chromium-based engines remain more reliable for Teams WebRTC screen sharing. |

### How `teams-wayland` fixes this

- **Native Wayland + PipeWire first** — enables `WebRTCPipeWireCapturer` with no `DISABLE_WAYLAND: '1'`, packaged on **`core24` + `extensions: [gnome]`**.
- **No double prompt or source-ID mismatch** — `setDisplayMediaRequestHandler` passes the single Wayland `xdg-desktop-portal` stream straight through, and only opens a built-in picker when multiple sources are returned (e.g., X11 / multi-monitor fallback).
- **Zero DOM injection** — built with Electron's `BaseWindow` and separate `WebContentsView`s for the custom title bar and Teams web app, leaving Teams' DOM, CSP, and WebRTC untouched.
- **Work/School & Personal in one click** — defaults to `teams.microsoft.com/v2` (school/work) and switches to `teams.live.com/v2` (personal) straight from the title bar.

---

## Why `teams-wayland`?

Many unofficial Linux Electron wrappers default to XWayland (causing blurry text on fractional scaling), break screen sharing on Wayland, stay on older bases (`core18`/`core20`/`core22`), or burn CPU in the background. `teams-wayland` is built differently:

- **Native Wayland + PipeWire screen sharing:** Launches with `--ozone-platform=wayland` and `WebRTCPipeWireCapturer` on `core24` + `extensions: [gnome]`, with a built-in picker fallback so screen sharing works reliably on Wayland meetings.
- **Zero DOM injection:** Uses Electron 37's `BaseWindow` + separate `WebContentsView`s — **0** calls to `executeJavaScript` or `insertCSS` — so Microsoft Teams updates won't break the app.
- **Hardened & strictly confined:** Snap `confinement: strict` on Ubuntu 24.04 (`core24`), plus renderer hardening (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`), explicit host allowlist (`ALLOWED_HOST_SUFFIXES`), and explicit permission allowlist (`ALLOWED_PERMISSIONS`). External links open safely in your default browser.
- **Low idle CPU, responsive calls:** `backgroundThrottling: true` on the main view keeps background CPU near **0.0%** in the tray, while popped-out meeting/call windows stay unthrottled so active calls remain smooth.
- **Lean, modern package:** Trimmed Electron 37.10.3 build (~**102 MB** `.snap`) sharing the host `gnome-46-2404` and `mesa-2404` runtimes.

## Features

- **Native Wayland & PipeWire screen sharing** via `xdg-desktop-portal` (with built-in screen/window picker fallback).
- **GNOME-matching custom title bar** with right-side **Minimize / Maximize / Close** and **Always-on-top pin**, plus left-side **Back / Forward / Reload** and **Work / Personal** toggle pill.
- **Unread count & tray badge** — parses `(N)` from the page title, updates the tray tooltip, and renders a red unread dot on the tray icon.
- **Keep screen awake** (`powerSaveBlocker`) — toggleable from the tray or app menu so your screen doesn't lock or dim during meetings.
- **Persistent zoom** (`Ctrl+=` / `Ctrl+-` / `Ctrl+0`, clamped `50%–250%`).
- **Clear Cache & Sign Out** — confirmation dialog that resets cookies, local storage, service workers, IndexedDB, and HTTP cache for `persist:teams`.
- **Clean Chromium User-Agent** — only strips the `Electron/...` token instead of spoofing an outdated browser version.
- **Strict domain-scoped permissions** — `media`, `display-capture`, `notifications`, and clipboard permissions scoped to Microsoft/Teams/Entra ID domains.
- **Launch at login + start minimized** *(source install)* — creates/removes `~/.config/autostart/my-teams.desktop` with optional `--minimized`.

---

## Installation

### From the Snap Store

```bash
sudo snap install teams-wayland
```

Connect optional media/power interfaces if needed:

```bash
snap connect teams-wayland:camera
snap connect teams-wayland:audio-record
snap connect teams-wayland:screen-inhibit-control
```

### Run from Source

Requires **Node.js**, **PipeWire**, and **`xdg-desktop-portal`** (`xdg-desktop-portal-gnome` / `xdg-desktop-portal-kde` / `xdg-desktop-portal-gtk`).

```bash
git clone https://github.com/sabghat90/teams-wayland-linux.git
cd teams-wayland-linux
npm install
./launch.sh
```

> **Note:** On Ubuntu 24.04+ / 26.04 with restricted unprivileged user namespaces, Electron's `chrome-sandbox` requires root setuid `4755`. `launch.sh` passes `--no-sandbox` so it runs out of the box without `sudo`.

---

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+=` / `Ctrl++` | Zoom in |
| `Ctrl+-` | Zoom out |
| `Ctrl+0` | Reset zoom |
| `Ctrl+R` | Reload |
| `Ctrl+Shift+I` | Toggle DevTools |
| `Ctrl+Q` | Quit completely (instead of minimizing to tray) |

---

## Requirements for Screen Sharing on Wayland

Ensure the following user services are running:

```bash
systemctl --user status pipewire pipewire-pulse wireplumber xdg-desktop-portal
```

---

## Known Limitations

- **Remote control** of another participant's shared screen is not supported by Microsoft Teams Web on Linux (upstream limitation across all Linux clients).
- **Launch at login** is disabled inside the strictly confined Snap build because `$SNAP_USER_DATA/.config/autostart` is not read by GNOME; configure it via your desktop's Startup Applications instead.
- **System tray** requires a StatusNotifier/AppIndicator extension on stock GNOME if not already enabled (enabled by default on Ubuntu).

---

## Building & Publishing the Snap

```bash
cd teams-client
snapcraft pack

# Local test
sudo snap install ./teams-wayland_1.0.0_amd64.snap --dangerous
snap connect teams-wayland:camera
snap connect teams-wayland:audio-record
snap connect teams-wayland:screen-inhibit-control
teams-wayland

# Publish
snapcraft login
snapcraft register teams-wayland
snapcraft upload --release=edge teams-wayland_1.0.0_amd64.snap
```

---

## Resource Usage (Measured)

Measured on a 4-core Linux Wayland system (real RAM from cgroup v2 `memory.stat` `anon` + `shmem`; CPU from a 2s `/proc` sample on a 400% max 4-core scale) with `backgroundThrottling: true` on the main view (kept `false` on popped-out meeting/call windows):

| State | Processes | Real RAM | Live CPU% |
| :--- | ---: | ---: | ---: |
| **Open (active window)** | 7 | 168.6 MiB | 0.5% |
| **Closed to tray (background)** | 7 | 206.1 MiB | **0.0%** |

> Across all 6 `*-wayland` snaps running simultaneously, closing them to the tray dropped combined live CPU from **51.3% → 2.6%** (~95% reduction, <0.7% of total 4-core capacity).

## Disclaimer

`teams-wayland` is an **unofficial** community wrapper around Microsoft Teams on the web (`teams.microsoft.com` / `teams.live.com`). It is not affiliated with, endorsed by, or sponsored by Microsoft Corporation. Microsoft and Microsoft Teams are trademarks of Microsoft Corporation.

## License

MIT
