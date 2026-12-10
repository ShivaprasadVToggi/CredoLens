"""
CredoLens — Module 3: Intelligence Engine (Orchestrator)

Deepest module encapsulating multi-tier claim verification:
  - Tier 1: Mock Google Fact Check Tools API lookup
  - Tier 2: Google Gemini API with Google Search Grounding + strict JSON parsing

Exposes a single public method: `VerificationEngine.analyze_claim(claim_text)`.
"""

from __future__ import annotations

from pathlib import Path
from dotenv import load_dotenv

load_dotenv(Path(__file__).resolve().parent / ".env")

import json
import os
import re
from typing import Any

try:
    import google.generativeai as genai
    from google.generativeai.types import HarmBlockThreshold, HarmCategory

    _SAFETY_SETTINGS: dict[Any, Any] | None = {
        HarmCategory.HARM_CATEGORY_HARASSMENT: HarmBlockThreshold.BLOCK_NONE,
        HarmCategory.HARM_CATEGORY_HATE_SPEECH: HarmBlockThreshold.BLOCK_NONE,
        HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT: HarmBlockThreshold.BLOCK_NONE,
        HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT: HarmBlockThreshold.BLOCK_NONE,
    }
except ImportError:
    genai = None  # type: ignore[assignment]
    _SAFETY_SETTINGS = None


_ALLOWED_VERDICTS = {
    "true": "True",
    "verified": "True",
    "false": "False",
    "disputed": "False",
    "unverified": "Unverified",
}

_MOCK_FACT_CHECK_DB: dict[str, dict[str, Any]] = {
    "the earth is flat": {
        "verdict": "False",
        "context": (
            "Overwhelming scientific and observational evidence, including satellite "
            "imagery, gravity measurements, and circumnavigation, confirms that Earth "
            "is an oblate spheroid."
        ),
        "sources": [
            "https://science.nasa.gov/earth/facts/",
            "https://oceanservice.noaa.gov/facts/earth-round.html",
        ],
    },
    "vaccines cause autism": {
        "verdict": "False",
        "context": (
            "Large-scale peer-reviewed studies involving millions of children have "
            "consistently found no causal link between vaccines and autism."
        ),
        "sources": [
            "https://www.cdc.gov/vaccine-safety/about/autism.html",
            "https://www.who.int/news-room/questions-and-answers/item/vaccines-and-immunization-vaccine-safety",
        ],
    },
    "water boils at 100 degrees celsius at sea level": {
        "verdict": "True",
        "context": (
            "At standard atmospheric pressure (1 atm at sea level), pure water boils "
            "at 100 degrees Celsius (212 degrees Fahrenheit)."
        ),
        "sources": [
            "https://www.usgs.gov/special-topics/water-science-school/science/water-properties",
        ],
    },
}


