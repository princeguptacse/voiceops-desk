"""Unit and HTTP handler integration tests for VoiceOps Desk."""

from __future__ import annotations

import io
import json
import unittest
from pathlib import Path

from app.config import Settings, is_real_key, load_settings
from app.db import VoiceOpsStore
from app.server import VoiceOpsApplication, make_handler
from app.triage_engine import analyze_transcript, enhance_with_cloud_ai, parse_voice_command


class _FakeSocket:
    """In-memory socket adapter for testing BaseHTTPRequestHandler without TCP ports."""

    def __init__(self, raw_request: bytes) -> None:
        self._rfile = io.BytesIO(raw_request)
        self._wfile = io.BytesIO()

    def makefile(self, mode: str, *args: object, **kwargs: object) -> io.BytesIO:
        return self._rfile if "r" in mode else self._wfile

    def sendall(self, data: bytes) -> None:
        self._wfile.write(data)

    def close(self) -> None:
        pass

    def raw_response(self) -> bytes:
        return self._wfile.getvalue()


class TestVoiceOpsConfigAndTriage(unittest.TestCase):
    def test_starts_without_env_and_detects_placeholders(self) -> None:
        self.assertFalse(is_real_key(""))
        self.assertFalse(is_real_key("your_openai_api_key_here"))
        self.assertTrue(is_real_key("sk-live-abc123456"))

        settings = load_settings(Path("/nonexistent/path/for/test"))
        self.assertEqual(settings.port, 3000)
        status = settings.provider_status()
        self.assertIn(status["openai_key"], ("key not set", "configured"))

    def test_p1_checkout_triage(self) -> None:
        res = analyze_transcript(
            "Checkout API is returning 502 errors for 45% of UPI payments in Mumbai, 600 customers affected.",
            caller="Neha S.",
        )
        self.assertEqual(res["severity"], "P1")
        self.assertEqual(res["sla_minutes"], 15)
        self.assertEqual(res["category"], "Payments & Checkout")
        self.assertEqual(res["team"], "Payments")
        self.assertIn("HTTP 502", res["signals"])
        self.assertTrue(len(res["runbook_steps"]) >= 3)

    def test_voice_commands(self) -> None:
        self.assertEqual(parse_voice_command("Escalate to P1")["updates"]["severity"], "P1")
        self.assertEqual(parse_voice_command("Assign to payments")["updates"]["team"], "Payments")
        self.assertEqual(parse_voice_command("Resolve ticket")["updates"]["status"], "Resolved")
        self.assertEqual(parse_voice_command("Read summary")["action"], "read_summary")

    def test_cloud_ai_returns_key_not_set_gracefully(self) -> None:
        cfg = Settings(
            host="127.0.0.1",
            port=3000,
            db_path=":memory:",
            openai_api_key="",
            gemini_api_key="your_gemini_api_key_here",
            deepgram_api_key="",
            elevenlabs_api_key="",
        )
        sample = {
            "id": "VO-9999",
            "severity": "P2",
            "title": "Latency spike",
            "service": "Edge API Gateway",
            "team": "SRE / Infra",
            "category": "Infrastructure & Latency",
            "sla_minutes": 60,
            "signals": ["HTTP 504"],
            "transcript": "Gateway timeout 504 on EU edge.",
        }
        out = enhance_with_cloud_ai(sample, cfg)
        self.assertFalse(out["key_set"])
        self.assertEqual(out["status"], "key not set")
        self.assertIn("key not set", out["message"].lower())
        self.assertTrue(len(out["analysis"]) > 20)


