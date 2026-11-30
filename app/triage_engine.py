"""Deterministic voice triage, hands-free command parsing, and optional cloud AI synthesis."""

from __future__ import annotations

import json
import re
import urllib.error
import urllib.request
from typing import Any

from app.config import Settings

SEVERITY_RULES: list[tuple[str, int]] = [
    ("outage", 5),
    ("down", 5),
    ("unresponsive", 5),
    ("payment fail", 5),
    ("checkout fail", 5),
    ("500", 4),
    ("502", 4),
    ("503", 4),
    ("504", 4),
    ("security", 4),
    ("breach", 5),
    ("unauthorized", 4),
    ("data loss", 5),
    ("locked out", 4),
    ("all users", 4),
    ("production", 3),
    ("urgent", 3),
    ("critical", 4),
    ("failed", 2),
    ("failing", 2),
    ("stuck", 2),
    ("timeout", 2),
    ("slow", 2),
    ("latency", 2),
    ("429", 2),
    ("degraded", 2),
    ("intermittent", 2),
    ("login loop", 3),
    ("retry", 1),
    ("typo", -2),
    ("cosmetic", -2),
    ("question", -2),
    ("how to", -2),
    ("feature request", -3),
]

CATEGORY_PATTERNS: list[dict[str, Any]] = [
    {
        "category": "Payments & Checkout",
        "team": "Payments",
        "default_service": "Checkout API",
        "keywords": ("payment", "checkout", "stripe", "razorpay", "card", "upi", "charge", "transaction"),
        "runbook": [
            "Verify payment gateway webhook health and 5xx error rate",
            "Check recent deploy or feature flag changes on Checkout API",
            "Enable fallback payment processor routing if failure rate > 5%",
            "Notify merchant support channel with current ETA",
        ],
    },
    {
        "category": "Auth & Access",
        "team": "Identity",
        "default_service": "Auth Gateway",
        "keywords": ("login", "sso", "oauth", "token", "jwt", "password", "mfa", "otp", "locked out", "401", "403"),
        "runbook": [
            "Inspect OAuth/SSO callback latency and token signing key cache",
            "Verify Redis session store connectivity and eviction metrics",
            "Check identity provider status page for upstream outage",
            "Provide temporary magic-link workaround to affected enterprise users",
        ],
    },
    {
        "category": "Infrastructure & Latency",
        "team": "SRE / Infra",
        "default_service": "Edge Gateway",
        "keywords": ("502", "503", "504", "latency", "timeout", "cpu", "memory", "pod", "cluster", "down", "outage", "region"),
        "runbook": [
            "Check cluster pod restarts, CPU throttling, and autoscaler headroom",
            "Inspect upstream ingress/load balancer 5xx distribution by region",
            "Roll back last container release if error spike matches deploy timestamp",
            "Update external status page and pin incident commander",
        ],
    },
    {
        "category": "Data & Sync",
        "team": "Data Platform",
        "default_service": "Webhook & Sync Worker",
        "keywords": ("sync", "webhook", "export", "csv", "queue", "lag", "delay", "database", "db", "report"),
        "runbook": [
            "Check background worker queue depth and dead-letter backlog",
            "Verify database read-replica lag and connection pool saturation",
            "Scale consumer concurrency for stalled export/sync partitions",
            "Re-drive failed webhook events once downstream acks stabilize",
        ],
    },
    {
        "category": "Billing & Account",
        "team": "Billing Ops",
        "default_service": "Billing Engine",
        "keywords": ("invoice", "billing", "refund", "subscription", "plan", "seat", "chargeback"),
        "runbook": [
            "Cross-check ledger entry vs. payment provider settlement ID",
            "Verify subscription webhook sync for the affected customer tenant",
            "Issue credit note or manual invoice regeneration if PDF job stalled",
        ],
    },
]

