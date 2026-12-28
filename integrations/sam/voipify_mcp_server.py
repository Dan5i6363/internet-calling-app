"""
Voipify MCP Server Adapter for SAM (JSON-RPC 2.0 over stdio).

Matches SAM's existing MCP convention (`tools/mcp/sandbox_fs_server.py`):
- Protocol version: 2024-11-05
- Zero external dependencies (Python stdlib only)
- Reads ONLY `VOIPIFY_URL` and `VOIPIFY_SAM_TOKEN` from environment
- Never imports SAM internals and never allows silent calling/messaging:
  write actions require explicit user approval in Voipify.
"""

from __future__ import annotations

import json
import sys
from typing import Any

try:
    from voipify_client import VoipifyClient, VoipifyError
except ImportError:
    from .voipify_client import VoipifyClient, VoipifyError


def _text_result(payload: Any, is_error: bool = False) -> dict[str, Any]:
    text = payload if isinstance(payload, str) else json.dumps(payload, indent=2)
    out: dict[str, Any] = {"content": [{"type": "text", "text": text}]}
    if is_error:
        out["isError"] = True
    return out


def _client() -> VoipifyClient:
    return VoipifyClient()


TOOLS: dict[str, dict[str, Any]] = {
    "voipify_status": {
        "handler": lambda args: _client().get_status(),
        "schema": {
            "name": "voipify_status",
            "description": "Check Voipify connection status, owner presence, active call state, and unread count.",
            "inputSchema": {"type": "object", "properties": {}},
        },
    },
    "voipify_list_contacts": {
        "handler": lambda args: {"contacts": _client().list_contacts()},
        "schema": {
            "name": "voipify_list_contacts",
            "description": "List the user's permitted Voipify contacts with online status and last seen.",
            "inputSchema": {"type": "object", "properties": {}},
        },
    },
    "voipify_contact_presence": {
        "handler": lambda args: _client().get_contact_presence(str(args.get("username", ""))),
        "schema": {
            "name": "voipify_contact_presence",
            "description": "Check whether a specific permitted contact is online.",
            "inputSchema": {
                "type": "object",
                "properties": {"username": {"type": "string", "description": "Contact username."}},
                "required": ["username"],
            },
        },
    },
    "voipify_list_conversations": {
        "handler": lambda args: {"conversations": _client().list_conversations()},
        "schema": {
            "name": "voipify_list_conversations",
            "description": "List authorized Voipify conversations and unread counts.",
            "inputSchema": {"type": "object", "properties": {}},
        },
    },
    "voipify_get_messages": {
        "handler": lambda args: _client().get_messages(
            peer_username=str(args.get("peer_username", "")),
            before=args.get("before"),
            limit=int(args.get("limit", 30)),
        ),
        "schema": {
            "name": "voipify_get_messages",
            "description": "Read authorized message history with a Voipify contact.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "peer_username": {"type": "string"},
                    "before": {"type": "string", "description": "Optional ISO timestamp cursor."},
                    "limit": {"type": "integer", "default": 30},
                },
                "required": ["peer_username"],
            },
        },
    },
    "voipify_request_message": {
        "handler": lambda args: _client().request_message(
            to=str(args.get("to", "")),
            body=str(args.get("body", "")),
        ),
        "schema": {
            "name": "voipify_request_message",
            "description": "Request explicit user approval in Voipify to send a message. Does NOT send immediately.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "to": {"type": "string"},
                    "body": {"type": "string"},
                },
                "required": ["to", "body"],
            },
        },
    },
    "voipify_send_approved_message": {
        "handler": lambda args: _client().send_approved_message(
            to=str(args.get("to", "")),
            body=str(args.get("body", "")),
            approval_id=str(args.get("approval_id", "")),
        ),
        "schema": {
            "name": "voipify_send_approved_message",
            "description": "Send a message only after the user explicitly approved the matching approval_id in Voipify.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "to": {"type": "string"},
                    "body": {"type": "string"},
                    "approval_id": {"type": "string"},
                },
                "required": ["to", "body", "approval_id"],
            },
        },
    },
    "voipify_request_call": {
        "handler": lambda args: _client().request_call(
            target_username=str(args.get("target_username", "")),
            call_type=str(args.get("call_type", "audio")),
        ),
        "schema": {
            "name": "voipify_request_call",
            "description": "Request explicit user approval in Voipify to initiate a voice or video call.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "target_username": {"type": "string"},
                    "call_type": {"type": "string", "enum": ["audio", "video"], "default": "audio"},
                },
                "required": ["target_username"],
            },
        },
    },
    "voipify_initiate_approved_call": {
        "handler": lambda args: _client().initiate_approved_call(
            target_username=str(args.get("target_username", "")),
            approval_id=str(args.get("approval_id", "")),
            call_type=str(args.get("call_type", "audio")),
        ),
        "schema": {
            "name": "voipify_initiate_approved_call",
            "description": "Dispatch a user-approved voice or video call to the owner's live Voipify app.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "target_username": {"type": "string"},
                    "approval_id": {"type": "string"},
                    "call_type": {"type": "string", "enum": ["audio", "video"], "default": "audio"},
                },
                "required": ["target_username", "approval_id"],
            },
        },
    },
    "voipify_call_status": {
        "handler": lambda args: _client().get_call_status(),
        "schema": {
            "name": "voipify_call_status",
            "description": "Report current call status, recent calls, and recent connection failures.",
            "inputSchema": {"type": "object", "properties": {}},
        },
    },
}


def handle_request(request: dict[str, Any]) -> dict[str, Any] | None:
    method = request.get("method", "")
    request_id = request.get("id")
    params = request.get("params") or {}

    if request_id is None:
        return None

    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {}},
                "serverInfo": {
                    "name": "voipify-sam-mcp-server",
                    "version": "1.0.0",
                },
            },
        }

    if method == "tools/list":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {"tools": [t["schema"] for t in TOOLS.values()]},
        }

    if method == "tools/call":
        tool_name = params.get("name", "")
        arguments = params.get("arguments") or {}
        if tool_name not in TOOLS:
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "error": {"code": -32601, "message": f"Unknown tool: {tool_name}"},
            }
        try:
            data = TOOLS[tool_name]["handler"](arguments)
            return {"jsonrpc": "2.0", "id": request_id, "result": _text_result(data)}
        except (VoipifyError, ValueError) as exc:
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "result": _text_result(f"Error: {exc}", is_error=True),
            }
        except Exception as exc:
            return {
                "jsonrpc": "2.0",
                "id": request_id,
                "result": _text_result(f"Unexpected error: {exc}", is_error=True),
            }

    if method == "shutdown":
        return {"jsonrpc": "2.0", "id": request_id, "result": {}}

    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"Method not found: {method}"},
    }


def main() -> None:
    for line in sys.stdin.buffer:
        line = line.strip()
        if not line:
            continue
        try:
            request = json.loads(line.decode("utf-8"))
        except json.JSONDecodeError:
            err = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "Parse error"}}
            sys.stdout.buffer.write((json.dumps(err) + "\n").encode("utf-8"))
            sys.stdout.buffer.flush()
            continue

        response = handle_request(request)
        if response is not None:
            sys.stdout.buffer.write((json.dumps(response) + "\n").encode("utf-8"))
            sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
