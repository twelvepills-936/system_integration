#!/usr/bin/env python3
"""
Collects Antigravity session transcripts and builds a sanitized agent-sessions.zip
archive compliant with the test assignment requirements.
"""
import argparse
import json
import os
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path

SECRET_PATTERNS = [
    (re.compile(r"Bearer\s+[A-Za-z0-9\-_\.=]+"), "Bearer [REDACTED]"),
    (re.compile(r"ghp_[A-Za-z0-9]{20,}"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"AIza[0-9A-Za-z\-_]{30,}"), "[REDACTED_API_KEY]"),
    (re.compile(r"(?i)(password|secret|cookie)\s*[:=]\s*['\"]?[^\s'\",}]+"), r"\1=[REDACTED]"),
]


def sanitize_text(text: str) -> str:
    for pattern, repl in SECRET_PATTERNS:
        text = pattern.sub(repl, text)
    return text


def parse_iso(ts: str) -> datetime:
    return datetime.fromisoformat(ts.replace("Z", "+00:00"))


def process_transcript(path: Path, session_id: str, parent_id: str | None):
    events = []
    input_tokens = 0
    cache_read_tokens = 0
    output_tokens = 0
    tool_calls = 0
    errors = 0
    models = set()
    timestamps = []

    with path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            obj = json.loads(line)
            if "created_at" in obj:
                timestamps.append(parse_iso(obj["created_at"]))
            if obj.get("model"):
                models.add(obj["model"])
            input_tokens += int(obj.get("input_tokens") or 0)
            cache_read_tokens += int(obj.get("cache_read_tokens") or 0)
            output_tokens += int(obj.get("output_tokens") or 0)
            if obj.get("type") == "TOOL_CALL" or obj.get("tool_calls"):
                tool_calls += 1
            if obj.get("status") == "ERROR" or obj.get("error"):
                errors += 1

            # Drop hidden thinking/reasoning, sanitize content
            cleaned = {
                k: v
                for k, v in obj.items()
                if k not in ("thinking", "reasoning", "internal_reasoning")
            }
            if isinstance(cleaned.get("content"), str):
                cleaned["content"] = sanitize_text(cleaned["content"])
            events.append(cleaned)

    start_ts = min(timestamps).isoformat() if timestamps else None
    end_ts = max(timestamps).isoformat() if timestamps else None
    duration_sec = (max(timestamps) - min(timestamps)).total_seconds() if len(timestamps) >= 2 else 0.0

    meta = {
        "session_id": session_id,
        "parent_session_id": parent_id,
        "tool": "Antigravity IDE / Agent",
        "tool_version": "unavailable (not recorded in transcript.jsonl)",
        "models": sorted(models) if models else ["unknown"],
        "started_at": start_ts,
        "ended_at": end_ts,
        "duration_seconds": round(duration_sec, 2),
        "events_count": len(events),
        "tool_calls_count": tool_calls,
        "errors_count": errors,
        "usage": {
            "input_tokens": input_tokens,
            "cache_read_tokens": cache_read_tokens,
            "output_tokens": output_tokens,
            "total_recorded_tokens": input_tokens + output_tokens,
            "cost_usd": "unavailable (not recorded in local transcript logs)",
        },
        "sanitization": {
            "secrets_and_cookies_redacted": True,
            "hidden_thinking_stripped": True,
        },
    }
    return meta, events


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--brain-dir", required=True, help="Path to brain/<conversation-id> directory")
    parser.add_argument("--repo-url", required=True, help="Git repository URL")
    parser.add_argument("--commit-hash", required=True, help="Full final commit SHA")
    parser.add_argument("--out", default="agent-sessions.zip", help="Output archive path")
    args = parser.parse_args()

    brain_dir = Path(args.brain_dir)
    main_transcript = brain_dir / ".system_generated" / "logs" / "transcript.jsonl"
    if not main_transcript.exists():
        raise FileNotFoundError(f"Transcript not found: {main_transcript}")

    conv_id = brain_dir.name
    main_meta, main_events = process_transcript(main_transcript, conv_id, None)
    main_meta["task"] = "Full-stack implementation of SyncPulse (Go backend, chaos emulator, PostgreSQL, React+Glisse UI, tests, docs)"
    main_meta["outcome"] = "completed"

    registry = {
        "repository_url": args.repo_url,
        "final_commit_hash": args.commit_hash,
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "calendar_duration_seconds": main_meta["duration_seconds"],
        "cumulative_agent_duration_seconds": main_meta["duration_seconds"],
        "human_interventions": [
            "Provided task specification, selected Go + React/Glisse 1.0 + Tailwind stack, created GitHub repository, installed Mobbin & SonarQube plugins, requested autonomous execution."
        ],
        "sessions": [main_meta],
        "notes_on_limitations": [
            "Cost in currency (USD) and exact Antigravity IDE binary version are not emitted into transcript.jsonl and are explicitly marked as unavailable.",
            "Hidden model thinking fields were stripped; secrets/tokens/cookies were redacted via regex sanitization."
        ],
    }

    out_path = Path(args.out)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("sessions-registry.json", json.dumps(registry, ensure_ascii=False, indent=2))
        zf.writestr(
            f"exports/{conv_id}.jsonl",
            "\n".join(json.dumps(e, ensure_ascii=False) for e in main_events) + "\n",
        )
        zf.writestr(
            "README_ARCHIVE.md",
            f"""# Agent Sessions Archive

- **Repository:** {args.repo_url}
- **Final Commit Hash:** `{args.commit_hash}`
- **Generated At (UTC):** {registry['generated_at_utc']}

## Structure
- `sessions-registry.json` — machine-readable registry of sessions, timestamps with timezone, token statistics, tool calls, human interventions, and explicit notes on unavailable metrics.
- `exports/<session_id>.jsonl` — sanitized event log exported from Antigravity `transcript.jsonl` (hidden reasoning stripped, secrets/tokens/cookies redacted).
""",
        )
    print(f"Created {out_path.resolve()} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