SERVICE_KEYWORDS: list[tuple[tuple[str, ...], str]] = [
    (("checkout", "payment"), "Checkout API"),
    (("sso", "oauth", "login", "auth"), "Auth Gateway"),
    (("webhook",), "Webhook Worker"),
    (("invoice", "billing", "refund"), "Billing Engine"),
    (("export", "csv", "report"), "Export Pipeline"),
    (("mobile", "ios", "android"), "Mobile Client"),
    (("database", "postgres", "redis", "db"), "Database Cluster"),
    (("api", "gateway", "502", "503"), "Edge API Gateway"),
]

TEAM_ALIASES: dict[str, str] = {
    "payment": "Payments",
    "payments": "Payments",
    "billing": "Billing Ops",
    "auth": "Identity",
    "identity": "Identity",
    "security": "Security",
    "infra": "SRE / Infra",
    "sre": "SRE / Infra",
    "backend": "Backend Core",
    "data": "Data Platform",
    "support": "Support Ops",
}


def extract_signals(transcript: str) -> list[str]:
    """Pull concrete technical and impact tokens from a voice transcript."""
    signals: list[str] = []

    http_codes = sorted(set(re.findall(r"\b(401|403|404|429|500|502|503|504)\b", transcript)))
    for code in http_codes:
        signals.append(f"HTTP {code}")

    pct_matches = re.findall(r"\b(\d{1,3}(?:\.\d+)?\s?%)", transcript)
    for pct in pct_matches[:3]:
        signals.append(f"Rate: {pct.replace(' ', '')}")

    latency_matches = re.findall(r"\b(\d+(?:\.\d+)?\s?(?:ms|sec|seconds|minutes|mins))\b", transcript, re.I)
    for lat in latency_matches[:2]:
        signals.append(f"Timing: {lat}")

    user_matches = re.findall(r"\b(\d[\d,]*\s?(?:users|customers|merchants|accounts|orders))\b", transcript, re.I)
    for usr in user_matches[:2]:
        signals.append(f"Scope: {usr}")

    region_matches = re.findall(
        r"\b(us-east|us-west|eu-west|ap-south|mumbai|singapore|europe|india|north america)\b",
        transcript,
        re.I,
    )
    for reg in dict.fromkeys(r.upper() if "-" in r else r.title() for r in region_matches):
        signals.append(f"Region: {reg}")

    return signals or ["Qualitative customer voice report"]


def _build_title(transcript: str, category: str, service: str, signals: list[str]) -> str:
    clean = re.sub(r"\s+", " ", transcript).strip()
    if not clean:
        return f"{category} incident on {service}"

    first_clause = re.split(r"[.!?]", clean)[0].strip()
    if 12 <= len(first_clause) <= 68:
        return first_clause[0].upper() + first_clause[1:]

    sig_hint = next((s for s in signals if s.startswith("HTTP ")), "")
    suffix = f" ({sig_hint})" if sig_hint else ""
    return f"{service}: {category} issue{suffix}"


