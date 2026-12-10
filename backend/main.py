"""
CredoLens — Module 2: API Gateway (FastAPI)

Deep module exposing a minimal HTTP interface (`POST /api/verify`) while
hiding request routing, SHA-256 caching, and delegation to Module 3.
"""

from __future__ import annotations

from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

import asyncio
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

try:
    from .database import CacheManager
    from .orchestrator import VerificationEngine
except ImportError:
    from database import CacheManager
    from orchestrator import VerificationEngine

cache_manager = CacheManager()
verification_engine = VerificationEngine()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        yield
    finally:
        cache_manager.close()


app = FastAPI(title="CredoLens API", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class VerifyRequest(BaseModel):
    claim: str


@app.post("/api/verify")
async def verify(request: VerifyRequest) -> dict[str, Any]:
    """Verify a claim using CacheManager first, falling back to VerificationEngine."""
    claim = request.claim.strip()
    if not claim:
        raise HTTPException(status_code=400, detail="Claim text must not be empty.")

    try:
        cached = cache_manager.get(claim)
        if cached is not None:
            return cached

        verdict = await asyncio.to_thread(verification_engine.analyze_claim, claim)
        if not str(verdict.get("context", "")).startswith("Analysis failed:"):
            cache_manager.set(claim, verdict)
        return verdict
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
