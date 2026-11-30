"""Application configuration and safe environment variable loading."""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path

PLACEHOLDER_PREFIXES = (
    "your_",
    "replace_",
    "sk-placeholder",
    "example_",
    "changeme",
)


def _load_dotenv_if_present(env_path: Path) -> None:
    """Load key=value pairs from .env only if the file exists; never fail if missing."""
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, _, val = line.partition("=")
            key = key.strip()
            val = val.strip().strip('"').strip("'")
            if key and key not in os.environ:
                os.environ[key] = val
    except OSError:
        pass


def is_real_key(value: str) -> bool:
    """Return True only when an API key looks populated and non-placeholder."""
    cleaned = (value or "").strip()
    if not cleaned:
        return False
    lowered = cleaned.lower()
    return not any(lowered.startswith(prefix) for prefix in PLACEHOLDER_PREFIXES)


@dataclass(frozen=True)
class Settings:
    """Runtime settings for VoiceOps Desk."""

    host: str
    port: int
    db_path: str
    openai_api_key: str
    gemini_api_key: str
    deepgram_api_key: str
    elevenlabs_api_key: str

    @property
    def has_openai(self) -> bool:
        return is_real_key(self.openai_api_key)

    @property
    def has_gemini(self) -> bool:
        return is_real_key(self.gemini_api_key)

    @property
    def has_deepgram(self) -> bool:
        return is_real_key(self.deepgram_api_key)

    @property
    def has_elevenlabs(self) -> bool:
        return is_real_key(self.elevenlabs_api_key)

    @property
    def active_llm_provider(self) -> str:
        if self.has_openai:
            return "openai"
        if self.has_gemini:
            return "gemini"
        return "local-fallback"

    def provider_status(self) -> dict:
        """Return safe, non-secret status indicators for the UI and /api/health."""
        return {
            "llm_provider": self.active_llm_provider,
            "openai_key": "configured" if self.has_openai else "key not set",
            "gemini_key": "configured" if self.has_gemini else "key not set",
            "deepgram_key": "configured" if self.has_deepgram else "key not set",
            "elevenlabs_key": "configured" if self.has_elevenlabs else "key not set",
            "cloud_ai_ready": self.has_openai or self.has_gemini,
        }


def load_settings(base_dir: Path | None = None) -> Settings:
    """Load configuration with safe defaults so the app starts without a .env file."""
    root = base_dir or Path(__file__).resolve().parent.parent
    _load_dotenv_if_present(root / ".env")

    default_db = str(root / "data" / "voiceops.db")
    port_raw = os.environ.get("PORT", "3000").strip() or "3000"
    try:
        port = int(port_raw)
    except ValueError:
        port = 3000

    return Settings(
        host=os.environ.get("HOST", "0.0.0.0").strip() or "0.0.0.0",
        port=port,
        db_path=os.environ.get("DB_PATH", default_db).strip() or default_db,
        openai_api_key=os.environ.get("OPENAI_API_KEY", ""),
        gemini_api_key=os.environ.get("GEMINI_API_KEY", ""),
        deepgram_api_key=os.environ.get("DEEPGRAM_API_KEY", ""),
        elevenlabs_api_key=os.environ.get("ELEVENLABS_API_KEY", ""),
    )
