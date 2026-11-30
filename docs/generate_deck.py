"""Pure-Python 16:9 PDF slide deck generator for VoiceOps Desk."""

from __future__ import annotations

from pathlib import Path
import textwrap


def _pdf_escape(text: str) -> str:
    """Escape special characters for PDF literal strings."""
    return (
        text.replace("\\", "\\\\")
        .replace("(", "\\(")
        .replace(")", "\\)")
        .encode("latin-1", "replace")
        .decode("latin-1")
    )


def build_slide_stream(
    slide_num: int,
    total_slides: int,
    kicker: str,
    title: str,
    blocks: list[tuple[str, list[str]]],
) -> bytes:
    """Render one 792x445 pt landscape slide into a PDF content stream."""
    w, h = 792, 445
    cmds: list[str] = []

    # Soft light background for crisp readability
    cmds.append("0.97 0.98 0.99 rg")
    cmds.append(f"0 0 {w} {h} re f")

    # Dark slate top header bar
    cmds.append("0.07 0.10 0.16 rg")
    cmds.append(f"0 {h - 86} {w} 86 re f")

    # Teal accent line under header
    cmds.append("0.08 0.72 0.65 rg")
    cmds.append(f"0 {h - 90} {w} 4 re f")

    # Kicker text
    cmds.append("BT /F2 10 Tf 0.49 0.83 0.99 rg")
    cmds.append(f"44 {h - 28} Td ({_pdf_escape(kicker.upper())}) Tj ET")

    # Slide title
    cmds.append("BT /F2 21 Tf 1 1 1 rg")
    cmds.append(f"44 {h - 62} Td ({_pdf_escape(title)}) Tj ET")

    # Body sections
    y = h - 122
    for heading, bullets in blocks:
        if heading:
            cmds.append("BT /F2 13 Tf 0.09 0.15 0.28 rg")
            cmds.append(f"44 {y} Td ({_pdf_escape(heading)}) Tj ET")
            y -= 18

        for bullet in bullets:
            wrapped = textwrap.wrap(bullet, width=96)
            for idx, line in enumerate(wrapped):
                prefix = "- " if idx == 0 else "  "
                cmds.append("BT /F1 11 Tf 0.16 0.20 0.27 rg")
                cmds.append(f"52 {y} Td ({_pdf_escape(prefix + line)}) Tj ET")
                y -= 15
            y -= 3
        y -= 8

    # Footer
    cmds.append("0.85 0.88 0.92 RG 1 w 44 34 m 748 34 l S")
    cmds.append("BT /F1 9 Tf 0.40 0.46 0.55 rg")
    cmds.append(f"44 18 Td ({_pdf_escape('VoiceOps Desk | Hackathon Round 2 Pitch Deck')}) Tj ET")
    cmds.append("BT /F2 9 Tf 0.40 0.46 0.55 rg")
    cmds.append(f"705 18 Td ({_pdf_escape(f'Slide {slide_num} / {total_slides}')}) Tj ET")

    return "\n".join(cmds).encode("latin-1")


def write_pdf(slides_spec: list[dict], out_path: Path) -> None:
    """Assemble a valid multi-page PDF 1.4 file."""
    total = len(slides_spec)
    streams = [
        build_slide_stream(i + 1, total, s["kicker"], s["title"], s["blocks"])
        for i, s in enumerate(slides_spec)
    ]

    objects: list[bytes] = []

    # 1: Catalog, 2: Pages, 3: Helvetica, 4: Helvetica-Bold
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    kids_refs = " ".join(f"{5 + i * 2} 0 R" for i in range(total))
    objects.append(f"<< /Type /Pages /Kids [ {kids_refs} ] /Count {total} >>".encode("latin-1"))
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>")

    for i, stream in enumerate(streams):
        page_num = 5 + i * 2
        content_num = page_num + 1
        page_obj = (
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 445] "
            f"/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> "
            f"/Contents {content_num} 0 R >>"
        ).encode("latin-1")
        content_obj = (
            f"<< /Length {len(stream)} >>\nstream\n".encode("latin-1")
            + stream
            + b"\nendstream"
        )
        objects.append(page_obj)
        objects.append(content_obj)

    buf = bytearray(b"%PDF-1.4\n")
    offsets: list[int] = [0]
    for idx, obj in enumerate(objects, start=1):
        offsets.append(len(buf))
        buf.extend(f"{idx} 0 obj\n".encode("latin-1"))
        buf.extend(obj)
        buf.extend(b"\nendobj\n")

    xref_pos = len(buf)
    buf.extend(f"xref\n0 {len(objects) + 1}\n".encode("latin-1"))
    buf.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.extend(f"{off:010d} 00000 n \n".encode("latin-1"))

    buf.extend(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "latin-1"
        )
    )
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_bytes(bytes(buf))