class VerificationEngine:
    """Deep module orchestrating Tier 1 Fact Check lookup and Tier 2 Gemini grounding."""

    def __init__(
        self,
        api_key: str | None = None,
        model_name: str | None = None,
    ) -> None:
        self._api_key = api_key if api_key is not None else os.getenv("GEMINI_API_KEY", "")
        self._model_name = model_name or os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")

    def analyze_claim(self, claim_text: str) -> dict[str, Any]:
        """Analyze a claim and always return a valid verdict dictionary."""
        try:
            cleaned_claim = " ".join(claim_text.split())
            if not cleaned_claim:
                return {
                    "verdict": "Unverified",
                    "context": "Analysis failed: Claim text must not be empty.",
                    "sources": [],
                }

            # Tier 1: Simulated Google Fact Check Tools API lookup.
            tier1_result = self._query_fact_check_tools(cleaned_claim)
            if tier1_result is not None:
                return tier1_result

            # Tier 2: Google Gemini API with Search Grounding.
            return self._query_gemini_with_grounding(cleaned_claim)
        except Exception as exc:
            return {
                "verdict": "Unverified",
                "context": f"Analysis failed: {str(exc)}",
                "sources": [],
            }

    def _query_fact_check_tools(self, claim_text: str) -> dict[str, Any] | None:
        """Simulate querying the Google Fact Check Tools API (claims:search)."""
        normalized = claim_text.lower().rstrip(".!?")
        for key, record in _MOCK_FACT_CHECK_DB.items():
            if key == normalized or key in normalized:
                return {
                    "verdict": record["verdict"],
                    "context": record["context"],
                    "sources": list(record["sources"]),
                }
        return None

    @staticmethod
    def _build_fact_check_prompt(claim_text: str) -> str:
        """Build the strict fact-checking prompt for Gemini with Search Grounding."""
        return (
            "You are an objective, rigorous fact-checker with Google Search Grounding enabled.\n"
            "Use Google Search to verify the following claim against reliable, authoritative, "
            "primary or reputable secondary sources.\n\n"
            f'Claim: "{claim_text}"\n\n'
            "Classification rules:\n"
            '- Return "True" only if authoritative evidence clearly supports the claim.\n'
            '- Return "False" only if authoritative evidence clearly refutes the claim.\n'
            '- Return "Unverified" if evidence is mixed, insufficient, or cannot be confirmed.\n\n'
            "Respond ONLY with a single valid JSON object (no markdown fences, no extra prose) "
            "matching this exact schema:\n"
            '{"verdict": "True/False/Unverified", "context": "explanation", "sources": ["url1", "url2"]}'
        )

    def _query_gemini_with_grounding(self, claim_text: str) -> dict[str, Any]:
        """Execute Tier 2 verification via google-generativeai with Search Grounding."""
        if genai is None:
            raise RuntimeError(
                "google-generativeai is not installed. Run `pip install -r requirements.txt`."
            )
        if not self._api_key:
            raise RuntimeError(
                "GEMINI_API_KEY is not configured. Set GEMINI_API_KEY in the environment."
            )

        genai.configure(api_key=self._api_key)
        model = genai.GenerativeModel(
            model_name=self._model_name,
            safety_settings=_SAFETY_SETTINGS,
        )
        prompt = self._build_fact_check_prompt(claim_text)

        try:
            response = model.generate_content(
                contents=prompt,
                tools="google_search_retrieval",
                request_options={"retry": None, "timeout": 25},
            )
            return self._parse_gemini_response(response)
        except Exception:
            # Fallback when Search Grounding tool/quota or function_call parsing fails.
            response = model.generate_content(
                contents=prompt,
                request_options={"retry": None, "timeout": 25},
            )
            return self._parse_gemini_response(response)

    def _parse_gemini_response(self, response: Any) -> dict[str, Any]:
        """Parse and validate strict JSON output and extract grounded source URLs."""
        raw_text = (getattr(response, "text", None) or "").strip()

        cleaned_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.IGNORECASE).strip()

        parsed: dict[str, Any] = {}
        try:
            parsed = json.loads(cleaned_text)
        except json.JSONDecodeError:
            match = re.search(r"\{.*\}", cleaned_text, flags=re.DOTALL)
            if match:
                try:
                    parsed = json.loads(match.group(0))
                except json.JSONDecodeError:
                    parsed = {}

        if not isinstance(parsed, dict) or not parsed:
            return {
                "verdict": "Unverified",
                "context": raw_text or "Unable to parse a structured verification response.",
                "sources": self._extract_grounding_urls(response),
            }

        raw_verdict = str(parsed.get("verdict", "Unverified")).strip().lower()
        verdict = _ALLOWED_VERDICTS.get(raw_verdict, "Unverified")

        context = str(parsed.get("context", "")).strip()
        if not context:
            context = "No explanation provided."

        json_sources = [
            str(src).strip()
            for src in (parsed.get("sources") or [])
            if isinstance(src, str) and src.strip()
        ]
        sources = self._merge_sources(json_sources, self._extract_grounding_urls(response))

        return {
            "verdict": verdict,
            "context": context,
            "sources": sources,
        }

    @staticmethod
    def _extract_grounding_urls(response: Any) -> list[str]:
        """Collect source URLs from Gemini Search Grounding metadata if available."""
        urls: list[str] = []
        candidates = getattr(response, "candidates", None) or []
        if not candidates:
            return urls

        metadata = getattr(candidates[0], "grounding_metadata", None)
        chunks = getattr(metadata, "grounding_chunks", None) or []
        for chunk in chunks:
            web = getattr(chunk, "web", None)
            uri = getattr(web, "uri", None)
            if isinstance(uri, str) and uri.strip():
                urls.append(uri.strip())
        return urls

    @staticmethod
    def _merge_sources(primary: list[str], secondary: list[str]) -> list[str]:
        """Deduplicate URLs while preserving order."""
        seen: set[str] = set()
        merged: list[str] = []
        for url in [*primary, *secondary]:
            if url not in seen:
                seen.add(url)
                merged.append(url)
        return merged
