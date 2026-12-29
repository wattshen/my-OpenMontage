"""Backlot server — FastAPI app: board state API, SSE change feed, media.

The watcher observes ``projects/`` with watchfiles; on any change it bumps a
per-project version and wakes SSE subscribers, who tell the browser to
refetch state. Write paths are ``POST /api/projects`` (scaffold a research
placeholder) and ``POST /api/project/{id}/start`` (promote it to production).
"""

from __future__ import annotations

import asyncio
import json
import re
import time
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backlot.ideas import add_idea, delete_idea, list_ideas, update_idea
from backlot.topics import (
    RUNS_DIR,
    cancel_run,
    create_run,
    get_media,
    get_run,
    get_srt,
    get_transcript,
    list_runs,
)
from backlot.state import (
    PROJECTS_DIR,
    REPO_ROOT,
    list_projects,
    load_board_state,
    series_from_disk,
    summarize_project,
)
from lib.checkpoint import (
    CheckpointValidationError,
    get_pipeline_stages,
    init_project,
)
from lib.pipeline_loader import list_pipelines
from lib.voice_config import (
    SCENARIO_VALUES,
    effective_voice_default,
    load_voice_config,
    provider_catalog,
    provider_key,
    save_adapter_draft,
    update_provider,
    scenario_presets,
    save_voice_config,
)
from styles.playbook_loader import list_playbooks

UI_DIR = Path(__file__).resolve().parent / "ui"
THUMB_CACHE_DIR = REPO_ROOT / ".backlot" / "thumbs"
THUMB_WIDTHS = (320, 640, 960)

# Paths inside a project whose changes are pure noise for the board.
_IGNORE_PARTS = {"node_modules", ".git", "__pycache__", ".cache"}

SSE_HEARTBEAT_SECONDS = 15

_PROJECT_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,63}$")


def _tts_provider_choices() -> list[dict]:
    """Curated narration choices for the new-project form."""
    return [
        {"value": "auto", "label": "自动打分（推荐）", "hint": "按质量 / 成本 / 延迟评分"},
        *(
            {"value": item["value"], "label": item["label"], "hint": item["hint"]}
            for item in provider_catalog()
        ),
    ]


def _tts_scenario_choices() -> list[dict]:
    """Scenario choices with the provider/model currently mapped to each."""
    config = load_voice_config()
    catalog = {item["value"]: item for item in provider_catalog()}
    choices = [{
        "value": "auto",
        "label": "未指定（按原有打分）",
        "hint": "不按场景映射，交给评分器",
    }]
    for scenario in scenario_presets():
        mapping = config.get("scenarios", {}).get(scenario["value"], {})
        provider = mapping.get("provider") or scenario["provider"]
        model = mapping["model"] if "model" in mapping else scenario["model"]
        detail = catalog.get(provider, {}).get("label", provider)
        if model:
            detail += f" · {model}"
        if scenario["value"] == "voice-clone" and not (
            mapping.get("voice") or mapping.get("ref_audio_path")
        ):
            detail += " · 未配置音色"
        choices.append({
            "value": scenario["value"],
            "label": f"{scenario['order']:02d} {scenario['label']}",
            "hint": detail,
        })
    return choices


class NewProjectBody(BaseModel):
    """The structured part of a request sheet; the rest is free text."""

    title: str
    topic: str
    pipeline_type: Optional[str] = None
    project_id: Optional[str] = None
    mode: str = "start"
    research_objects: list[str] = []
    reference_videos: list[str] = []
    style_playbook: Optional[str] = None
    requirements: Optional[str] = None
    target_platform: Optional[str] = None
    target_duration_seconds: Optional[float] = None
    target_audience: Optional[str] = None
    budget_usd: Optional[float] = None
    allow_paid_apis: bool = True
    tts_scenario: str = "auto"
    tts_provider: str = "auto"
    references: list[str] = []
    source_ideas: list[dict[str, Any]] = []
    background: Optional[dict[str, Any]] = None


class StartProjectBody(BaseModel):
    """Production choices supplied after the research placeholder is created."""

    pipeline_type: str
    style_playbook: Optional[str] = None
    requirements: Optional[str] = None
    target_platform: Optional[str] = None
    target_duration_seconds: Optional[float] = None
    target_audience: Optional[str] = None
    budget_usd: Optional[float] = None
    allow_paid_apis: bool = True
    tts_scenario: str = "auto"
    tts_provider: str = "auto"
    research_angle: Optional[str] = None
    references: list[str] = []