class TestVoiceOpsHTTPHandler(unittest.TestCase):
    def setUp(self) -> None:
        self.settings = Settings(
            host="127.0.0.1",
            port=3000,
            db_path=":memory:",
            openai_api_key="",
            gemini_api_key="",
            deepgram_api_key="",
            elevenlabs_api_key="",
        )
        self.store = VoiceOpsStore(":memory:")
        self.app_state = VoiceOpsApplication(self.settings, self.store)
        self.handler_cls = make_handler(self.app_state)

    def _dispatch(self, method: str, path: str, body: dict | None = None) -> tuple[int, str]:
        payload = json.dumps(body).encode("utf-8") if body is not None else b""
        headers = f"{method} {path} HTTP/1.1\r\nHost: localhost:3000\r\n"
        if body is not None:
            headers += f"Content-Type: application/json\r\nContent-Length: {len(payload)}\r\n"
        headers += "\r\n"
        sock = _FakeSocket(headers.encode("utf-8") + payload)

        handler = self.handler_cls.__new__(self.handler_cls)
        handler.rfile = sock.makefile("rb")
        handler.wfile = sock.makefile("wb")
        handler.client_address = ("127.0.0.1", 55555)
        handler.server = type("DummyServer", (), {"server_name": "localhost", "server_port": 3000})()
        handler.request = sock
        handler.requestline = ""
        handler.command = ""
        handler.path = ""
        handler.request_version = "HTTP/1.1"
        handler.close_connection = True
        handler.log_message = lambda *args, **kwargs: None  # type: ignore[method-assign]
        handler.handle_one_request()

        raw = sock.raw_response().decode("utf-8", errors="replace")
        head, _, resp_body = raw.partition("\r\n\r\n")
        status_code = int(head.splitlines()[0].split()[1])
        return status_code, resp_body

    def test_index_serves_app_ui(self) -> None:
        status, html = self._dispatch("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("VoiceOps", html)
        self.assertIn("Live Call Desk", html)

    def test_health_and_full_ticket_flow(self) -> None:
        status, raw = self._dispatch("GET", "/api/health")
        self.assertEqual(status, 200)
        health = json.loads(raw)
        self.assertEqual(health["status"], "ok")
        self.assertEqual(health["providers"]["openai_key"], "key not set")

        status, created_raw = self._dispatch(
            "POST",
            "/api/intake",
            {
                "caller": "Test Ops",
                "transcript": "Auth Gateway has an SSO login loop with 401 errors for 50 users.",
            },
        )
        self.assertEqual(status, 201)
        created = json.loads(created_raw)["ticket"]
        tid = created["id"]
        self.assertEqual(created["category"], "Auth & Access")

        status, cmd_raw = self._dispatch("POST", f"/api/tickets/{tid}/command", {"command": "Escalate to P1"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(cmd_raw)["ticket"]["severity"], "P1")

        status, ai_raw = self._dispatch("POST", f"/api/tickets/{tid}/ai-enhance", {})
        self.assertEqual(status, 200)
        ai_data = json.loads(ai_raw)
        self.assertFalse(ai_data["key_set"])
        self.assertEqual(ai_data["status"], "key not set")

        status, md_report = self._dispatch("GET", f"/api/tickets/{tid}/report")
        self.assertEqual(status, 200)
        self.assertIn(f"# Incident Report: {tid}", md_report)
        self.assertIn("Mitigation Runbook", md_report)

    def test_vercel_handler_rewrite_normalization(self) -> None:
        from api.index import handler as vercel_handler

        sock = _FakeSocket(b"GET /api/index?__path=/api/tickets&severity=P1 HTTP/1.1\r\nHost: x\r\n\r\n")
        h = vercel_handler.__new__(vercel_handler)
        h.rfile = sock.makefile("rb")
        h.wfile = sock.makefile("wb")
        h.client_address = ("127.0.0.1", 0)
        h.server = type("DummyServer", (), {"server_name": "vercel", "server_port": 443})()
        h.request = sock
        h.requestline = ""
        h.command = ""
        h.path = ""
        h.request_version = "HTTP/1.1"
        h.close_connection = True
        h.log_message = lambda *args, **kwargs: None  # type: ignore[method-assign]
        h.handle_one_request()

        raw = sock.raw_response().decode("utf-8", errors="replace")
        head, _, resp_body = raw.partition("\r\n\r\n")
        self.assertEqual(int(head.splitlines()[0].split()[1]), 200)
        data = json.loads(resp_body)
        self.assertTrue(all(t["severity"] == "P1" for t in data["tickets"]))


if __name__ == "__main__":
    unittest.main()