def analyze_transcript(transcript: str, caller: str = "Inbound Voice Caller") -> dict[str, Any]:
    """Run deterministic real-time triage on a voice transcript."""
    text = (transcript or "").strip()
    lower = text.lower()

    score = 0
    for phrase, weight in SEVERITY_RULES:
        if phrase in lower:
            score += weight

    for pct_str in re.findall(r"\b(\d{1,3}(?:\.\d+)?)\s?%", lower):
        if float(pct_str) >= 20.0:
            score += 3
            break

    for count_str in re.findall(r"\b(\d[\d,]*)\s?(?:users|customers|merchants|accounts|orders)\b", lower):
        if int(count_str.replace(",", "")) >= 100:
            score += 3
            break

    if score >= 6:
        severity = "P1"
        sla_minutes = 15
    elif score >= 2:
        severity = "P2"
        sla_minutes = 60
    else:
        severity = "P3"
        sla_minutes = 240

    matched_category = {
        "category": "General Support",
        "team": "Support Ops",
        "default_service": "Core Platform",
        "runbook": [
            "Reproduce reported behavior with caller account ID",
            "Inspect application logs for matching correlation window",
            "Confirm workaround or escalate to engineering owner",
        ],
    }
    best_hits = 0
    for entry in CATEGORY_PATTERNS:
        hits = sum(1 for kw in entry["keywords"] if kw in lower)
        if hits > best_hits:
            best_hits = hits
            matched_category = entry

    service = matched_category["default_service"]
    for keywords, svc_name in SERVICE_KEYWORDS:
        if any(kw in lower for kw in keywords):
            service = svc_name
            break

    signals = extract_signals(text)
    title = _build_title(text, matched_category["category"], service, signals)

    runbook_steps = [
        {"id": f"step-{idx + 1}", "label": step, "done": False}
        for idx, step in enumerate(matched_category["runbook"])
    ]

    summary_bullets = [
        f"Caller ({caller}) reported a {severity} {matched_category['category'].lower()} issue impacting {service}.",
        f"Detected signals: {', '.join(signals)}.",
        f"Auto-routed to {matched_category['team']} with a {sla_minutes}-minute SLA target.",
    ]

    spoken_brief = (
        f"Logged {severity} incident for {service}, assigned to {matched_category['team']}. "
        f"Target SLA is {sla_minutes} minutes. First step: {runbook_steps[0]['label']}."
    )

    escalation_message = (
        f"[{severity}] {title}\n"
        f"Service: {service} | Team: {matched_category['team']} | SLA: {sla_minutes}m\n"
        f"Signals: {', '.join(signals)}\n"
        f"Caller: {caller}\n"
        f"Summary: {summary_bullets[0]}"
    )

    return {
        "title": title,
        "severity": severity,
        "severity_score": score,
        "sla_minutes": sla_minutes,
        "category": matched_category["category"],
        "service": service,
        "team": matched_category["team"],
        "signals": signals,
        "summary_bullets": summary_bullets,
        "runbook_steps": runbook_steps,
        "spoken_brief": spoken_brief,
        "escalation_message": escalation_message,
    }


def parse_voice_command(command_text: str) -> dict[str, Any]:
    """Parse hands-free operator voice commands into structured ticket mutations."""
    raw = (command_text or "").strip()
    lower = raw.lower()

    if not lower:
        return {"action": "noop", "message": "Empty command."}

    if any(word in lower for word in ("read summary", "brief me", "read brief", "speak summary", "status report")):
        return {"action": "read_summary", "message": "Reading ticket briefing aloud."}

    if any(word in lower for word in ("resolve", "close ticket", "mark fixed", "fixed", "completed")):
        return {
            "action": "update_ticket",
            "updates": {"status": "Resolved"},
            "message": "Marked ticket as Resolved.",
        }

    if any(word in lower for word in ("acknowledge", "investigat", "start working", "in progress")):
        return {
            "action": "update_ticket",
            "updates": {"status": "Investigating"},
            "message": "Updated ticket status to Investigating.",
        }

    if "p1" in lower or "critical" in lower or "escalate" in lower:
        return {
            "action": "update_ticket",
            "updates": {"severity": "P1", "sla_minutes": 15},
            "message": "Escalated incident to P1 Critical (15m SLA).",
        }

    if "p2" in lower or "high" in lower:
        return {
            "action": "update_ticket",
            "updates": {"severity": "P2", "sla_minutes": 60},
            "message": "Set incident priority to P2 High (60m SLA).",
        }

    if "p3" in lower or "low" in lower or "normal" in lower or "downgrade" in lower:
        return {
            "action": "update_ticket",
            "updates": {"severity": "P3", "sla_minutes": 240},
            "message": "Set incident priority to P3 Normal (240m SLA).",
        }

    for alias, canonical_team in TEAM_ALIASES.items():
        if alias in lower and any(verb in lower for verb in ("assign", "route", "send", "hand", "team")):
            return {
                "action": "update_ticket",
                "updates": {"team": canonical_team},
                "message": f"Reassigned incident to {canonical_team}.",
            }

    for alias, canonical_team in TEAM_ALIASES.items():
        if lower == alias or lower == f"to {alias}":
            return {
                "action": "update_ticket",
                "updates": {"team": canonical_team},
                "message": f"Reassigned incident to {canonical_team}.",
            }

    return {
        "action": "append_note",
        "note": raw,
        "message": f"Added voice operator note: {raw}",
    }