class VoiceSettingsBody(BaseModel):
    default_provider: str = "auto"
    scenarios: dict[str, dict[str, str]] = Field(default_factory=dict)
    defaults: dict[str, dict[str, str]] = Field(default_factory=dict)


class AdapterDraftBody(BaseModel):
    provider: str
    supplier_name: str
    endpoint: str
    auth_header: str = "Authorization"
    auth_prefix: str = "Bearer"
    key_env: str = ""
    api_key: str = ""
    models: list[str] = Field(default_factory=list)
    voice_field: str = "voice"
    request_example: str = ""
    response_kind: str = "binary"
    output_format: str = "mp3"
    notes: str = ""


class ProviderEditBody(BaseModel):
    supplier_name: str
    endpoint: str
    models: list[str] = Field(default_factory=list)
    voice_field: str = ""
    api_key: str = ""


class IdeaBody(BaseModel):
    title: str
    note: str = ""
    source: str = ""


class IdeaUpdateBody(BaseModel):
    title: Optional[str] = None
    note: Optional[str] = None
    source: Optional[str] = None
    status: Optional[str] = None
    project_id: Optional[str] = None


class TopicRunBody(BaseModel):
    platform: str
    keyword: str = ""
    account: str = ""
    hot: bool = False
    urls: str = ""
    limit: int = 10
    max_duration: int = 600
    expect: list[str] = Field(default_factory=list)


def _derive_project_id(title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:48].strip("-")
    return slug if len(slug) >= 3 else "proj-" + time.strftime("%Y%m%d-%H%M%S")


