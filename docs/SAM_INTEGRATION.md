# SAM Integration Guide

Voipify exposes a strictly authenticated, human-in-the-loop integration boundary for **SAM** (a local-first Windows AI assistant). SAM can never silently call or message anyone.

## 1. Setup

1. Sign in to Voipify and open **Settings → SAM Bridge**.
2. Click **Generate Token** (optionally label it `SAM Local Assistant`).
3. Copy the `vsam_...` token immediately — Voipify stores only its SHA-256 hash and never displays the token again.
4. Configure environment variables for SAM:

```powershell
$env:VOIPIFY_URL = "https://voipify-calling-app.onrender.com"
$env:VOIPIFY_SAM_TOKEN = "vsam_your_token_here"
```

Revoke any token at any time from **Settings → SAM Bridge → Revoke**.

## 2. Permission Scopes

| Scope | Permission |
| --- | --- |
| `status:read` | Check Voipify connection, owner online status, active call, unread count |
| `contacts:read` | List permitted (non-blocked) contacts and check contact presence |
| `messages:read` | Read authorized conversation lists and message history (raw image bytes stripped) |
| `messages:request` | Create a pending approval request to send a message |
| `messages:send_approved` | Send a message only with an owner-approved, single-use, payload-matched `approvalId` |
| `calls:request` | Create a pending approval request to initiate a voice or video call |
| `calls:initiate_approved` | Dispatch an approved call to the owner's open Voipify browser/app tab |
| `events:read` | Subscribe to the read-only `/ws/sam` real-time event stream |
| `audit:read` | View SAM audit log entries |

## 3. REST API

All endpoints require `Authorization: Bearer vsam_...` (or the owner's JWT where noted).

- `GET /api/sam/status`
- `GET /api/sam/contacts`
- `GET /api/sam/contacts/:username/presence`
- `GET /api/sam/conversations`
- `GET /api/sam/conversations/:username/messages?before=&limit=30`
- `GET /api/sam/calls/status`
- `GET /api/sam/audit?limit=50`
- `GET /api/sam/approvals?status=pending`
- `POST /api/sam/approvals` — `{ action: "send_message" | "initiate_call", targetUsername, body?, callType? }` → returns HTTP `202` `{ status: "approval_required", approval }`
- `POST /api/sam/approvals/:id/decision` — **User JWT ONLY** (`403` for SAM tokens) → `{ decision: "approved" | "denied" }`
- `POST /api/sam/messages/send` — requires `{ to, body, approvalId }` (omitting `approvalId` queues a pending approval and returns `202`)
- `POST /api/sam/calls/initiate` — requires `{ targetUsername, callType, approvalId }` (omitting `approvalId` queues a pending approval and returns `202`; execution dispatches `sam_initiate_call` to the owner's active browser tab so real microphone/camera WebRTC runs client-side)
- `GET/POST /api/sam/tokens`, `DELETE /api/sam/tokens/:id` — **User JWT ONLY**

## 4. Real-Time Event Stream (`/ws/sam`)

Connect to `wss://<host>/ws/sam` and send:

```json
{ "type": "auth", "token": "vsam_..." }
```

Server emits read-only events: `sam_connected`, `incoming_call`, `call_status`, `message_received` (text preview only, no image bytes), `contact_presence` (non-blocked users), and `approval_resolved`. Sending write commands on `/ws/sam` returns `READ_ONLY_STREAM`.

## 5. Python Client SDK

Zero external dependencies (`Python 3.10+` stdlib only): [integrations/sam/voipify_client.py](../integrations/sam/voipify_client.py).

```python
from integrations.sam.voipify_client import VoipifyClient

client = VoipifyClient()  # Reads VOIPIFY_URL and VOIPIFY_SAM_TOKEN
print(client.get_status())
print(client.list_contacts())

# Request approval (never sends silently)
pending = client.request_message("alice", "Are you free for a call?")
approval_id = pending["approval"]["id"]

# After Daniel clicks Approve in Voipify Settings -> SAM Bridge:
result = client.send_approved_message("alice", "Are you free for a call?", approval_id)
```

## 6. MCP Server Adapter (SAM Compatible)

[integrations/sam/voipify_mcp_server.py](../integrations/sam/voipify_mcp_server.py) implements JSON-RPC 2.0 over stdio (`protocolVersion: "2024-11-05"`), matching SAM's existing `tools/mcp/sandbox_fs_server.py` convention with zero extra pip dependencies.

Register it in SAM's MCP registry pointing to:

```text
command: python
args: ["C:\\Users\\Daniel\\internet-calling-app\\integrations\\sam\\voipify_mcp_server.py"]
env: { "VOIPIFY_URL": "https://voipify-calling-app.onrender.com", "VOIPIFY_SAM_TOKEN": "vsam_..." }
```

Exposed tools:
`voipify_status`, `voipify_list_contacts`, `voipify_contact_presence`, `voipify_list_conversations`, `voipify_get_messages`, `voipify_request_message`, `voipify_send_approved_message`, `voipify_request_call`, `voipify_initiate_approved_call`, `voipify_call_status`.
