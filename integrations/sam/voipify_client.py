"""
Minimal zero-dependency Python client SDK for integrating SAM with Voipify.

License: MIT
Requirements: Python 3.10+ standard library only.
Security:
- Always authenticates with a scoped, revocable `vsam_...` API token.
- Never silently calls or messages users: actions without an approved
  `approval_id` return HTTP 202 `approval_required` and wait for explicit
  human confirmation inside the Voipify app.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class VoipifyError(RuntimeError):
    """Raised when the Voipify API returns an HTTP or network error."""

    def __init__(self, message: str, status_code: int | None = None, payload: Any = None):
        super().__init__(message)
        self.status_code = status_code
        self.payload = payload


class VoipifyClient:
    """HTTP client for Voipify's authenticated SAM API."""

    def __init__(
        self,
        base_url: str | None = None,
        token: str | None = None,
        timeout: float = 15.0,
    ) -> None:
        raw_url = base_url or os.environ.get("VOIPIFY_URL", "http://localhost:3000")
        raw_token = token or os.environ.get("VOIPIFY_SAM_TOKEN", "")
        if not raw_url.startswith(("http://", "https://")):
            raise ValueError("base_url must start with http:// or https://")
        self.base_url = raw_url.rstrip("/")
        self._token = raw_token.strip()
        self.timeout = timeout

    def __repr__(self) -> str:
        masked = "***" if self._token else "<unset>"
        return f"VoipifyClient(base_url={self.base_url!r}, token={masked})"

    def _request(
        self,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
        body: dict[str, Any] | None = None,
    ) -> tuple[int, dict[str, Any]]:
        if not self._token:
            raise VoipifyError("VOIPIFY_SAM_TOKEN is not configured")

        url = f"{self.base_url}{path}"
        if params:
            clean = {k: v for k, v in params.items() if v is not None}
            if clean:
                url = f"{url}?{urllib.parse.urlencode(clean)}"

        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {
            "Authorization": f"Bearer {self._token}",
            "Accept": "application/json",
            "User-Agent": "SAM-Voipify-Client/1.0",
        }
        if data is not None:
            headers["Content-Type"] = "application/json"

        req = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                raw = resp.read().decode("utf-8", errors="replace")
                return resp.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as exc:
            raw = exc.read().decode("utf-8", errors="replace")
            try:
                payload = json.loads(raw) if raw else {}
            except json.JSONDecodeError:
                payload = {"error": raw}
            msg = payload.get("error") or f"HTTP {exc.code}"
            raise VoipifyError(str(msg), status_code=exc.code, payload=payload) from exc
        except urllib.error.URLError as exc:
            raise VoipifyError(f"Network error contacting Voipify: {exc.reason}") from exc

    def get_status(self) -> dict[str, Any]:
        """Check Voipify connection, owner online state, active call, and unread count."""
        _, data = self._request("GET", "/api/sam/status")
        return data

    def list_contacts(self) -> list[dict[str, Any]]:
        """Retrieve permitted (non-blocked) contacts with online presence."""
        _, data = self._request("GET", "/api/sam/contacts")
        return list(data.get("contacts", []))

    def get_contact_presence(self, username: str) -> dict[str, Any]:
        """Check whether a specific permitted contact is online."""
        encoded = urllib.parse.quote(username.strip().lower(), safe="")
        _, data = self._request("GET", f"/api/sam/contacts/{encoded}/presence")
        return data

    def list_conversations(self) -> list[dict[str, Any]]:
        """List conversations belonging to the authenticated Voipify user."""
        _, data = self._request("GET", "/api/sam/conversations")
        return list(data.get("conversations", []))

    def get_messages(
        self,
        peer_username: str,
        before: str | None = None,
        limit: int = 30,
    ) -> dict[str, Any]:
        """Retrieve authorized conversation history with a peer."""
        encoded = urllib.parse.quote(peer_username.strip().lower(), safe="")
        _, data = self._request(
            "GET",
            f"/api/sam/conversations/{encoded}/messages",
            params={"before": before, "limit": limit},
        )
        return data

    def list_approvals(self, status: str | None = None) -> list[dict[str, Any]]:
        """List pending or resolved human-approval requests."""
        _, data = self._request("GET", "/api/sam/approvals", params={"status": status})
        return list(data.get("approvals", []))

    def request_message(self, to: str, body: str) -> dict[str, Any]:
        """Create a pending approval request to send a message (does NOT send yet)."""
        _, data = self._request(
            "POST",
            "/api/sam/approvals",
            body={"action": "send_message", "targetUsername": to, "body": body},
        )
        return data

    def send_approved_message(self, to: str, body: str, approval_id: str) -> dict[str, Any]:
        """Send a message using an explicit user-approved single-use approval_id."""
        if not approval_id or not approval_id.strip():
            raise ValueError("approval_id is required; use request_message() first")
        _, data = self._request(
            "POST",
            "/api/sam/messages/send",
            body={"to": to, "body": body, "approvalId": approval_id.strip()},
        )
        return data

    def request_call(self, target_username: str, call_type: str = "audio") -> dict[str, Any]:
        """Create a pending approval request to place a voice or video call."""
        ctype = "video" if call_type == "video" else "audio"
        _, data = self._request(
            "POST",
            "/api/sam/approvals",
            body={
                "action": "initiate_call",
                "targetUsername": target_username,
                "callType": ctype,
            },
        )
        return data

    def initiate_approved_call(
        self,
        target_username: str,
        approval_id: str,
        call_type: str = "audio",
    ) -> dict[str, Any]:
        """Dispatch an approved call to the owner's live Voipify client."""
        if not approval_id or not approval_id.strip():
            raise ValueError("approval_id is required; use request_call() first")
        ctype = "video" if call_type == "video" else "audio"
        _, data = self._request(
            "POST",
            "/api/sam/calls/initiate",
            body={
                "targetUsername": target_username,
                "callType": ctype,
                "approvalId": approval_id.strip(),
            },
        )
        return data

    def get_call_status(self) -> dict[str, Any]:
        """Report current call state, recent calls, and recent connection failures."""
        _, data = self._request("GET", "/api/sam/calls/status")
        return data

    def get_audit_logs(self, limit: int = 50) -> list[dict[str, Any]]:
        """Retrieve audit log entries for SAM activity."""
        _, data = self._request("GET", "/api/sam/audit", params={"limit": limit})
        return list(data.get("logs", []))

    def ws_events_url(self) -> str:
        """Build the authenticated WebSocket URL for real-time event streaming."""
        ws_base = (
            "wss://" + self.base_url[len("https://") :]
            if self.base_url.startswith("https://")
            else "ws://" + self.base_url[len("http://") :]
        )
        return f"{ws_base}/ws/sam"
