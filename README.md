# LocalDrop

![Next.js](https://img.shields.io/badge/Next.js-16-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white)
![WebRTC](https://img.shields.io/badge/WebRTC-P2P-333333?logo=webrtc&logoColor=white)
![WebSockets](https://img.shields.io/badge/WebSockets-Signaling-010101)
![License: AGPL-3.0](https://img.shields.io/badge/License-AGPL--3.0-blue)

Private, zero-tracking peer-to-peer file sharing for iPhone, Android, tablets, and laptops. Share directly over your local Wi-Fi or across different networks with a 6-digit pairing key.

**Live App:** https://giving-charisma-production-5638cd33.up.railway.app

![LocalDrop Radar UI](docs/screenshot.png)

## Features

- **Same Wi-Fi Auto-Discovery:** Devices on the same network appear on the radar automatically—no accounts or app installs.
- **One Card Per Device:** Several tabs of one browser show up as a single device, on whichever tab you used last.
- **Link Browsers:** Chrome and Safari on one computer or phone can be linked with a one-time code, so they show as one device.
- **Trusted Devices:** Trust a device to auto-accept its files. Trust follows a secret kept in that browser, not its name, so it cannot be copied by renaming.
- **Cross-Network Pairing Key:** Generate a 6-digit code (`XXX-XXX`), QR code, or invite link to connect devices on separate networks.
- **Zero Server Storage:** Files stream directly device-to-device via WebRTC `RTCDataChannel`. The server only handles lightweight WebSocket signaling.
- **Encrypted Transfers:** Mandatory WebRTC DTLS encryption on every transfer, plus an extra **AES-256-GCM** chunk layer when paired via key over HTTPS.
- **Consent First:** Receivers see an **Accept / Decline** prompt before any file data is transferred, unless they chose to trust the sending device.

## Architecture

```mermaid
flowchart LR
  A["Sender Device<br/>(Browser)"] <-->|"Signaling (/ws)<br/>SDP & ICE only"| S["LocalDrop Server<br/>(Next.js + ws)"]
  B["Receiver Device<br/>(Browser)"] <-->|"Signaling (/ws)<br/>SDP & ICE only"| S
  A <==>|"Direct P2P File Stream<br/>WebRTC DataChannel (DTLS / AES-256-GCM)"| B
```

See [docs/architecture.md](docs/architecture.md) for how **Local Mode** (LAN) and **Production Mode** (HTTPS + cross-network pairing) work in detail.

## Quick Start

```bash
npm install
npm run dev
```

Open `http://localhost:3000` on your laptop, click **Phone QR**, and scan the QR code from any phone or tablet on the same Wi-Fi.

To try it on one computer, open a second **browser** or a private window: two tabs of the same browser count as one device and do not see each other. So do two browsers once you link them.

### Production Build

```bash
npm run build
npm start
```

> **Note:** Persistent WebSockets (`/ws`) require a Node.js host (such as Railway, Render, Fly.io, or a VPS) rather than serverless-only platforms.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request.

## License

Licensed under the [GNU Affero General Public License v3.0 (AGPL-3.0)](LICENSE). Any modified or hosted derivative must also remain open under AGPL-3.0.
