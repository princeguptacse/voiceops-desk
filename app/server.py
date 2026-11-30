"""Multi-threaded HTTP server for VoiceOps Desk UI and REST API."""

from __future__ import annotations

from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
from pathlib import Path
import sys
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

from app.config import Settings, load_settings
from app.db import VoiceOpsStore
from app.triage_engine import analyze_transcript, enhance_with_cloud_ai, parse_voice_command

STATIC_DIR = Path(__file__).resolve().parent / "static"


class VoiceOpsApplication:
    """Shared application state injected into HTTP handlers."""

    def __init__(self, settings: Settings, store: VoiceOpsStore) -> None:
        self.settings = settings
        self.store = store


def make_handler(app_state: VoiceOpsApplication) -> type[BaseHTTPRequestHandler]:
    """Build an HTTP handler bound to the provided application state."""

    class VoiceOpsHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            client = getattr(self, "client_address", ("client", 0))[0]
            sys.stdout.write(f"[VoiceOps] {client} - {format % args}\n")
            sys.stdout.flush()

        def _send_json(self, status: int, payload: dict[str, Any]) -> None:
            body = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(body)

        def _send_file(self, file_path: Path) -> None:
            if not file_path.is_file():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "File not found"})
                return
            mime_type, _ = mimetypes.guess_type(str(file_path))
            content = file_path.read_bytes()
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", f"{mime_type or 'application/octet-stream'}; charset=utf-8")
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Connection", "close")
            self.end_headers()
            self.wfile.write(content)

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

        def do_GET(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path

            if path == "/" or path == "/index.html":
                self._send_file(STATIC_DIR / "index.html")
                return

            if path == "/favicon.ico":
                self.send_response(HTTPStatus.NO_CONTENT)
                self.end_headers()
                return

            if path.startswith("/static/"):
                rel = unquote(path[len("/static/") :])
                candidate = (STATIC_DIR / rel).resolve()
                if STATIC_DIR.resolve() not in candidate.parents:
                    self._send_json(HTTPStatus.FORBIDDEN, {"error": "Invalid static path"})
                    return
                self._send_file(candidate)
                return

            if path == "/api/health":
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "status": "ok",
                        "service": "VoiceOps Desk",
                        "providers": app_state.settings.provider_status(),
                        "metrics": app_state.store.metrics(),
                    },
                )
                return

            if path == "/api/tickets":
                qs = parse_qs(parsed.query)
                severity = qs.get("severity", [""])[0]
                status = qs.get("status", [""])[0]
                query = qs.get("q", [""])[0]
                tickets = app_state.store.list_tickets(severity=severity, status=status, query=query)
                self._send_json(
                    HTTPStatus.OK,
                    {
                        "tickets": tickets,
                        "metrics": app_state.store.metrics(),
                    },
                )
                return

            if path.startswith("/api/tickets/") and path.endswith("/report"):
                ticket_id = unquote(path[len("/api/tickets/") : -len("/report")]).strip("/")
                ticket = app_state.store.get_ticket(ticket_id)
                if not ticket:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Ticket {ticket_id} not found"})
                    return
                runbook_md = "\n".join(
                    f"- [{'x' if s.get('done') else ' '}] {s.get('label', '')}"
                    for s in ticket.get("runbook_steps", [])
                )
                signals_md = ", ".join(ticket.get("signals", []))
                summary_md = "\n".join(f"- {b}" for b in ticket.get("summary_bullets", []))
                report = (
                    f"# Incident Report: {ticket['id']} — {ticket['title']}\n\n"
                    f"- **Severity:** {ticket['severity']} ({ticket['sla_minutes']}m SLA)\n"
                    f"- **Status:** {ticket['status']}\n"
                    f"- **Service:** {ticket['service']} ({ticket['category']})\n"
                    f"- **Owning Team:** {ticket['team']}\n"
                    f"- **Caller:** {ticket['caller']}\n"
                    f"- **Detected Signals:** {signals_md}\n\n"
                    f"## Call Summary\n{summary_md}\n\n"
                    f"## Mitigation Runbook\n{runbook_md}\n\n"
                    f"## Raw Transcript\n> {ticket['transcript']}\n"
                ).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/markdown; charset=utf-8")
                self.send_header("Content-Disposition", f'attachment; filename="{ticket_id}-report.md"')
                self.send_header("Content-Length", str(len(report)))
                self.end_headers()
                self.wfile.write(report)
                return

            if path.startswith("/api/tickets/"):
                ticket_id = unquote(path[len("/api/tickets/") :]).strip("/")
                ticket = app_state.store.get_ticket(ticket_id)
                if not ticket:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Ticket {ticket_id} not found"})
                    return
                self._send_json(HTTPStatus.OK, {"ticket": ticket})
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

        def do_POST(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path

            try:
                body = self._read_json_body()
            except (json.JSONDecodeError, ValueError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            if path == "/api/intake":
                transcript = str(body.get("transcript", "")).strip()
                caller = str(body.get("caller", "Inbound Voice Caller")).strip() or "Inbound Voice Caller"
                if not transcript:
                    self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Transcript cannot be empty"})
                    return
                triage = analyze_transcript(transcript, caller=caller)
                ticket = app_state.store.create_ticket(transcript=transcript, caller=caller, triage=triage)
                self._send_json(
                    HTTPStatus.CREATED,
                    {
                        "ticket": ticket,
                        "metrics": app_state.store.metrics(),
                    },
                )
                return

            if path.startswith("/api/tickets/") and path.endswith("/command"):
                ticket_id = path[len("/api/tickets/") : -len("/command")].strip("/")
                ticket = app_state.store.get_ticket(ticket_id)
                if not ticket:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Ticket {ticket_id} not found"})
                    return

                command_text = str(body.get("command", "")).strip()
                parsed_cmd = parse_voice_command(command_text)
                action = parsed_cmd["action"]

                if action == "update_ticket":
                    ticket = app_state.store.update_ticket(
                        ticket_id,
                        parsed_cmd["updates"],
                        actor="Voice Command",
                    )
                elif action == "append_note":
                    ticket = app_state.store.add_note(ticket_id, parsed_cmd["note"], actor="Voice Command")

                self._send_json(
                    HTTPStatus.OK,
                    {
                        "action": action,
                        "message": parsed_cmd["message"],
                        "spoken_text": ticket["spoken_brief"] if action == "read_summary" else parsed_cmd["message"],
                        "ticket": ticket,
                        "metrics": app_state.store.metrics(),
                    },
                )
                return

            if path.startswith("/api/tickets/") and path.endswith("/ai-enhance"):
                ticket_id = path[len("/api/tickets/") : -len("/ai-enhance")].strip("/")
                ticket = app_state.store.get_ticket(ticket_id)
                if not ticket:
                    self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Ticket {ticket_id} not found"})
                    return

                result = enhance_with_cloud_ai(ticket, app_state.settings)
                updated = app_state.store.update_ticket(
                    ticket_id,
                    {"ai_analysis": result["analysis"]},
                    actor=f"AI ({result['provider']})",
                )
                self._send_json(
                    HTTPStatus.OK,
                    {
                        **result,
                        "ticket": updated,
                    },
                )
                return

            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})

        def do_PATCH(self) -> None:  # noqa: N802
            parsed = urlparse(self.path)
            path = parsed.path
            if not path.startswith("/api/tickets/"):
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found"})
                return

            ticket_id = unquote(path[len("/api/tickets/") :]).strip("/")
            try:
                body = self._read_json_body()
            except (json.JSONDecodeError, ValueError):
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": "Invalid JSON body"})
                return

            updated = app_state.store.update_ticket(ticket_id, body, actor="Desk Operator")
            if not updated:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": f"Ticket {ticket_id} not found"})
                return
            self._send_json(
                HTTPStatus.OK,
                {
                    "ticket": updated,
                    "metrics": app_state.store.metrics(),
                },
            )

    return VoiceOpsHandler


class ReusableThreadingHTTPServer(ThreadingHTTPServer):
    """ThreadingHTTPServer with immediate socket reuse for clean restarts."""

    allow_reuse_address = True


def create_server(settings: Settings | None = None) -> tuple[ThreadingHTTPServer, VoiceOpsApplication]:
    """Instantiate the VoiceOps HTTP server without starting the loop."""
    cfg = settings or load_settings()
    store = VoiceOpsStore(cfg.db_path)
    app_state = VoiceOpsApplication(cfg, store)
    server = ReusableThreadingHTTPServer((cfg.host, cfg.port), make_handler(app_state))
    return server, app_state


def main() -> None:
    settings = load_settings()
    server, _ = create_server(settings)
    print(f"VoiceOps Desk listening on http://{settings.host}:{settings.port}")
    print(f"Provider status: {json.dumps(settings.provider_status())}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down VoiceOps Desk...")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
