# Voipify

A mobile-friendly, WhatsApp-style internet communication platform built with **Next.js 15**, **TypeScript**, **Tailwind CSS**, **WebSocket signaling**, **WebRTC audio/video**, and **PostgreSQL (Neon)** — designed for a **₹0 initial budget** with secure **SAM** AI assistant integration.

## Quick Start

```bash
npm install
cp .env.example .env.local
# Edit .env.local and set JWT_SECRET to a random string of at least 32 characters
npm test
npm run dev
```

Open `http://localhost:3000`. Generate a strong `JWT_SECRET` with:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

The server fails closed if `JWT_SECRET` is missing or shorter than 32 characters. Never commit `.env.local`, tokens, or personal data.

## Capabilities

- **Accounts & Profiles**: Registration (8–128 char bcrypt-hashed passwords), unique usernames, display name, bio, validated avatar upload (PNG/JPEG/WebP/GIF, max 128 KB), online/offline/`lastSeenAt` presence across multiple tabs/devices, contact management, block/unblock, and session revocation (`POST /api/auth/logout-all`).
- **Real-Time Messaging**: Persistent 1-to-1 chat over WebSocket (`/ws`) with HTTP fallback, sent/delivered/read ticks, typing indicators, unread counts, idempotent `clientMsgId` deduplication, cursor pagination, reconnect sync, and validated inline image sharing (max 256 KB, SVG forbidden).
- **WebRTC Audio & Video Calling**: Peer-to-peer Opus audio and video calling with ICE candidate queuing, ICE restart reconnection, mute/unmute, camera on/off, camera switching, graceful audio-only fallback when camera permission is denied, honest call states (`calling` → `ringing` → `connecting` → `connected`), live `getStats` telemetry, multi-tab call dismissal, and call history (audio/video, missed/rejected/busy/failed/completed).
- **Responsive PWA**: Desktop split-rail layout and mobile bottom navigation, dark & light themes, PNG + SVG installable manifest, network-first service worker (never caches `/api/` or `/ws`), and opt-in browser notifications.
- **PSTN Demo Dialer**: Preserved dialer UI with E.164 validation and transparent ₹0 simulation labeling (`ENABLE_REAL_PSTN_CALLS=false`). No PSTN bypass or spoofing.
- **SAM Integration**: Scoped, SHA-256-hashed, revocable API tokens (`vsam_...`), read-only `/ws/sam` real-time event stream, **mandatory human-in-the-loop approval** (no silent AI calls or messages), audit logs, zero-dependency Python SDK, and a stdio MCP server adapter matching SAM's existing `sandbox_fs_server.py` convention.

## Honest Security & Free-Tier Boundaries

- **WebRTC media** is encrypted peer-to-peer with DTLS-SRTP.
- **Text messages are NOT end-to-end encrypted yet.** They are stored in PostgreSQL (or local JSON in dev) so history, pagination, and authorized SAM reading work. Do not claim E2EE.
- **Database persistence**: Without `DATABASE_URL`, Voipify writes to `data/calling_db.json`, which is **ephemeral on Render free tier**. Set `DATABASE_URL` to a Neon PostgreSQL database for durable persistence.
- **TURN relay**: Free public STUN works on most home Wi-Fi networks, but strict symmetric NATs and some mobile carrier firewalls require a TURN relay. Free/public TURN relays are unreliable and bandwidth-capped. See [docs/SECURITY_AND_TURN.md](docs/SECURITY_AND_TURN.md).
- **Hosting & push**: Render free tier sleeps when idle (cold starts take ~20–40 seconds). Browser notifications work while the app/tab is open; background push when fully closed requires VAPID Web Push configuration and browser push service delivery.
- **Attachments**: Stored inline as validated base64 (max 256 KB) to avoid paid object storage.
- **Rate limiting**: In-memory per-instance sliding window; sufficient for a single-instance free deployment, not a distributed cluster.

## API Overview

| Endpoint | Auth | Purpose |
| --- | --- | --- |
| `POST /api/auth/register`, `POST /api/auth/login` | Public (rate-limited) | Account creation & login |
| `GET /api/auth/me`, `POST /api/auth/logout-all` | User JWT | Session check & revoke prior JWTs |
| `GET/PATCH /api/profile` | User JWT | Display name, bio, avatar |
| `GET /api/users?q=` | User JWT | Search users & block status |
| `GET/POST/DELETE /api/contacts` | User JWT | Saved contacts |
| `GET/POST/DELETE /api/blocks` | User JWT | Block/unblock users |
| `GET /api/conversations` | User JWT | Conversation list + unread counts |
| `GET/POST /api/conversations/:peer/messages` | User JWT | Paginated history & HTTP send fallback |
| `POST /api/conversations/:peer/read` | User JWT | Mark thread read & emit receipts |
| `GET /api/messages/sync?since=` | User JWT | Reconnect sync |
| `GET /api/calls/history` | User JWT | App-to-app audio/video call history |
| `GET /api/ice-servers` | User JWT | STUN + optional TURN/HMAC credentials |
| `GET /api/health`, `GET /healthz` | Public | Health probes |
| `/ws` | In-band JWT (`auth` frame) | Real-time chat, presence & WebRTC signaling |
| `/ws/sam` | Scoped `vsam_` (`events:read`) | Read-only real-time event stream for SAM |

See [docs/SAM_INTEGRATION.md](docs/SAM_INTEGRATION.md) for the complete SAM REST API, Python SDK, and MCP setup.

## Tests

```bash
npm test                                                    # 58 Node tests + import verification
python -m unittest integrations/sam/test_voipify_integration.py  # Python SDK & MCP tests
npm run lint
npm run build
```

## Two-Account Real-World Test Procedure

Automated tests validate signaling, auth, persistence, and state transitions, **not** physical microphone/camera hardware or NAT traversal across two networks. Verify manually with:

1. Create **Account A** in Browser 1 (e.g., Chrome desktop) and **Account B** in Browser 2 (incognito profile or phone on a different network/mobile data).
2. Add each other in **Contacts** and verify green `Online` dots update live.
3. Exchange messages from **Chats**: confirm instant delivery, typing indicator, double-check read tick, image upload (<256 KB), and history persistence after refreshing.
4. Place a **Voice Call** (grant mic permission): confirm caller sees `Calling...` → `Ringing...` → `Connecting media...` → `Connected • 00:01` **only after audio connects**, test mute/unmute, check Diagnostics drawer (RTT/bitrate/ICE path), and verify call history duration.
5. Place a **Video Call** (grant camera/mic): test camera toggle, switch camera on mobile, and test declining camera permission (confirm automatic audio-only fallback banner).
6. Test **Disconnect / Reconnect**: toggle airplane mode/Wi-Fi briefly during chat and verify header changes `Offline` → `Connecting` → `Connected` and missed messages sync automatically.

## Documentation

- [SAM Integration Guide](docs/SAM_INTEGRATION.md)
- [Security and TURN](docs/SECURITY_AND_TURN.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Deployment Guide](docs/DEPLOYMENT_GUIDE.md)
- [Costs and Hosted Service Boundaries](docs/COSTS_AND_SERVICES.md)
- [Telephony and Budget Analysis](docs/TELEPHONY_AND_BUDGET_ANALYSIS.md)

## License

MIT License. See [LICENSE](LICENSE).
