# VoiceOps Desk

**Hands-Free Voice Support & Incident Command Center**

VoiceOps Desk captures live support/incident voice calls (or simulated caller streams), extracts technical signals in real time, assigns severity (`P1`/`P2`/`P3`) and SLA targets, routes tickets to the right engineering team with an interactive runbook, and supports hands-free voice commands and spoken briefings.

## Quick Start (One Command via Docker)

```bash
docker compose up --build
```

Then open **http://localhost:3000** in your browser.

- **No `.env` file or API keys required**: The application starts cleanly out of the box with a local deterministic voice triage engine, browser Web Speech STT/TTS, call simulator presets, and SQLite persistence.
- **Optional Cloud AI**: If `OPENAI_API_KEY` or `GEMINI_API_KEY` is not set, clicking **Run Cloud AI Deep-Dive** explicitly displays a `key not set` banner and serves local deterministic root-cause & customer communication synthesis.

## Run Locally Without Docker

Requires Python 3.9+ (uses only the Python standard library — zero external `pip` installs):

```bash
python3 -m app.server
```

Open **http://localhost:3000**.

## Environment Variables

See [`.env.example`](.env.example). All variables are optional:

- `PORT` (default `3000`)
- `DB_PATH` (default `./data/voiceops.db`)
- `OPENAI_API_KEY` / `GEMINI_API_KEY` (optional cloud LLM deep-dive)
- `DEEPGRAM_API_KEY` / `ELEVENLABS_API_KEY` (optional future cloud STT/TTS providers; browser Web Speech API works locally)

## Run Tests

```bash
python3 -m unittest discover -s tests -v
```

## Architecture

- `app/config.py`: Safe config loading without requiring `.env`, placeholder key detection.
- `app/triage_engine.py`: Multi-signal severity scoring, category & service routing, entity extraction (`HTTP` codes, `%`, user counts, regions), hands-free voice command parser, and optional OpenAI/Gemini synthesis with local fallback.
- `app/db.py`: Thread-safe SQLite repository (`tickets` + `audit_events` + automatic first-boot seed incidents).
- `app/server.py`: Multi-threaded HTTP server serving the web UI and REST API on port `3000`.
- `app/static/`: Dark-mode operations console with live waveform visualizer, Web Speech API mic intake + TTS readback, and 3 no-mic call simulation presets.
- `docs/pitch-deck.pdf`: Text-readable hackathon pitch deck covering Problem & Solution, Target Users & Market, Dependencies & Fallbacks, and Launch Plan.