def _call_openai(prompt: str, api_key: str) -> str:
    payload = json.dumps(
        {
            "model": "gpt-4o-mini",
            "messages": [
                {
                    "role": "system",
                    "content": (
                        "You are VoiceOps AI, an incident commander assistant. "
                        "Respond in 3 short sections: Root Cause Hypothesis, Immediate Customer Comms, "
                        "and Next Engineering Check."
                    ),
                },
                {"role": "user", "content": prompt},
            ],
            "max_tokens": 260,
            "temperature": 0.2,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        "https://api.openai.com/v1/chat/completions",
        data=payload,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["choices"][0]["message"]["content"].strip()


def _call_gemini(prompt: str, api_key: str) -> str:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.5-flash:generateContent?key={api_key}"
    )
    payload = json.dumps(
        {
            "contents": [
                {
                    "parts": [
                        {
                            "text": (
                                "You are VoiceOps AI, an incident commander assistant. "
                                "Respond in 3 short sections: Root Cause Hypothesis, "
                                "Immediate Customer Comms, and Next Engineering Check.\n\n"
                                + prompt
                            )
                        }
                    ]
                }
            ]
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=12) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return data["candidates"][0]["content"]["parts"][0]["text"].strip()


def enhance_with_cloud_ai(ticket: dict[str, Any], settings: Settings) -> dict[str, Any]:
    """Call cloud LLM if configured; otherwise return an explicit 'key not set' fallback."""
    fallback_text = (
        f"Root Cause Hypothesis: Elevated errors detected on {ticket['service']} "
        f"matching {ticket['category']} failure patterns ({', '.join(ticket.get('signals', []))}).\n"
        f"Immediate Customer Comms: Acknowledge {ticket['severity']} disruption on {ticket['service']} "
        f"and share a {ticket['sla_minutes']}-minute status update commitment.\n"
        f"Next Engineering Check: Complete step 1 of the {ticket['team']} runbook and monitor error rate delta."
    )

    if not settings.has_openai and not settings.has_gemini:
        return {
            "key_set": False,
            "provider": "local-fallback",
            "status": "key not set",
            "message": (
                "key not set — Neither OPENAI_API_KEY nor GEMINI_API_KEY is configured. "
                "Showing local deterministic VoiceOps synthesis instead."
            ),
            "analysis": fallback_text,
        }

    prompt = (
        f"Ticket: {ticket['id']} | {ticket['severity']} | {ticket['title']}\n"
        f"Service: {ticket['service']} | Team: {ticket['team']}\n"
        f"Signals: {', '.join(ticket.get('signals', []))}\n"
        f"Transcript: {ticket['transcript']}"
    )

    try:
        if settings.has_openai:
            result = _call_openai(prompt, settings.openai_api_key)
            provider = "openai"
        else:
            result = _call_gemini(prompt, settings.gemini_api_key)
            provider = "gemini"

        return {
            "key_set": True,
            "provider": provider,
            "status": "connected",
            "message": f"Cloud AI synthesis generated via {provider}.",
            "analysis": result,
        }
    except (urllib.error.URLError, TimeoutError, KeyError, IndexError, json.JSONDecodeError) as exc:
        return {
            "key_set": True,
            "provider": "local-fallback",
            "status": "upstream-unavailable",
            "message": f"Cloud AI request failed ({exc}); seamlessly fell back to local VoiceOps engine.",
            "analysis": fallback_text,
        }
