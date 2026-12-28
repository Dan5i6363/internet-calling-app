# Security, Privacy & TURN Relay Configuration

## 1. Security Architecture

### Authentication & Session Validation
- **Passwords**: Hashed with `bcrypt` (10 salt rounds). Registration enforces 8–128 character passwords and lowercase alphanumeric/underscore usernames (3–20 chars).
- **Session Tokens**: Signed HS256 JWT tokens (7-day TTL) carrying `tv` (`token_version`). `JWT_SECRET` must be at least 32 characters; signing and verification fail closed otherwise. Calling `POST /api/auth/logout-all` increments `token_version`, revoking prior JWTs immediately.
- **Rate Limiting**: In-memory sliding-window rate limits protect `/api/auth/login`, `/api/auth/register`, messaging, call initiation, and SAM action endpoints. (Per-instance; not shared across multiple containers.)
- **WebSocket Authentication**: Web client connects to `/ws` without putting the JWT in the URL query string and sends an in-band `{ "type": "auth", "token": "<jwt>" }` frame. Unauthenticated sockets time out after 10 seconds. Query `?token=` remains supported for backwards compatibility with older clients.
- **Signaling Authorization**: `server/signaling.js` strictly verifies that `sender` is either `call.caller` or `call.callee` before relaying `offer`, `answer`, `ice_candidate`, `call_connected`, or `call_end`. SDP and ICE payloads are type- and size-validated (`<= 64 KB` SDP, `<= 4 KB` ICE candidate).
- **Block Enforcement**: Bidirectional block checks (`isBlockedEitherWay`) prevent blocked users from sending messages, typing indicators, or initiating calls.
- **Media & Avatar Validation**: Inline images (max 256 KB) and avatars (max 128 KB) are checked by magic bytes (`PNG`, `JPEG`, `WebP`, `GIF` only). `SVG`, `HTML`, and forged MIME payloads are rejected to prevent stored XSS.
- **SAM Security**: API tokens (`vsam_...`) are stored only as SHA-256 hashes, carry granular scopes, can be revoked immediately, and **cannot** approve their own outgoing call/message requests (approval endpoint rejects SAM tokens with HTTP 403).

### Privacy & Honest Encryption Statement
- **Voice & Video Media**: Flows peer-to-peer over **DTLS-SRTP**. The signaling server does not record, transcode, or inspect audio/video packets.
- **Chat Messages**: **Not end-to-end encrypted.** Messages are stored in PostgreSQL (or local JSON in dev) so server-side history, pagination, sync, and authorized SAM reads work. Transport is protected with HTTPS/WSS in production.
- **No Contact Harvesting**: No device contacts are accessed without user action.

### Security Headers (`next.config.js`)
- `X-Content-Type-Options: nosniff`
- `X-Frame-Options: SAMEORIGIN`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `X-DNS-Prefetch-Control: off`
- `Permissions-Policy: microphone=(self), camera=(self)` (required for audio & video calling)
- `Strict-Transport-Security: max-age=63072000; includeSubDomains`

---

## 2. STUN & TURN Relay Options (₹0 Budget Analysis)

Most calls between home broadband networks connect directly via free public STUN (`stun:stun.l.google.com:19302`, `stun:stun.cloudflare.com:3478`). Calls across **symmetric NATs** or strict mobile carrier firewalls require a **TURN** relay.

| Option | Cost | Honest Limitations |
| --- | --- | --- |
| Public STUN only (default) | ₹0 | Works on many networks; fails on strict symmetric NAT / enterprise firewalls. |
| Self-hosted Coturn (LAN / free-tier VM e.g. Oracle Always Free) | ₹0 | Full control and supports ephemeral HMAC secrets; requires VM setup, open UDP ports, and free-tier bandwidth caps apply. |
| Managed TURN free tiers (e.g. Metered / Cloudflare Calls) | Free quota | Monthly GB quotas, account signup required, not unlimited; never guaranteed forever. |

### Option A: Self-Hosted Coturn with Ephemeral HMAC Secrets (Recommended OSS)

Configure `/etc/turnserver.conf`:
```ini
listening-port=3478
tls-listening-port=5349
realm=turn.yourdomain.com
min-port=49152
max-port=65535
fingerprint
lt-cred-mech
use-auth-secret
static-auth-secret=replace_with_long_random_secret
no-cli
no-tcp-relay
```

Configure Voipify environment variables:
```env
TURN_URLS=turn:turn.yourdomain.com:3478?transport=udp
TURN_STATIC_AUTH_SECRET=replace_with_long_random_secret
```

When `TURN_STATIC_AUTH_SECRET` is set, `/api/ice-servers` mints short-lived (1-hour TTL) HMAC credentials exclusively for authenticated users.

### Option B: Static TURN Credentials

```env
TURN_URLS=turn:turn.example.com:3478?transport=udp
TURN_USERNAME=turnuser
TURN_CREDENTIAL=turnpassword
```
