# TANK 1990: MULTIPLAYER DVD EDITION

Retro 8-bit square-field tank warfare inspired by classic DVD-player arcade games—upgraded with **1–4 Player Online/Local Co-op Adventure**, **2–8 Player PvP Battle Arena**, **10 Selectable Battlefields**, a **Tank Armory Upgrade Garage**, and **Instant QR Code Room Invites**.

---

## Files Included
- `index.html` — Complete retro arcade game client (Canvas 2D pixel sprites, Web Audio 8-bit SFX, built-in QR code generator, and real-time WebSocket networking with automatic offline fallback).
- `server.js` — Lightweight Node.js HTTP + WebSocket room relay server for cross-device online multiplayer.
- `package.json` — Node.js dependencies (`ws`) and `npm start` configuration for Render.

---

## How to Deploy on GitHub + Render (Free Web Service)

1. **Create a GitHub Repository**
   - Go to [GitHub](https://github.com) and create a new repository (e.g., `tank-1990-multiplayer`).
   - Upload `index.html`, `server.js`, and `package.json` to the root of the repository and commit the changes.

2. **Deploy as a Render Web Service**
   - Go to [Render Dashboard](https://dashboard.render.com), click **New +**, and select **Web Service**.
   - Connect your GitHub repository.
   - Configure the service:
     - **Runtime:** `Node`
     - **Build Command:** `npm install`
     - **Start Command:** `npm start`
     - **Instance Type:** `Free`
   - Click **Create Web Service**.

3. **Invite Friends with QR Code**
   - Open your live `.onrender.com` URL.
   - Select **Multiplayer Adventure (1–4P)** or **Multiplayer Battle (2–8P)** → **Create Room**.
   - Click **INVITE / QR** and let friends scan the QR code with their phone camera to join your room automatically!
