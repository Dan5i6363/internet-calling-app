"""Unit tests for Voipify Python SDK and JSON-RPC 2.0 MCP server adapter."""

from __future__ import annotations

import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import voipify_mcp_server  # noqa: E402
from voipify_client import VoipifyClient, VoipifyError  # noqa: E402


class _MockVoipifyHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:  # noqa: A002
        return

    def _send_json(self, code: int, payload: dict) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:  # noqa: N802
        auth = self.headers.get("Authorization", "")
        if auth != "Bearer vsam_test_token":
            self._send_json(401, {"error": "Invalid token"})
            return
        if self.path == "/api/sam/status":
            self._send_json(200, {"connected": True, "ownerOnline": True, "unreadCount": 2})
        elif self.path == "/api/sam/contacts":
            self._send_json(200, {"contacts": [{"username": "alice", "online": True}]})
        elif self.path.startswith("/api/sam/contacts/alice/presence"):
            self._send_json(200, {"username": "alice", "online": True, "callState": "idle"})
        elif self.path.startswith("/api/sam/conversations/alice/messages"):
            self._send_json(200, {"peer": "alice", "messages": [{"body": "hello"}]})
        elif self.path == "/api/sam/calls/status":
            self._send_json(200, {"callState": "idle", "recentFailures": []})
        else:
            self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        auth = self.headers.get("Authorization", "")
        if auth != "Bearer vsam_test_token":
            self._send_json(401, {"error": "Invalid token"})
            return
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8") or "{}")
        if self.path == "/api/sam/approvals":
            self._send_json(202, {"status": "approval_required", "approval": {"id": "apr_123", **body}})
        elif self.path == "/api/sam/messages/send":
            if body.get("approvalId") == "apr_123":
                self._send_json(201, {"status": "sent", "message": {"id": "msg_1", "body": body["body"]}})
            else:
                self._send_json(403, {"error": "Approval invalid"})
        elif self.path == "/api/sam/calls/initiate":
            if body.get("approvalId") == "apr_call":
                self._send_json(200, {"status": "dispatched_to_client", "targetUsername": body["targetUsername"]})
            else:
                self._send_json(403, {"error": "Approval invalid"})
        else:
            self._send_json(404, {"error": "Not found"})


class TestVoipifySamIntegration(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.server = HTTPServer(("127.0.0.1", 0), _MockVoipifyHandler)
        cls.port = cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.base_url = f"http://127.0.0.1:{cls.port}"

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()

    def test_client_flow_and_redaction(self) -> None:
        client = VoipifyClient(base_url=self.base_url, token="vsam_test_token")
        self.assertNotIn("vsam_test_token", repr(client))

        status = client.get_status()
        self.assertTrue(status["connected"])
        self.assertEqual(status["unreadCount"], 2)

        contacts = client.list_contacts()
        self.assertEqual(contacts[0]["username"], "alice")

        presence = client.get_contact_presence("alice")
        self.assertTrue(presence["online"])

        msgs = client.get_messages("alice")
        self.assertEqual(msgs["messages"][0]["body"], "hello")

        apr = client.request_message("alice", "Hi!")
        self.assertEqual(apr["status"], "approval_required")

        sent = client.send_approved_message("alice", "Hi!", "apr_123")
        self.assertEqual(sent["status"], "sent")

        with self.assertRaises(ValueError):
            client.send_approved_message("alice", "Silent!", "")

        with self.assertRaises(VoipifyError) as ctx:
            bad = VoipifyClient(base_url=self.base_url, token="vsam_wrong")
            bad.get_status()
        self.assertEqual(ctx.exception.status_code, 401)

    def test_mcp_server_jsonrpc(self) -> None:
        os.environ["VOIPIFY_URL"] = self.base_url
        os.environ["VOIPIFY_SAM_TOKEN"] = "vsam_test_token"

        init_resp = voipify_mcp_server.handle_request({"jsonrpc": "2.0", "id": 1, "method": "initialize"})
        self.assertEqual(init_resp["result"]["protocolVersion"], "2024-11-05")

        list_resp = voipify_mcp_server.handle_request({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        tool_names = [t["name"] for t in list_resp["result"]["tools"]]
        self.assertIn("voipify_status", tool_names)
        self.assertIn("voipify_request_message", tool_names)
        self.assertIn("voipify_initiate_approved_call", tool_names)

        call_resp = voipify_mcp_server.handle_request({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": {"name": "voipify_status", "arguments": {}},
        })
        parsed = json.loads(call_resp["result"]["content"][0]["text"])
        self.assertTrue(parsed["connected"])


if __name__ == "__main__":
    unittest.main()
