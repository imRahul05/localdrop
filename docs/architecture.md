# Architecture

LocalDrop separates **peer discovery/signaling** from **file transport**. The server never sees, stores, or relays file bytes—it only introduces two browsers so they can establish a direct encrypted WebRTC connection.

## 1. Local Mode vs. Production Mode

```mermaid
flowchart TB
  subgraph Local["Local Mode (Same Wi-Fi / LAN)"]
    L1["Laptop / Phone Browser"]
    L2["iPhone / Android Browser"]
    LS["LocalDrop Server (localhost:3000 / LAN IP)<br/>WebSocket /ws (in-memory only)"]
    L1 <-->|"1. Register & ICE/SDP"| LS
    L2 <-->|"1. Register & ICE/SDP"| LS
    L1 <==>|"2. Direct LAN WebRTC DataChannel<br/>(DTLS Encrypted, stays on router)"| L2
  end

  subgraph Prod["Production Mode (HTTPS / Different Networks)"]
    P1["Sender Browser"]
    P2["Receiver Browser"]
    PS["Hosted LocalDrop Server (wss://.../ws)<br/>Matches 6-digit Pairing Key (30m TTL)"]
    STUN["STUN Server (NAT discovery only)"]
    P1 <-->|"1. Join Key & ICE/SDP"| PS
    P2 <-->|"1. Join Key & ICE/SDP"| PS
    P1 -.->|"ICE public IP check"| STUN
    P2 -.->|"ICE public IP check"| STUN
    P1 <==>|"2. Direct P2P WebRTC DataChannel<br/>(DTLS + AES-256-GCM)"| P2
  end
```

## 2. How Discovery & Pairing Work

1. **Same Wi-Fi (Auto-Discovery):**
   - When a browser connects to `/ws`, `server.ts` normalizes the client IP (`x-forwarded-for` or socket address).
   - Private/LAN IPs (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `127.0.0.1`) are grouped into `local-lan`. In production behind a reverse proxy, devices on the same Wi-Fi share the same public IP group (`net:<ip>`).
   - Devices in the same group automatically appear on each other's radar.
2. **Different Networks (6-Digit Pairing Key):**
   - Clicking **Remote Key -> Generate pairing key** creates an in-memory 6-digit code (`XXX-XXX`) with a 30-minute TTL. The room is kept until then even if everyone's connection drops (the page rejoins by itself); it ends early only when the last member leaves it.
   - Sharing the code, QR code, or `/?key=XXX-XXX` link pairs both devices into the same room so they can exchange WebRTC offers/answers.

Every message on `/ws` is validated (`src/lib/client-message.ts`) before it is used or relayed: a wrong type or unknown value is ignored, unknown fields are dropped, and frames are limited to 256 KiB.

### Devices, tabs and identity

- **Connection id:** every tab has its own, and it stays the address for signaling, transfers and calls.
- **Device id:** each browser keeps a random 32-byte secret in `localStorage` and sends it when it registers. The server derives `deviceId` from its SHA-256 hash and passes on only that id; it does not keep or log the secret. Clients that send none are treated as one device per tab.
- **One card per device:** tabs of one device never see each other. Others show one card for them, addressed to the tab holding the pairing key, otherwise the one registered or focused last (a tab that registered while hidden ranks below the others until you focus it). A selected device that leaves is never swapped for another.
- **Trusted devices** are stored by `deviceId` and auto-accept files. Over plain `http` on a LAN the secret crosses the network unencrypted, so someone who can capture that traffic could copy it; use HTTPS where that matters.
- **Testing locally:** use a second browser or a private window, since two tabs of one browser do not see each other.

### Linking browsers

Browsers keep separate storage, so Chrome and Safari on one computer are two devices until linked. Linking copies one browser's secret to the other.

1. The **host** (it keeps its identity) asks for a 6-digit code: one use, 5 minutes, held in memory. The invite link is `/#link=123-456`; the fragment is not sent in HTTP requests.
2. The **joiner** enters the code or opens the link, and must confirm. The server requires the same network group, operating system and device kind, because linked browsers are hidden from each other. Wrong codes are limited per connection and per network group.
3. Both screens show the same two-digit number. When the host approves, the server checks that the secret it sends matches the host's own `deviceId`, passes it to the joiner and forgets it. It is never stored or logged.
4. The joiner saves the secret and registers again, waiting first for any transfer or call to finish. Its other tabs follow. A rename in one linked browser is passed to the others.

Limits:

- A linked browser holds the same secret and nothing can revoke it. To cut off a lost or unwanted browser, **unlink the ones you keep**; they get new identities, and devices that trusted the old one must remove that trust, or it stays valid for the lost browser.
- A private window or cleared site data loses the link.
- The `http` LAN address and the `https` site are separate storage, so each is linked on its own.
- Over plain `http` the secret crosses the network unencrypted.
- A VPN or iCloud Private Relay that puts the two browsers on different public addresses prevents linking. These checks rely on what the browsers report, so approve only a request you started.

## 3. File Transfer & Security

- **Explicit Consent:** Transfers start with a `file-offer` control message. No bytes are sent until the receiver clicks **Accept**, or has trusted the sending device.
- **Chunked Flow Control:** Files are streamed in 64 KB binary frames prefixed with a 36-byte transfer UUID, respecting `RTCDataChannel.bufferedAmountLowThreshold`.
- **Encryption:**
  - **Every transfer:** Protected in transit by WebRTC's mandatory **DTLS** encryption.
  - **Key-paired transfers on HTTPS / `localhost`** (only to devices in the key room; a same-Wi-Fi device outside it gets no extra layer): Adds an extra **AES-256-GCM** encryption layer per chunk using a key derived from the pairing key and a random 16-byte salt via PBKDF2 (`100,000` iterations, SHA-256).
