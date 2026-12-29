"""Canonical repository paths — single source of truth.

The projects root is the most load-bearing path in the system: checkpoints
are written under it, tool events are attributed against it, and the Backlot
board watches it. Define it once.

Resolution order: ``OPENMONTAGE_PROJECTS_DIR`` env var, then
``paths.projects_dir`` in ``config.yaml``, then ``<repo>/projects``.
"""

from __future__ import annotations

import os
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent


def _configured_projects_dir() -> Path | None:
    """Read ``paths.projects_dir`` from config.yaml, if configured."""
    config_path = REPO_ROOT / "config.yaml"
    if not config_path.exists():
        return None
    import yaml

    raw = yaml.safe_load(config_path.read_text(encoding="utf-8")) or {}
    value = (raw.get("paths") or {}).get("projects_dir")
    return Path(value).expanduser() if value else None


# Overridable for staging/screenshots/tests. Everything — checkpoint writes,
# event attribution, the Backlot board — follows the same root.
PROJECTS_DIR = Path(
    os.environ.get("OPENMONTAGE_PROJECTS_DIR")
    or _configured_projects_dir()
    or (REPO_ROOT / "projects")
)