def _adopt_research_checkpoint(project_dir: Path, pipeline_type: str) -> None:
    """Carry a completed research checkpoint into the production pipeline."""
    path = project_dir / "checkpoint_research.json"
    if not path.is_file() or "research" not in get_pipeline_stages(pipeline_type):
        return
    try:
        checkpoint = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return
    if not isinstance(checkpoint, dict) or checkpoint.get("pipeline_type") != "research":
        return
    checkpoint["pipeline_type"] = pipeline_type
    path.write_text(
        json.dumps(checkpoint, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def _ui_html(name: str, assets: tuple[str, ...]) -> HTMLResponse:
    html = (UI_DIR / name).read_text(encoding="utf-8")
    for asset in assets:
        path = UI_DIR / asset
        if path.is_file():
            version = str(int(path.stat().st_mtime))
            html = html.replace(f"/ui/{asset}", f"/ui/{asset}?v={version}")
    return HTMLResponse(html)


class ChangeHub:
    """Fan-out of project-change notifications to SSE subscribers.

    Subscriptions are filtered: a board subscribed to one project only ever
    receives that project's ids, so unrelated-project bursts can't flood its
    queue and starve out the one notification it actually needs.
    """

    def __init__(self) -> None:
        self._subscribers: dict[asyncio.Queue, Optional[str]] = {}

    def subscribe(self, project_id: Optional[str] = None) -> asyncio.Queue:
        q: asyncio.Queue = asyncio.Queue(maxsize=64)
        self._subscribers[q] = project_id
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self._subscribers.pop(q, None)

    def publish(self, project_id: str) -> None:
        for q, only in list(self._subscribers.items()):
            if only is not None and only != project_id:
                continue
            try:
                q.put_nowait(project_id)
            except asyncio.QueueFull:
                # Queue holds only THIS subscriber's relevant ids, so a full
                # queue already guarantees a pending wake-up → safe to drop.
                pass


hub = ChangeHub()

# Library summaries are expensive to derive (full state parse per project);
# cache per project and invalidate from the watcher.
_summary_cache: dict[str, dict] = {}


def _invalidate_summary(project_id: str) -> None:
    _summary_cache.pop(project_id, None)


def _cached_summaries() -> list[dict]:
    if not PROJECTS_DIR.is_dir():
        return []
    summaries = []
    for entry in sorted(PROJECTS_DIR.iterdir()):
        if not entry.is_dir() or entry.name.startswith(("_", ".")):
            continue
        cached = _summary_cache.get(entry.name)
        if cached is None:
            try:
                cached = summarize_project(entry)
            except Exception:
                cached = {
                    "project_id": entry.name, "title": entry.name,
                    "series": series_from_disk(entry),
                    "pipeline_type": "unknown", "has_pipeline_state": False,
                    "poster": None, "live": False, "last_activity": 0,
                    "active_stage": None, "awaiting_human": False,
                    "stage_states": [], "completed_count": 0,
                    "render_count": 0, "scene_count": 0, "error": "unreadable",
                }
            _summary_cache[entry.name] = cached
        summaries.append(cached)
    summaries.sort(key=lambda s: (not s["live"], -(s["last_activity"] or 0)))
    return summaries


# Watch-loop hot path: pure string comparison, no per-path filesystem calls
# (change batches can be thousands of paths during a render).
import os as _os

_PROJECTS_ROOT_STR = _os.path.normcase(str(PROJECTS_DIR.resolve()))


def _project_of_change(path_str: str) -> Optional[str]:
    """Map a changed filesystem path to a project id (None = irrelevant)."""
    norm = _os.path.normcase(_os.path.normpath(path_str))
    if not norm.startswith(_PROJECTS_ROOT_STR):
        return None
    rel = norm[len(_PROJECTS_ROOT_STR):].lstrip("\\/")
    if not rel:
        return None
    parts = rel.replace("\\", "/").split("/")
    if _IGNORE_PARTS.intersection(parts):
        return None
    return parts[0]


async def _watch_projects() -> None:
    """Background task: watch projects/ and publish debounced changes."""
    try:
        from watchfiles import awatch
    except ImportError:
        return  # watcher unavailable → board still works via manual refresh
    if not PROJECTS_DIR.is_dir():
        return
    async for changes in awatch(PROJECTS_DIR, recursive=True, step=400):
        touched: set[str] = set()
        for _change, path_str in changes:
            pid = _project_of_change(path_str)
            if pid:
                touched.add(pid)
        for pid in touched:
            _invalidate_summary(pid)
            hub.publish(pid)


@asynccontextmanager
async def _lifespan(app: FastAPI):
    """Own and cleanly stop the project watcher with FastAPI's lifespan API."""

    task = asyncio.create_task(_watch_projects())
    app.state.watch_task = task
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


def create_app() -> FastAPI:
    app = FastAPI(title="Backlot", docs_url=None, redoc_url=None, lifespan=_lifespan)

    # ---- API ----------------------------------------------------------

    @app.get("/api/health")
    async def health() -> dict:
        return {"ok": True, "app": "backlot"}

    @app.get("/api/projects")
    async def projects() -> list:
        return await asyncio.to_thread(_cached_summaries)

    @app.get("/api/ideas")
    async def ideas_index() -> list:
        return await asyncio.to_thread(list_ideas)

    @app.post("/api/ideas", status_code=201)
    async def create_idea(body: IdeaBody) -> Any:
        try:
            idea = await asyncio.to_thread(add_idea, body.title, body.note, body.source)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        if idea.get("duplicate"):
            return JSONResponse(status_code=200, content=idea)
        return idea

    @app.patch("/api/ideas/{idea_id}")
    async def patch_idea(idea_id: str, body: IdeaUpdateBody) -> dict:
        try:
            return await asyncio.to_thread(
                update_idea,
                idea_id,
                title=body.title,
                note=body.note,
                source=body.source,
                status=body.status,
                project_id=body.project_id,
            )
        except KeyError:
            raise HTTPException(status_code=404, detail=f"unknown idea: {idea_id}")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.delete("/api/ideas/{idea_id}", status_code=204)
    async def remove_idea(idea_id: str) -> Response:
        removed = await asyncio.to_thread(delete_idea, idea_id)
        if not removed:
            raise HTTPException(status_code=404, detail=f"unknown idea: {idea_id}")
        return Response(status_code=204)

    @app.post("/api/douyin/login")
    async def douyin_login() -> dict:
        from backlot.browser import open_login

        try:
            return {"message": await asyncio.to_thread(open_login)}
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/bilibili/login")
    async def bilibili_login() -> dict:
        from backlot.browser import open_bili_login

        try:
            return {"message": await asyncio.to_thread(open_bili_login)}
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/topic-runs")
    async def topic_runs_index() -> list:
        return await asyncio.to_thread(list_runs)

    @app.post("/api/topic-runs", status_code=201)
    async def topic_run_create(body: TopicRunBody) -> dict:
        try:
            return await asyncio.to_thread(
                create_run,
                body.platform,
                body.keyword,
                body.account,
                body.hot,
                body.urls,
                body.limit,
                body.max_duration,
                body.expect,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except RuntimeError as exc:
            raise HTTPException(status_code=409, detail=str(exc))

    @app.get("/api/topic-runs/{run_id}")
    async def topic_run_detail(run_id: str) -> dict:
        run = await asyncio.to_thread(get_run, run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"unknown run: {run_id}")
        return run

    @app.get("/api/topic-runs/{run_id}/transcripts/{index}")
    async def topic_run_transcript(run_id: str, index: int) -> dict:
        text = await asyncio.to_thread(get_transcript, run_id, index)
        if text is None:
            raise HTTPException(status_code=404, detail="transcript not ready")
        return {"text": text}

    @app.get("/api/topic-runs/{run_id}/srt/{index}")
    async def topic_run_srt(run_id: str, index: int) -> FileResponse:
        path = await asyncio.to_thread(get_srt, run_id, index)
        if path is None:
            raise HTTPException(status_code=404, detail="srt not ready")
        return FileResponse(path, media_type="application/x-subrip", filename=path.name)

    @app.get("/api/topic-runs/{run_id}/media/{index}")
    async def topic_run_media(run_id: str, index: int) -> FileResponse:
        path = await asyncio.to_thread(get_media, run_id, index)
        if path is None:
            raise HTTPException(status_code=404, detail="media not found")
        return FileResponse(path, filename=path.name)

    @app.post("/api/topic-runs/{run_id}/cancel")
    async def topic_run_cancel(run_id: str) -> dict:
        cancelled = await asyncio.to_thread(cancel_run, run_id)
        if not cancelled:
            raise HTTPException(status_code=409, detail="任务不在执行中")
        return {"cancelled": True}

    @app.get("/api/options")
    async def project_options() -> dict:
        """Choices for the new-project form, read from the manifests."""
        return {
            "pipelines": await asyncio.to_thread(list_pipelines),
            "playbooks": await asyncio.to_thread(list_playbooks),
            "tts_scenarios": await asyncio.to_thread(_tts_scenario_choices),
            "tts_providers": await asyncio.to_thread(_tts_provider_choices),
        }

    @app.get("/api/settings/voice")
    async def voice_settings() -> dict:
        def snapshot() -> dict:
            config = load_voice_config()
            return {
                "config": config,
                "catalog": provider_catalog(),
                "scenario_defs": scenario_presets(),
                "effective": effective_voice_default(config),
            }

        return await asyncio.to_thread(snapshot)

    @app.get("/api/settings/voice/key/{provider}")
    async def voice_key(provider: str) -> JSONResponse:
        value = await asyncio.to_thread(provider_key, provider)
        if not value:
            raise HTTPException(status_code=404, detail="该提供商没有配置 Key")
        return JSONResponse(
            {"value": value},
            headers={"Cache-Control": "no-store"},
        )

    @app.post("/api/settings/voice")
    async def update_voice_settings(body: VoiceSettingsBody) -> dict:
        try:
            config = await asyncio.to_thread(
                save_voice_config, body.model_dump()
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        return {
            "config": config,
            "catalog": await asyncio.to_thread(provider_catalog),
            "scenario_defs": await asyncio.to_thread(scenario_presets),
            "effective": await asyncio.to_thread(effective_voice_default, config),
        }

    @app.put("/api/settings/voice/providers/{provider}")
    async def edit_voice_provider(provider: str, body: ProviderEditBody) -> dict:
        try:
            result = await asyncio.to_thread(
                update_provider, {"provider": provider, **body.model_dump()}
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        config = await asyncio.to_thread(load_voice_config)
        return {
            "config": config,
            "catalog": await asyncio.to_thread(provider_catalog),
            "scenario_defs": await asyncio.to_thread(scenario_presets),
            "effective": await asyncio.to_thread(effective_voice_default, config),
            "key_saved": result["key_saved"],
            "key_env": result["key_env"],
        }

    @app.post("/api/settings/voice/adapter-drafts", status_code=201)
    async def create_adapter_draft(body: AdapterDraftBody) -> dict:
        try:
            return await asyncio.to_thread(save_adapter_draft, body.model_dump())
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    _IDEA_RUN_RE = re.compile(r"^\d{8}-\d{3}$")
    _REFERENCE_FILE_MAX = 200 * 1024

    def _stage_source_ideas(project_dir: Path, entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Copy an idea's provenance and transcript into the project workspace."""
        staged: list[dict[str, Any]] = []
        for raw in entries[:10]:
            if not isinstance(raw, dict):
                continue
            idea_id = str(raw.get("idea_id") or "").strip()[:64]
            run_id = str(raw.get("run_id") or "").strip()
            index = raw.get("index")
            files: dict[str, str] = {}
            if idea_id and _IDEA_RUN_RE.match(run_id) and isinstance(index, int) and 0 <= index < 100:
                for kind, name in (("transcript", f"{index:02d}.txt"), ("srt", f"{index:02d}.srt")):
                    source = RUNS_DIR / run_id / "transcripts" / name
                    if not source.is_file() or source.stat().st_size > _REFERENCE_FILE_MAX:
                        continue
                    (project_dir / "references" / idea_id).mkdir(parents=True, exist_ok=True)
                    (project_dir / "references" / idea_id / name).write_bytes(source.read_bytes())
                    files[kind] = f"references/{idea_id}/{name}"
            staged.append({
                "idea_id": idea_id,
                "title": str(raw.get("title") or "").strip()[:300],
                "url": str(raw.get("url") or "").strip()[:500],
                "platform": str(raw.get("platform") or "").strip()[:32],
                "account": str(raw.get("account") or "").strip()[:120],
                "duration": raw.get("duration") if isinstance(raw.get("duration"), (int, float)) else None,
                "views": raw.get("views") if isinstance(raw.get("views"), (int, float)) else None,
                "published": str(raw.get("published") or "").strip()[:32] or None,
                "run_id": run_id[:16],
                "index": index if isinstance(index, int) else None,
                "note": str(raw.get("note") or "").strip()[:2000],
                "files": files,
            })
        return staged


    @app.post("/api/projects", status_code=201)
    async def create_project(body: NewProjectBody) -> dict:
        title = body.title.strip()
        topic = body.topic.strip()
        if not title or not topic:
            raise HTTPException(status_code=400, detail="项目名和调研要求都不能为空")

        mode = (body.mode or "research").strip().lower()
        if mode not in {"research", "start"}:
            raise HTTPException(status_code=400, detail=f"未知创建模式：{mode}")
        is_research = mode == "research"
        pipeline_type = "research" if is_research else (body.pipeline_type or "").strip()
        if not pipeline_type:
            raise HTTPException(status_code=400, detail="启动项目时必须指定 pipeline")
        if pipeline_type not in await asyncio.to_thread(list_pipelines):
            raise HTTPException(status_code=400, detail=f"未知 pipeline：{pipeline_type}")
        if body.style_playbook and body.style_playbook not in await asyncio.to_thread(list_playbooks):
            raise HTTPException(status_code=400, detail=f"未知风格：{body.style_playbook}")
        tts_provider = (body.tts_provider or "auto").strip() or "auto"
        if not re.match(r"^[a-z0-9][a-z0-9._-]{0,63}$", tts_provider):
            raise HTTPException(status_code=400, detail="TTS provider 名称不合法")
        tts_scenario = (body.tts_scenario or "auto").strip() or "auto"
        if tts_scenario != "auto" and tts_scenario not in SCENARIO_VALUES:
            raise HTTPException(status_code=400, detail=f"未知旁白场景：{tts_scenario}")

        project_id = (body.project_id or "").strip() or _derive_project_id(title)
        if not _PROJECT_ID_RE.match(project_id):
            raise HTTPException(
                status_code=400,
                detail="项目 ID 只允许小写字母、数字、- . _，且以字母或数字开头",
            )
        project_dir = PROJECTS_DIR / project_id
        if project_dir.exists():
            raise HTTPException(status_code=409, detail=f"项目已存在：{project_id}")

        request_doc = {
            "version": "1.0",
            "project_id": project_id,
            "title": title,
            "topic": topic,
            "pipeline_type": pipeline_type,
            "production_pipeline_type": None if is_research else pipeline_type,
            "phase": "research" if is_research else "production",
            "started": not is_research,
            "style_playbook": body.style_playbook,
            "requirements": (body.requirements or "").strip() or None,
            "target_platform": (body.target_platform or "").strip() or None,
            "target_duration_seconds": body.target_duration_seconds,
            "target_audience": (body.target_audience or "").strip() or None,
            "budget_usd": body.budget_usd,
            "allow_paid_apis": body.allow_paid_apis,
            "tts_scenario": tts_scenario,
            "tts_provider": tts_provider,
            "research_objects": [r.strip() for r in body.research_objects if r.strip()],
            "reference_videos": [r.strip() for r in body.reference_videos if r.strip()],
            "research_background": body.background or None,
            "references": [r.strip() for r in body.references if r.strip()],
            "created_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        }
        try:
            init_project(
                project_id,
                title=title,
                pipeline_type=pipeline_type,
                style_playbook=body.style_playbook,
            )
        except CheckpointValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

        request_doc["source_ideas"] = _stage_source_ideas(project_dir, body.source_ideas)
        (project_dir / "project_request.json").write_text(
            json.dumps(request_doc, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        _invalidate_summary(project_id)
        hub.publish(project_id)
        return {
            "project_id": project_id,
            "board_url": f"/p/{project_id}",
            "started": not is_research,
            "mode": mode,
            "tts_scenario": tts_scenario,
            "tts_provider": tts_provider,
        }

    @app.post("/api/project/{project_id}/start")
    async def start_project(project_id: str, body: StartProjectBody) -> dict:
        project_dir = _safe_project_dir(project_id)
        pipeline_type = (body.pipeline_type or "").strip()
        if not pipeline_type or pipeline_type == "research":
            raise HTTPException(status_code=400, detail="启动项目必须选择正式 pipeline")
        if pipeline_type not in await asyncio.to_thread(list_pipelines):
            raise HTTPException(status_code=400, detail=f"未知 pipeline：{pipeline_type}")
        if body.style_playbook and body.style_playbook not in await asyncio.to_thread(list_playbooks):
            raise HTTPException(status_code=400, detail=f"未知风格：{body.style_playbook}")
        tts_provider = (body.tts_provider or "auto").strip() or "auto"
        if not re.match(r"^[a-z0-9][a-z0-9._-]{0,63}$", tts_provider):
            raise HTTPException(status_code=400, detail="TTS provider 名称不合法")
        tts_scenario = (body.tts_scenario or "auto").strip() or "auto"
        if tts_scenario != "auto" and tts_scenario not in SCENARIO_VALUES:
            raise HTTPException(status_code=400, detail=f"未知旁白场景：{tts_scenario}")

        request_path = project_dir / "project_request.json"
        try:
            request_doc = json.loads(request_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            raise HTTPException(status_code=400, detail="项目缺少 project_request.json")

        marker_path = project_dir / "project.json"
        try:
            marker = json.loads(marker_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            marker = {}
        if request_doc.get("started") is True and marker.get("pipeline_type") != "research":
            raise HTTPException(status_code=409, detail="项目已经启动")

        _adopt_research_checkpoint(project_dir, pipeline_type)

        now = time.strftime("%Y-%m-%dT%H:%M:%S%z")
        request_doc.update({
            "pipeline_type": pipeline_type,
            "production_pipeline_type": pipeline_type,
            "phase": "production",
            "started": True,
            "style_playbook": body.style_playbook,
            "requirements": (body.requirements or "").strip() or None,
            "target_platform": (body.target_platform or "").strip() or None,
            "target_duration_seconds": body.target_duration_seconds,
            "target_audience": (body.target_audience or "").strip() or None,
            "budget_usd": body.budget_usd,
            "allow_paid_apis": body.allow_paid_apis,
            "tts_scenario": tts_scenario,
            "tts_provider": tts_provider,
            "research_angle": (body.research_angle or "").strip() or None,
            "references": [r.strip() for r in body.references if r.strip()],
            "started_at": now,
        })
        marker["pipeline_type"] = pipeline_type
        marker["updated_at"] = now
        if body.style_playbook:
            marker["style_playbook"] = body.style_playbook
        else:
            marker.pop("style_playbook", None)

        request_path.write_text(
            json.dumps(request_doc, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        marker_path.write_text(
            json.dumps(marker, ensure_ascii=False, indent=2), encoding="utf-8"
        )
        _invalidate_summary(project_id)
        hub.publish(project_id)
        return {
            "project_id": project_id,
            "board_url": f"/p/{project_id}",
            "started": True,
            "pipeline_type": pipeline_type,
        }

    @app.get("/api/project/{project_id}/state")
    async def project_state(project_id: str) -> dict:
        project_dir = _safe_project_dir(project_id)
        return await asyncio.to_thread(load_board_state, project_dir)

    @app.get("/api/project/{project_id}/events")
    async def project_events(project_id: str, request: Request) -> StreamingResponse:
        _safe_project_dir(project_id)  # 404 early for unknown projects

        async def stream():
            q = hub.subscribe(project_id)
            try:
                yield _sse({"type": "hello", "project_id": project_id})
                while True:
                    if await request.is_disconnected():
                        return
                    try:
                        await asyncio.wait_for(q.get(), timeout=SSE_HEARTBEAT_SECONDS)
                    except asyncio.TimeoutError:
                        yield _sse({"type": "heartbeat", "ts": time.time()})
                        continue
                    # Coalesce bursts: drain anything else queued.
                    while not q.empty():
                        try:
                            q.get_nowait()
                        except asyncio.QueueEmpty:
                            break
                    yield _sse({"type": "change", "project_id": project_id})
            finally:
                hub.unsubscribe(q)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        })

    @app.get("/api/library/events")
    async def library_events(request: Request) -> StreamingResponse:
        async def stream():
            q = hub.subscribe()
            try:
                yield _sse({"type": "hello"})
                while True:
                    if await request.is_disconnected():
                        return
                    try:
                        changed = await asyncio.wait_for(q.get(), timeout=SSE_HEARTBEAT_SECONDS)
                    except asyncio.TimeoutError:
                        yield _sse({"type": "heartbeat", "ts": time.time()})
                        continue
                    while not q.empty():
                        try:
                            q.get_nowait()
                        except asyncio.QueueEmpty:
                            break
                    yield _sse({"type": "change", "project_id": changed})
            finally:
                hub.unsubscribe(q)

        return StreamingResponse(stream(), media_type="text/event-stream", headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",
        })

    # ---- Thumbnails (downscaled, cached on disk) ------------------------

    @app.get("/thumb/{project_id}/{file_path:path}")
    async def thumb(project_id: str, file_path: str, w: int = 640) -> FileResponse:
        project_dir = _safe_project_dir(project_id)
        target = (project_dir / file_path).resolve()
        try:
            target.relative_to(project_dir.resolve())
        except ValueError:
            raise HTTPException(status_code=403, detail="path escapes project")
        if not target.is_file():
            raise HTTPException(status_code=404, detail="media not found")
        width = min(THUMB_WIDTHS, key=lambda x: abs(x - w))
        cached = await asyncio.to_thread(_thumbnail_for, target, width)
        if cached is None:
            # Never fall back to raw video bytes for an <img> consumer (F-03);
            # non-thumbable images are safe to serve as-is.
            if target.suffix.lower() in {".mp4", ".webm", ".mov"}:
                raise HTTPException(status_code=404, detail="no poster frame available")
            return FileResponse(target)
        return FileResponse(cached, media_type="image/jpeg")

    # ---- Media (range requests handled by FileResponse) ---------------

    @app.get("/media/{project_id}/{file_path:path}")
    async def media(project_id: str, file_path: str) -> FileResponse:
        project_dir = _safe_project_dir(project_id)
        target = (project_dir / file_path).resolve()
        try:
            target.relative_to(project_dir.resolve())
        except ValueError:
            raise HTTPException(status_code=403, detail="path escapes project")
        if not target.is_file():
            raise HTTPException(status_code=404, detail="media not found")
        return FileResponse(target)

    # ---- UI ------------------------------------------------------------

    @app.get("/p/{project_id}")
    async def board_page(project_id: str) -> HTMLResponse:
        return _ui_html("board.html", ("board.css", "menu.js", "board.js"))

    @app.get("/p/{project_id}/todo")
    async def project_todo_page(project_id: str) -> HTMLResponse:
        return _ui_html("board.html", ("board.css", "menu.js", "board.js"))

    @app.get("/p/{project_path:path}")
    async def board_page_path(project_path: str) -> HTMLResponse:
        return _ui_html("board.html", ("board.css", "menu.js", "board.js"))

    @app.get("/")
    async def library_page() -> HTMLResponse:
        return _ui_html("index.html", ("board.css", "menu.js", "library.js"))

    @app.get("/settings")
    async def settings_page() -> HTMLResponse:
        return _ui_html("settings.html", ("board.css", "menu.js", "settings.js"))

    @app.get("/ideas")
    async def ideas_page() -> HTMLResponse:
        return _ui_html("ideas.html", ("board.css", "menu.js", "ideas.js"))

    @app.get("/topics")
    async def topics_page() -> HTMLResponse:
        return _ui_html("topics.html", ("board.css", "menu.js", "topics.js"))

    if UI_DIR.is_dir():
        app.mount("/ui", StaticFiles(directory=UI_DIR), name="ui")

    # The board is a long-lived SPA: a tab keeps running whatever board.js it
    # loaded, and browsers heuristically cache /ui assets. no-cache forces a
    # conditional revalidation (cheap 304 via ETag) on every load so UI fixes
    # show up on a plain refresh. Media/thumb responses keep normal caching.
    @app.middleware("http")
    async def ui_no_cache(request, call_next):
        response = await call_next(request)
        path = request.url.path
        if (
            path in {"/", "/settings", "/ideas", "/topics"}
            or path.startswith("/ui")
            or path.startswith("/p/")
        ):
            response.headers["Cache-Control"] = "no-cache"
        return response

    # Loopback binding alone does not prevent browser DNS-rebinding requests.
    app.add_middleware(
        TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"], www_redirect=False,
    )
    return app


def _safe_project_dir(project_id: str) -> Path:
    # ':' rejects Windows drive-relative ids like "C:" (PROJECTS_DIR / "C:"
    # collapses back to PROJECTS_DIR itself).
    if any(c in project_id for c in "/\\:") or project_id in (".", ".."):
        raise HTTPException(status_code=400, detail="invalid project id")
    project_dir = PROJECTS_DIR / project_id
    if not project_dir.is_dir():
        raise HTTPException(status_code=404, detail=f"unknown project: {project_id}")
    return project_dir


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload)}\n\n"


def _thumbnail_for(source: Path, width: int) -> Optional[Path]:
    """Downscale an image (or extract a video poster frame) to a cached JPEG."""
    suffix = source.suffix.lower()
    is_image = suffix in {".png", ".jpg", ".jpeg", ".webp", ".gif"}
    is_video = suffix in {".mp4", ".webm", ".mov"}
    if not (is_image or is_video):
        return None
    try:
        import hashlib
        stat = source.stat()
        key = hashlib.sha1(
            f"{source}|{stat.st_mtime_ns}|{stat.st_size}|{width}".encode()
        ).hexdigest()[:20]
        cached = THUMB_CACHE_DIR / f"{key}.jpg"
        if cached.is_file():
            return cached
        THUMB_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        # Unique temp per request — concurrent misses for the same source
        # must not write (and replace from) the same temp file.
        import uuid
        tmp = THUMB_CACHE_DIR / f"{key}.{uuid.uuid4().hex[:8]}.tmp.jpg"
        if is_video:
            import subprocess
            result = subprocess.run(
                ["ffmpeg", "-y", "-loglevel", "error", "-ss", "1.5",
                 "-i", str(source), "-frames:v", "1",
                 "-vf", f"scale={width}:-2", str(tmp)],
                capture_output=True, timeout=30,
            )
            if result.returncode != 0 or not tmp.is_file():
                return None
        else:
            from PIL import Image
            with Image.open(source) as img:
                img = img.convert("RGB")
                img.thumbnail((width, width * 3))
                img.save(tmp, "JPEG", quality=82)
        tmp.replace(cached)
        return cached
    except Exception:
        return None


app = create_app()
