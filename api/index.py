"""Vercel Python serverless entrypoint for VoiceOps Desk."""

from __future__ import annotations

import os
from pathlib import Path
import sys
from urllib.parse import parse_qs, urlencode, urlparse

_ROOT = Path(__file__).resolve().parent.parent
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

if "DB_PATH" not in os.environ:
    os.environ["DB_PATH"] = "/tmp/voiceops.db"

from app.config import load_settings
from app.db import VoiceOpsStore
from app.server import VoiceOpsApplication, make_handler

_settings = load_settings(_ROOT)
_store = VoiceOpsStore(_settings.db_path)
_app_state = VoiceOpsApplication(_settings, _store)
_BaseHandler = make_handler(_app_state)


class handler(_BaseHandler):  # noqa: N801
    """Adapt Vercel rewrite query (__path) back to the original request path."""

    def _normalize_vercel_path(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path.startswith("/api/index"):
            qs = parse_qs(parsed.query)
            target = qs.pop("__path", ["/"])[0]
            if not target.startswith("/"):
                target = "/" + target
            remaining = urlencode(qs, doseq=True)
            self.path = f"{target}?{remaining}" if remaining else target

    def do_GET(self) -> None:  # noqa: N802
        self._normalize_vercel_path()
        super().do_GET()

    def do_POST(self) -> None:  # noqa: N802
        self._normalize_vercel_path()
        super().do_POST()

    def do_PATCH(self) -> None:  # noqa: N802
        self._normalize_vercel_path()
        super().do_PATCH()