SLIDES: list[dict] = [
    {
        "kicker": "VoiceOps Desk | Round 2 Prototype",
        "title": "VoiceOps Desk: Hands-Free Voice Support & Incident Command",
        "blocks": [
            (
                "One-Line Summary",
                [
                    "Turn chaotic inbound support and outage voice calls into triaged P1/P2/P3 tickets, runbooks, and spoken operator briefings in under 2 seconds.",
                ],
            ),
            (
                "What We Built in This Prototype",
                [
                    "Live Web Speech API voice capture + 3 instant no-mic call simulation presets.",
                    "Deterministic real-time triage engine extracting HTTP error codes, failure rates, impacted users, regions, SLA targets, and team routing.",
                    "Hands-free voice command console ('Escalate to P1', 'Assign to Payments', 'Read summary', 'Resolve ticket') with spoken TTS readback.",
                    "Zero-dependency Dockerized Python + SQLite app running out of the box with no secret keys required.",
                ],
            ),
        ],
    },
    {
        "kicker": "1. Problem & Solution",
        "title": "Outage & Support Calls Break Down Under Manual Triage",
        "blocks": [
            (
                "Who Has This Problem",
                [
                    "On-call SREs, customer support leads, and merchant operations teams at SaaS, fintech, and e-commerce companies handling urgent voice escalations.",
                    "During live incidents (e.g., UPI/checkout 502 spikes or SSO lockouts), operators juggle phone calls, Slack threads, and ticketing forms manually.",
                    "Critical details (error codes, % affected, region) get lost or misrouted, adding 10-20 minutes to Mean Time to Acknowledge (MTTA).",
                ],
            ),
            (
                "How VoiceOps Desk Solves It",
                [
                    "Instant Voice-to-Ticket Triage: Captures live speech (or call transcripts), extracts technical signals, scores severity (P1 15m / P2 60m / P3 240m), and assigns the owning team automatically.",
                    "Actionable Runbooks & Comms: Generates a tailored mitigation checklist and copy-ready Slack/PagerDuty escalation brief immediately.",
                    "Hands-Free Command Loop: Operators update severity, reassign teams, resolve incidents, and hear spoken TTS summaries without switching tabs.",
                ],
            ),
        ],
    },
    {
        "kicker": "2. Who It Is For & Market Size",
        "title": "Built for High-Velocity Support & On-Call Operations Teams",
        "blocks": [
            (
                "Target Users (Primary ICP)",
                [
                    "Tier-2/Tier-3 Technical Support Teams & Incident Commanders at 20-500 person B2B SaaS, Fintech/Payments, and Logistics companies.",
                    "Managed Service Providers (MSPs) and D2C Merchant Ops desks where voice escalations directly impact revenue and SLA penalties.",
                ],
            ),
            (
                "How Many Users There Could Be (Market Sizing)",
                [
                    "Global TAM: ~180,000+ mid-market SaaS, fintech, and digital commerce companies operating dedicated support and on-call incident desks (~1.5M+ support/SRE seats).",
                    "Serviceable Addressable Market (SAM): ~45,000 English-first tech and payments ops teams actively adopting AI support tooling.",
                    "Initial Beachhead (Year-1 SOM): 250 teams across India, SEA, and North America at $149/team/month (~$447K ARR).",
                ],
            ),
        ],
    },
    {
        "kicker": "3. Dependencies & Resilience",
        "title": "Voice Tools, AI Models & Cost/Outage Fallback Strategy",
        "blocks": [
            (
                "Core Dependencies",
                [
                    "Voice Capture & Synthesis: Default uses zero-cost Browser Web Speech API (STT + TTS). Optional Deepgram (STT) and ElevenLabs (TTS) for PSTN/telephony audio.",
                    "AI Synthesis Models: Optional OpenAI (gpt-4o-mini) or Google Gemini (gemini-2.5-flash) for deeper root-cause and customer comms drafting.",
                    "Infrastructure: Self-hosted Python 3.11 + SQLite inside Docker (zero proprietary SaaS database lock-in).",
                ],
            ),
            (
                "What Happens If External Services Get Costly or Stop Working",
                [
                    "LLM Outage or Cost Spike: VoiceOps Desk runs a deterministic local triage engine (weighted severity scoring, regex entity extraction, category runbooks) at $0 API cost and <2s latency. If API keys are missing or upstream fails, it seamlessly serves local triage instead of crashing.",
                    "Cloud Voice API Outage: Automatically falls back to on-device Browser Web Speech API or text/webhook transcript ingestion.",
                    "Model Portability: Provider adapter supports switching between OpenAI, Gemini, or local Ollama/open-weight models via one env variable.",
                ],
            ),
        ],
    },
    {
        "kicker": "4. Launch Plan",
        "title": "Go-To-Market: Reaching First Users and Scaling",
        "blocks": [
            (
                "Phase 1: First 15 Design Partners (Weeks 1-4)",
                [
                    "Open-source self-hostable Docker edition on GitHub so engineering/support leads can test locally in 60 seconds with zero API keys.",
                    "Direct outreach in DevOps/SRE & SaaS Support communities (India SaaS, DevOps Slack groups, Hacker News Show HN, Product Hunt).",
                    "Onboard 10-15 fintech & B2B SaaS support desks for free 30-day shadow-triage pilots, measuring MTTA reduction.",
                ],
            ),
            (
                "Phase 2 & 3: Conversion & Compounding Growth (Months 2-12)",
                [
                    "Launch Cloud Team Tier ($49 starter / $149 pro / $499 enterprise) with Slack, PagerDuty, Jira, and Twilio/Exotel voice webhook bridges.",
                    "Bottom-up virality: every Slack escalation card and incident brief links back to the live VoiceOps workbench.",
                    "Partner with MSPs and B2B call-center agencies who bundle VoiceOps Desk for their mid-market clients.",
                ],
            ),
        ],
    },
]


if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "pitch-deck.pdf"
    write_pdf(SLIDES, target)
    print(f"Generated {target} ({target.stat().st_size} bytes)")
