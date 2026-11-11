"""Candidate topic pool — ideas that are not projects yet.

Stored under ``.backlot/`` (gitignored, local-only) so the pool survives
restarts without polluting ``projects/`` or the repo history.
"""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Optional

from lib.paths import REPO_ROOT

IDEAS_PATH = REPO_ROOT / ".backlot" / "ideas.json"
STATUSES = {"candidate", "started", "dropped"}

_lock = threading.Lock()


def _read() -> list[dict[str, Any]]:
    try:
        data = json.loads(IDEAS_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    return [item for item in data if isinstance(item, dict)] if isinstance(data, list) else []


def _write(items: list[dict[str, Any]]) -> None:
    IDEAS_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = IDEAS_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, IDEAS_PATH)


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def _urls(value: str) -> set[str]:
    return {part.rstrip("/").lower() for part in re.split(r"[\s,]+", value or "") if part}


def list_ideas() -> list[dict[str, Any]]:
    with _lock:
        items = _read()
    items.sort(key=lambda item: item.get("updated_at") or "", reverse=True)
    return items


def add_idea(title: str, note: str = "", source: str = "") -> dict[str, Any]:
    title = title.strip()
    if not title:
        raise ValueError("选题名不能为空")
    now = _now()
    item = {
        "id": f"{time.strftime('%Y%m%d-%H%M%S')}-{uuid.uuid4().hex[:4]}",
        "title": title,
        "note": (note or "").strip(),
        "source": (source or "").strip(),
        "status": "candidate",
        "project_id": None,
        "created_at": now,
        "updated_at": now,
    }
    with _lock:
        items = _read()
        sources = _urls(item["source"])
        if sources:
            for existing in items:
                if sources & _urls(existing.get("source") or ""):
                    return {**existing, "duplicate": True}
        items.append(item)
        _write(items)
    return item


def update_idea(
    idea_id: str,
    *,
    title: Optional[str] = None,
    note: Optional[str] = None,
    source: Optional[str] = None,
    status: Optional[str] = None,
    project_id: Optional[str] = None,
) -> dict[str, Any]:
    if status is not None and status not in STATUSES:
        raise ValueError(f"未知状态：{status}")
    with _lock:
        items = _read()
        item = next((entry for entry in items if entry.get("id") == idea_id), None)
        if item is None:
            raise KeyError(idea_id)
        if title is not None:
            title = title.strip()
            if not title:
                raise ValueError("选题名不能为空")
            item["title"] = title
        if note is not None:
            item["note"] = note.strip()
        if source is not None:
            item["source"] = source.strip()
        if status is not None:
            item["status"] = status
        if project_id is not None:
            item["project_id"] = project_id or None
        item["updated_at"] = _now()
        _write(items)
    return item


def delete_idea(idea_id: str) -> bool:
    with _lock:
        items = _read()
        kept = [entry for entry in items if entry.get("id") != idea_id]
        if len(kept) == len(items):
            return False
        _write(kept)
    return True
