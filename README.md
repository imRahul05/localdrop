# LocalDrop

Private, zero-tracking peer-to-peer file sharing for iPhone, Android, tablets, and laptops. Share directly over your local Wi-Fi or across different networks with a 6-digit pairing key.

## Features

- **Same Wi-Fi Auto-Discovery:** Devices on the same network appear on the radar automatically—no accounts or app installs.
- **Cross-Network Pairing Key:** Generate a 6-digit code (`XXX-XXX`), QR code, or invite link to connect devices on separate networks.
- **Zero Server Storage:** Files stream directly device-to-device via WebRTC `RTCDataChannel`. The server only handles lightweight WebSocket signaling.
- **Encrypted Transfers:** Mandatory WebRTC DTLS encryption on every transfer, plus an extra **AES-256-GCM** chunk layer when paired via key over HTTPS.
- **Consent First:** Receivers always see an **Accept / Decline** prompt before any file data is transferred.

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
