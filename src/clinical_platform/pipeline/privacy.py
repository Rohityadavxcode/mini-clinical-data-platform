from __future__ import annotations

import hashlib
import hmac
import os
import secrets


def resolve_hmac_secret(configured_secret: str | None) -> str:
    """Return the configured HMAC secret or fail loudly when missing.

    No hardcoded fallback secret is allowed so pseudonymization keys always
    come from environment configuration.
    """
    secret = (configured_secret or os.getenv("PSEUDONYM_HMAC_SECRET", "")).strip()
    if not secret:
        raise RuntimeError(
            "PSEUDONYM_HMAC_SECRET is not set. Copy .env.example to .env and configure "
            "a random secret before running the pipeline."
        )
    if secret == "replace-with-a-random-64-char-hex-secret":
        raise RuntimeError(
            "PSEUDONYM_HMAC_SECRET still contains the placeholder value from .env.example."
        )
    return secret


def generate_ephemeral_secret() -> str:
    """Helper used explicitly by tests/isolated runs when requested."""
    return secrets.token_hex(32)


def pseudonymize_id(raw_value: str | None, secret: str, prefix: str) -> str | None:
    """Deterministically map a source identifier to a keyed HMAC-SHA256 token."""
    if raw_value is None:
        return None
    cleaned = raw_value.strip()
    if not cleaned:
        return None
    key_bytes = secret.encode("utf-8")
    msg = f"{prefix}:{cleaned}".encode("utf-8")
    digest = hmac.new(key_bytes, msg, hashlib.sha256).hexdigest()
    return f"{prefix}_{digest[:24]}"


def patient_date_shift_days(raw_patient_id: str, secret: str, max_days: int) -> int:
    """Compute a stable per-patient integer shift in [-max_days, +max_days].

    Using a domain-separated HMAC guarantees identical shifts across all four
    tables for a patient while keeping calendar-day differences exact.
    """
    if max_days <= 0:
        return 0
    key_bytes = secret.encode("utf-8")
    msg = f"date-shift:{raw_patient_id.strip()}".encode("utf-8")
    digest = hmac.new(key_bytes, msg, hashlib.sha256).digest()
    span = 2 * max_days + 1
    value = int.from_bytes(digest[:8], "big") % span
    return value - max_days
