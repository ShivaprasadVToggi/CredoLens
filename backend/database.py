"""
CredoLens — Module 2: Persistence Layer

Deep module encapsulating claim normalization, SHA-256 hashing,
and SQLite-backed verdict caching behind a minimal storage interface.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
import threading
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

DEFAULT_DB_PATH = Path(__file__).resolve().parent / "credolens_cache.db"


class CacheManager:
    """Thread-safe local cache for claim verdicts keyed by SHA-256 hash."""

    def __init__(self, db_path: str | Path = DEFAULT_DB_PATH) -> None:
        self._db_path = str(db_path)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(self._db_path, check_same_thread=False)
        self._init_db()

    def _init_db(self) -> None:
        with self._lock:
            self._conn.execute(
                """
                CREATE TABLE IF NOT EXISTS verdict_cache (
                    claim_hash TEXT PRIMARY KEY,
                    verdict_json TEXT NOT NULL,
                    created_at TEXT NOT NULL
                )
                """
            )
            self._conn.commit()

    @staticmethod
    def _hash_claim(claim: str) -> str:
        normalized = " ".join(claim.split())
        return hashlib.sha256(normalized.encode("utf-8")).hexdigest()

    def get(self, claim: str) -> dict[str, Any] | None:
        """Return a cached verdict dictionary for `claim`, or None on miss."""
        claim_hash = self._hash_claim(claim)
        with self._lock:
            cursor = self._conn.execute(
                "SELECT verdict_json FROM verdict_cache WHERE claim_hash = ?",
                (claim_hash,),
            )
            row = cursor.fetchone()

        if row is None:
            return None

        return json.loads(row[0])

    def set(self, claim: str, verdict: dict[str, Any]) -> None:
        """Persist `verdict` under the SHA-256 hash of `claim`."""
        claim_hash = self._hash_claim(claim)
        payload = json.dumps(verdict)
        now = datetime.now(timezone.utc).isoformat()

        with self._lock:
            self._conn.execute(
                """
                INSERT INTO verdict_cache (claim_hash, verdict_json, created_at)
                VALUES (?, ?, ?)
                ON CONFLICT(claim_hash) DO UPDATE SET
                    verdict_json = excluded.verdict_json,
                    created_at = excluded.created_at
                """,
                (claim_hash, payload, now),
            )
            self._conn.commit()

    def close(self) -> None:
        """Close the underlying SQLite connection."""
        with self._lock:
            self._conn.close()
