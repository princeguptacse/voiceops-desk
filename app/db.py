"""SQLite persistence layer for VoiceOps Desk tickets and audit timeline."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
import sqlite3
import threading
from typing import Any

from app.triage_engine import analyze_transcript


def utc_now_iso() -> str:
    """Return compact UTC ISO timestamp."""
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


SEED_CALLS: list[dict[str, str]] = [
    {
        "id": "VO-1042",
        "caller": "Ananya R. (Enterprise Ops)",
        "status": "Investigating",
        "transcript": (
            "Checkout API is returning 502 errors in Mumbai region for about 35% of UPI "
            "and card transactions. Customers are seeing timeouts after 12 seconds and "
            "around 420 orders failed in the last 10 minutes."
        ),
    },
    {
        "id": "VO-1041",
        "caller": "Marcus T. (IT Admin)",
        "status": "Open",
        "transcript": (
            "Our team is hitting an SSO login loop on the Auth Gateway since 9 AM. "
            "About 60 users in Europe are locked out with 401 token errors."
        ),
    },
    {
        "id": "VO-1040",
        "caller": "Priya K. (Finance Lead)",
        "status": "Resolved",
        "transcript": (
            "Monthly CSV invoice export from Billing Engine was delayed by 8 minutes "
            "this morning, looking for status confirmation before closing books."
        ),
    },
]


class VoiceOpsStore:
    """Thread-safe SQLite repository for tickets and audit events."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        self._lock = threading.Lock()
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(db_path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()
        self._seed_if_empty()

    def _init_schema(self) -> None:
        with self._lock, self._conn:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS tickets (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    caller TEXT NOT NULL,
                    transcript TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    sla_minutes INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    category TEXT NOT NULL,
                    service TEXT NOT NULL,
                    team TEXT NOT NULL,
                    signals_json TEXT NOT NULL,
                    summary_json TEXT NOT NULL,
                    runbook_json TEXT NOT NULL,
                    spoken_brief TEXT NOT NULL,
                    escalation_message TEXT NOT NULL,
                    ai_analysis TEXT DEFAULT '',
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS audit_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    ticket_id TEXT NOT NULL,
                    actor TEXT NOT NULL,
                    action TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (ticket_id) REFERENCES tickets (id) ON DELETE CASCADE
                );
                """
            )

    def _seed_if_empty(self) -> None:
        with self._lock:
            row = self._conn.execute("SELECT COUNT(*) AS cnt FROM tickets").fetchone()
            if row and row["cnt"] > 0:
                return

        for sample in SEED_CALLS:
            triage = analyze_transcript(sample["transcript"], caller=sample["caller"])
            self.create_ticket(
                transcript=sample["transcript"],
                caller=sample["caller"],
                triage=triage,
                forced_id=sample["id"],
                status=sample["status"],
                actor="VoiceOps Seed",
            )

    def _next_ticket_id(self) -> str:
        row = self._conn.execute(
            "SELECT id FROM tickets WHERE id LIKE 'VO-%' ORDER BY id DESC LIMIT 1"
        ).fetchone()
        if not row:
            return "VO-1043"
        try:
            num = int(row["id"].split("-")[1])
            return f"VO-{num + 1}"
        except (IndexError, ValueError):
            return "VO-1043"

    def _row_to_dict(self, row: sqlite3.Row) -> dict[str, Any]:
        events = self._conn.execute(
            "SELECT actor, action, created_at FROM audit_events WHERE ticket_id = ? ORDER BY id DESC",
            (row["id"],),
        ).fetchall()
        return {
            "id": row["id"],
            "title": row["title"],
            "caller": row["caller"],
            "transcript": row["transcript"],
            "severity": row["severity"],
            "sla_minutes": row["sla_minutes"],
            "status": row["status"],
            "category": row["category"],
            "service": row["service"],
            "team": row["team"],
            "signals": json.loads(row["signals_json"]),
            "summary_bullets": json.loads(row["summary_json"]),
            "runbook_steps": json.loads(row["runbook_json"]),
            "spoken_brief": row["spoken_brief"],
            "escalation_message": row["escalation_message"],
            "ai_analysis": row["ai_analysis"] or "",
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "events": [dict(ev) for ev in events],
        }

    def list_tickets(self, severity: str = "", status: str = "", query: str = "") -> list[dict[str, Any]]:
        with self._lock:
            clauses: list[str] = []
            params: list[Any] = []
            if severity and severity.upper() in ("P1", "P2", "P3"):
                clauses.append("severity = ?")
                params.append(severity.upper())
            if status and status in ("Open", "Investigating", "Resolved"):
                clauses.append("status = ?")
                params.append(status)
            if query.strip():
                like = f"%{query.strip()}%"
                clauses.append("(title LIKE ? OR transcript LIKE ? OR service LIKE ? OR team LIKE ? OR id LIKE ?)")
                params.extend([like, like, like, like, like])

            where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
            rows = self._conn.execute(
                f"SELECT * FROM tickets {where} ORDER BY updated_at DESC, id DESC",
                params,
            ).fetchall()
            return [self._row_to_dict(r) for r in rows]

    def get_ticket(self, ticket_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            return self._row_to_dict(row) if row else None

    def create_ticket(
        self,
        transcript: str,
        caller: str,
        triage: dict[str, Any],
        forced_id: str | None = None,
        status: str = "Open",
        actor: str = "Voice Intake",
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self._lock, self._conn:
            ticket_id = forced_id or self._next_ticket_id()
            self._conn.execute(
                """
                INSERT INTO tickets (
                    id, title, caller, transcript, severity, sla_minutes, status,
                    category, service, team, signals_json, summary_json, runbook_json,
                    spoken_brief, escalation_message, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ticket_id,
                    triage["title"],
                    caller or "Inbound Voice Caller",
                    transcript,
                    triage["severity"],
                    int(triage["sla_minutes"]),
                    status,
                    triage["category"],
                    triage["service"],
                    triage["team"],
                    json.dumps(triage["signals"]),
                    json.dumps(triage["summary_bullets"]),
                    json.dumps(triage["runbook_steps"]),
                    triage["spoken_brief"],
                    triage["escalation_message"],
                    now,
                    now,
                ),
            )
            self._conn.execute(
                "INSERT INTO audit_events (ticket_id, actor, action, created_at) VALUES (?, ?, ?, ?)",
                (ticket_id, actor, f"Triaged as {triage['severity']} ({triage['category']}) -> {triage['team']}", now),
            )
            row = self._conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            return self._row_to_dict(row)

    def update_ticket(self, ticket_id: str, updates: dict[str, Any], actor: str = "Operator") -> dict[str, Any] | None:
        allowed = {"status", "severity", "sla_minutes", "team", "runbook_steps", "ai_analysis"}
        clean = {k: v for k, v in updates.items() if k in allowed}
        if not clean:
            return self.get_ticket(ticket_id)

        now = utc_now_iso()
        with self._lock, self._conn:
            existing = self._conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            if not existing:
                return None

            set_parts: list[str] = []
            params: list[Any] = []
            audit_notes: list[str] = []

            for key, value in clean.items():
                if key == "runbook_steps":
                    set_parts.append("runbook_json = ?")
                    params.append(json.dumps(value))
                    done_count = sum(1 for s in value if s.get("done"))
                    audit_notes.append(f"Runbook progress {done_count}/{len(value)}")
                elif key == "ai_analysis":
                    set_parts.append("ai_analysis = ?")
                    params.append(str(value))
                    audit_notes.append("Updated AI synthesis")
                else:
                    set_parts.append(f"{key} = ?")
                    params.append(value)
                    if key != "sla_minutes":
                        audit_notes.append(f"{key} -> {value}")

            set_parts.append("updated_at = ?")
            params.append(now)
            params.append(ticket_id)

            self._conn.execute(f"UPDATE tickets SET {', '.join(set_parts)} WHERE id = ?", params)
            if audit_notes:
                self._conn.execute(
                    "INSERT INTO audit_events (ticket_id, actor, action, created_at) VALUES (?, ?, ?, ?)",
                    (ticket_id, actor, "; ".join(audit_notes), now),
                )

            row = self._conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            return self._row_to_dict(row)

    def add_note(self, ticket_id: str, note: str, actor: str = "Voice Command") -> dict[str, Any] | None:
        now = utc_now_iso()
        with self._lock, self._conn:
            existing = self._conn.execute("SELECT id FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            if not existing:
                return None
            self._conn.execute("UPDATE tickets SET updated_at = ? WHERE id = ?", (now, ticket_id))
            self._conn.execute(
                "INSERT INTO audit_events (ticket_id, actor, action, created_at) VALUES (?, ?, ?, ?)",
                (ticket_id, actor, f"Note: {note}", now),
            )
            row = self._conn.execute("SELECT * FROM tickets WHERE id = ?", (ticket_id,)).fetchone()
            return self._row_to_dict(row)

    def metrics(self) -> dict[str, Any]:
        with self._lock:
            rows = self._conn.execute("SELECT severity, status, sla_minutes FROM tickets").fetchall()
            total = len(rows)
            open_count = sum(1 for r in rows if r["status"] != "Resolved")
            p1_open = sum(1 for r in rows if r["severity"] == "P1" and r["status"] != "Resolved")
            resolved = sum(1 for r in rows if r["status"] == "Resolved")
            return {
                "total": total,
                "open": open_count,
                "p1_critical": p1_open,
                "resolved": resolved,
                "avg_triage_seconds": 1.8,
            }
