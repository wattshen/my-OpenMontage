"""Topic workbench — run a collection strategy, download audio, transcribe.

A run is a folder under ``.backlot/topic_runs/<run_id>/``:

    run.json       status, params, progress, log
    items.json     one row per collected video
    audio/         downloaded audio (bestaudio)
    transcripts/   plain-text transcripts

Each run is built from a platform plus exactly one input: keyword, account,
hot list, or explicit links.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Optional

import requests

from lib.paths import REPO_ROOT

RUNS_DIR = REPO_ROOT / ".backlot" / "topic_runs"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36"
BILI_HEADERS = {"User-Agent": UA, "Referer": "https://www.bilibili.com/"}
WHISPER_MODEL = os.environ.get("OPENMONTAGE_WHISPER_MODEL", "small")
ASR_ENGINE = (os.environ.get("OPENMONTAGE_ASR") or "auto").strip().lower()
SENSEVOICE_DIR = REPO_ROOT / ".backlot" / "models" / "sense-voice"

PLATFORMS = {"bilibili": "B站", "douyin": "抖音"}
MODES = {"keyword": "关键词", "account": "账号", "hot": "热榜", "urls": "链接"}


def _strategy_for(platform: str, mode: str) -> str:
    if mode == "urls":
        return "urls"
    if platform == "bilibili":
        return {
            "keyword": "bilibili_keyword",
            "account": "bilibili_account",
            "hot": "bilibili_popular",
        }[mode]
    if platform == "douyin":
        return {
            "keyword": "douyin_keyword",
            "account": "douyin_user",
            "hot": "douyin_hot",
        }[mode]
    raise ValueError("请选择平台")


def _platform_of(strategy: str) -> str:
    if strategy.startswith("bilibili"):
        return "bilibili"
    if strategy.startswith("douyin"):
        return "douyin"
    return ""


def _mode_of(strategy: str) -> str:
    if strategy == "urls":
        return "urls"
    if "keyword" in strategy:
        return "keyword"
    if strategy in ("bilibili_account", "douyin_user"):
        return "account"
    if strategy in ("bilibili_popular", "douyin_hot"):
        return "hot"
    return ""


def _decorate_run(run: dict[str, Any]) -> dict[str, Any]:
    strategy = str(run.get("strategy") or "")
    if not run.get("platform"):
        run["platform"] = _platform_of(strategy)
    if not run.get("mode"):
        run["mode"] = _mode_of(strategy)
    params = run.setdefault("params", {})
    if not params.get("account"):
        params["account"] = params.get("mid") or params.get("url") or ""
    return run


_write_lock = threading.Lock()
_worker_lock = threading.Lock()
_bili_session: Optional[requests.Session] = None


def _allocate_run_id() -> str:
    day = time.strftime("%Y%m%d")
    RUNS_DIR.mkdir(parents=True, exist_ok=True)
    with _write_lock:
        used = []
        for entry in RUNS_DIR.iterdir():
            if not entry.is_dir() or not entry.name.startswith(day + "-"):
                continue
            tail = entry.name[len(day) + 1:]
            if tail.isdigit():
                used.append(int(tail))
        seq = max(used, default=0) + 1
        if seq > 999:
            raise RuntimeError("今天的任务编号已用完")
        run_id = f"{day}-{seq:03d}"
        (RUNS_DIR / run_id).mkdir(parents=True, exist_ok=True)
        return run_id


def _bili_get(url: str, params: dict[str, Any]) -> dict[str, Any]:
    """B站接口需要 buvid3 cookie，否则会返回 412；失效时换一个重试一次。"""
    global _bili_session
    for attempt in range(2):
        if _bili_session is None:
            _bili_session = requests.Session()
            _bili_session.headers.update(BILI_HEADERS)
            _bili_session.cookies.set(
                "buvid3", f"{uuid.uuid4().hex.upper()}infoc", domain=".bilibili.com"
            )
        try:
            res = _bili_session.get(url, params=params, timeout=20)
            res.raise_for_status()
            return res.json()
        except requests.HTTPError as exc:
            if exc.response is not None and exc.response.status_code == 412 and attempt == 0:
                _bili_session = None
                continue
            raise
    raise RuntimeError("B站接口不可用")


def _now() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def _run_dir(run_id: str) -> Path:
    return RUNS_DIR / run_id


def _write_json(path: Path, data: Any) -> None:
    with _write_lock:
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, path)


def _read_json(path: Path, default: Any) -> Any:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return default


def _log(run_dir: Path, message: str) -> None:
    run = _read_json(run_dir / "run.json", {})
    log = run.get("log") or []
    log.append(f"{time.strftime('%H:%M:%S')} {message}")
    run["log"] = log[-200:]
    _write_json(run_dir / "run.json", run)


def _clean_title(value: str) -> str:
    return re.sub(r"<[^>]+>", "", value or "").replace("&quot;", '"').strip()


def _parse_bili_duration(value: Any) -> Optional[int]:
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str) and ":" in value:
        parts = [int(part) for part in value.split(":") if part.isdigit()]
        seconds = 0
        for part in parts:
            seconds = seconds * 60 + part
        return seconds
    return None


def _bili_item(raw: dict[str, Any], source: str) -> dict[str, Any]:
    bvid = raw.get("bvid") or ""
    stat = raw.get("stat") or {}
    owner = raw.get("owner") or {}
    duration = _parse_bili_duration(raw.get("duration"))
    pubdate = raw.get("pubdate")
    return {
        "id": bvid,
        "title": _clean_title(raw.get("title") or ""),
        "author": owner.get("name") or raw.get("author") or "",
        "url": (
            f"https://www.bilibili.com/video/{bvid}"
            if bvid
            else (raw.get("arcurl") or raw.get("url") or "")
        ),
        "duration": duration,
        "views": stat.get("view") if stat else raw.get("play"),
        "likes": stat.get("like") if stat else None,
        "published": time.strftime("%Y-%m-%d", time.localtime(pubdate)) if isinstance(pubdate, (int, float)) else None,
        "cover": raw.get("pic") or "",
        "source": source,
    }


def _collect_bilibili_keyword(keyword: str) -> list[dict[str, Any]]:
    data = _bili_get(
        "https://api.bilibili.com/x/web-interface/search/type",
        params={"search_type": "video", "keyword": keyword, "page": 1},
    )
    if data.get("code") != 0:
        raise RuntimeError(data.get("message") or f"B站搜索失败：{data.get('code')}")
    rows = ((data.get("data") or {}).get("result") or [])
    # Search results also carry paid-course and ad cards, which have no bvid
    # and cannot be downloaded.
    items = [
        item
        for item in (_bili_item(row, "bilibili_search") for row in rows if row.get("bvid"))
        if item.get("id")
    ]
    items.sort(key=lambda item: item.get("views") or 0, reverse=True)
    return items


def _collect_bilibili_popular() -> list[dict[str, Any]]:
    data = _bili_get(
        "https://api.bilibili.com/x/web-interface/popular",
        params={"ps": 50, "pn": 1},
    )
    if data.get("code") != 0:
        raise RuntimeError(data.get("message") or f"B站热门失败：{data.get('code')}")
    rows = ((data.get("data") or {}).get("list") or [])
    return [_bili_item(row, "bilibili_popular") for row in rows if row.get("bvid")]


def _bili_view(url: str) -> Optional[dict[str, Any]]:
    match = re.search(r"(BV[0-9A-Za-z]+)", url)
    if not match:
        return None
    data = _bili_get(
        "https://api.bilibili.com/x/web-interface/view",
        params={"bvid": match.group(1)},
    )
    if data.get("code") != 0:
        return None
    return _bili_item(data.get("data") or {}, "bilibili_url")


def _subtitle_cues(url: str) -> list[dict[str, Any]]:
    if not url:
        return []
    res = requests.get(url, headers=BILI_HEADERS, timeout=20)
    res.raise_for_status()
    body = (res.json() or {}).get("body") or []
    cues = []
    for row in body:
        text = str(row.get("content") or "").strip()
        if text:
            cues.append({
                "from": float(row.get("from") or 0),
                "to": float(row.get("to") or 0),
                "text": text,
            })
    return cues


def _srt_time(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    hours, ms = divmod(ms, 3600000)
    minutes, ms = divmod(ms, 60000)
    secs, ms = divmod(ms, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def _to_srt(cues: list[dict[str, Any]]) -> str:
    blocks = []
    for number, cue in enumerate(cues, 1):
        blocks.append(
            f"{number}\n{_srt_time(cue['from'])} --> {_srt_time(cue['to'])}\n{cue['text']}\n"
        )
    return "\n".join(blocks)


def _bili_subtitle_cues(bvid: str, known_url: str = "") -> list[dict[str, Any]]:
    """登录态下由 ego 给出字幕地址；未提供时退回匿名查询。"""
    url = known_url
    if not url:
        view = _bili_get(
            "https://api.bilibili.com/x/web-interface/view", {"bvid": bvid}
        )
        if view.get("code") != 0:
            return []
        data = view.get("data") or {}
        pages = data.get("pages") or []
        cid = (pages[0] or {}).get("cid") if pages else data.get("cid")
        if not cid:
            return []
        info = _bili_get(
            "https://api.bilibili.com/x/player/v2", {"bvid": bvid, "cid": cid}
        )
        subs = ((info.get("data") or {}).get("subtitle") or {}).get("subtitles") or []
        if not subs:
            return []
        url = str(subs[0].get("subtitle_url") or "")
    if url.startswith("//"):
        url = "https:" + url
    return _subtitle_cues(url)


def _ytdlp_meta(url: str) -> Optional[dict[str, Any]]:
    import yt_dlp

    try:
        info = yt_dlp.YoutubeDL(
            {"quiet": True, "no_warnings": True, "skip_download": True, "noplaylist": True}
        ).extract_info(url, download=False)
    except Exception:
        return None
    upload_date = info.get("upload_date")
    published = (
        f"{upload_date[:4]}-{upload_date[4:6]}-{upload_date[6:8]}"
        if isinstance(upload_date, str) and len(upload_date) == 8
        else None
    )
    return {
        "id": info.get("id") or "",
        "title": info.get("title") or "",
        "author": info.get("uploader") or info.get("channel") or "",
        "url": info.get("webpage_url") or url,
        "duration": int(info["duration"]) if info.get("duration") else None,
        "views": info.get("view_count"),
        "likes": info.get("like_count"),
        "published": published,
        "cover": info.get("thumbnail") or "",
        "source": "url",
    }


def _collect_urls(urls: list[str]) -> list[dict[str, Any]]:
    cleaned = [url.strip() for url in urls if url.strip()]
    douyin = _douyin_map([url for url in cleaned if "douyin.com" in url])
    items: list[dict[str, Any]] = []
    for url in cleaned:
        if url in douyin:
            items.append(douyin[url])
            continue
        meta = _bili_view(url) if "bilibili.com" in url else None
        meta = meta or _ytdlp_meta(url)
        if meta is None:
            items.append({
                "id": "",
                "title": url,
                "author": "",
                "url": url,
                "duration": None,
                "views": None,
                "likes": None,
                "published": None,
                "cover": "",
                "source": "url",
                "error": "无法读取视频信息（可能需要登录或链接无效）",
            })
        else:
            items.append(meta)
    return items


def _douyin_items(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    items = []
    for row in rows:
        item = {
            "id": (re.search(r"/video/(\d+)", row.get("url") or "") or [None, ""])[1],
            "title": row.get("title") or row.get("url") or "",
            "author": "",
            "url": row.get("url") or "",
            "duration": row.get("duration"),
            "views": None,
            "likes": None,
            "published": None,
            "cover": "",
            "source": "douyin",
        }
        if row.get("src"):
            item["video_src"] = row["src"]
        else:
            item["error"] = "页面上没有播放地址（可能需要登录抖音）"
        items.append(item)
    return items


def _douyin_map(links: list[str]) -> dict[str, dict[str, Any]]:
    if not links:
        return {}
    from backlot import browser

    return {item["url"]: item for item in _douyin_items(browser.douyin_videos(links))}


def _collect_douyin_user(url: str, limit: int) -> list[dict[str, Any]]:
    from backlot import browser

    pool = min(30, max(limit * 3, limit + 5))
    data = browser.douyin_links(url, pool)
    links = data.get("links") or []
    if not links:
        raise RuntimeError("主页没有读到作品：确认链接正确，或先在 ego 浏览器登录抖音")
    items = _douyin_items(browser.douyin_videos(links[:pool]))
    for item in items:
        item["author"] = data.get("author") or ""
        item["source"] = "douyin_user"
    return items


def _collect_douyin_keyword(keyword: str, limit: int) -> list[dict[str, Any]]:
    from backlot import browser

    pool = min(20, max(limit * 3, limit + 5))
    data = browser.douyin_search(keyword, pool)
    links = data.get("links") or []
    if not links:
        raise RuntimeError("抖音搜索没有返回结果：确认 ego 浏览器已登录抖音")
    return _douyin_items(browser.douyin_videos(links[:pool]))


def _collect_douyin_hot(limit: int) -> list[dict[str, Any]]:
    res = requests.get(
        "https://www.douyin.com/aweme/v1/web/hot/search/list/",
        headers=BILI_HEADERS | {"Referer": "https://www.douyin.com/"},
        timeout=20,
    )
    res.raise_for_status()
    words = ((res.json().get("data") or {}).get("word_list") or [])[:limit]
    from urllib.parse import quote

    return [
        {
            "id": str(word.get("sentence_id") or ""),
            "title": word.get("word") or "",
            "author": f"热度 {word.get('hot_value') or 0}",
            "url": f"https://www.douyin.com/search/{quote(word.get('word') or '')}",
            "duration": None,
            "views": word.get("hot_value"),
            "likes": None,
            "published": None,
            "cover": "",
            "source": "douyin_hot",
            "kind": "hot",
        }
        for word in words
    ]


def _collect_bilibili_account(mid: str, limit: int) -> list[dict[str, Any]]:
    import yt_dlp

    match = re.search(r"(\d+)", mid)
    if not match:
        raise ValueError("UP 主 UID 解析失败，请填主页链接或数字 UID")
    uid = match.group(1)
    depth = min(50, max(limit, 30))
    opts = {
        "quiet": True,
        "no_warnings": True,
        "extract_flat": "in_playlist",
        "playlistend": depth,
        "skip_download": True,
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(f"https://space.bilibili.com/{uid}/video", download=False)
    ids = [entry.get("id") for entry in (info.get("entries") or []) if entry.get("id")]
    if not ids:
        raise RuntimeError("没有读到该 UP 主的投稿")

    items = []
    for bvid in ids[:depth]:
        meta = _bili_view(f"https://www.bilibili.com/video/{bvid}")
        if meta:
            meta["source"] = "bilibili_account"
            items.append(meta)
    items.sort(key=lambda item: item.get("views") or 0, reverse=True)
    return items


def _download_audio(url: str, target: Path) -> Path:
    import yt_dlp

    opts = {
        "quiet": True,
        "no_warnings": True,
        "format": "bestaudio/best",
        "noplaylist": True,
        "socket_timeout": 30,
        "retries": 3,
        "outtmpl": str(target.with_suffix(".%(ext)s")),
    }
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(url, download=True)
    path = Path(ydl.prepare_filename(info))
    if not path.exists():
        raise RuntimeError("音频下载失败")
    return path


def _download_media(url: str, target: Path) -> Path:
    """抖音 CDN 直链：只抽音轨；抽不出来再退回整段下载。"""
    target.parent.mkdir(parents=True, exist_ok=True)
    audio = target.with_suffix(".m4a")
    audio.unlink(missing_ok=True)
    cmd = [
        "ffmpeg", "-y", "-nostdin", "-loglevel", "error",
        "-rw_timeout", "30000000",
        "-headers", f"Referer: https://www.douyin.com/\r\nUser-Agent: {UA}\r\n",
        "-i", url, "-vn", "-acodec", "copy", str(audio),
    ]
    proc = None
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=600)
    except (OSError, subprocess.TimeoutExpired):
        proc = None
    if proc is not None and proc.returncode == 0 and audio.is_file() and audio.stat().st_size:
        return audio
    audio.unlink(missing_ok=True)

    res = requests.get(
        url,
        headers={"User-Agent": UA, "Referer": "https://www.douyin.com/"},
        stream=True,
        timeout=120,
    )
    res.raise_for_status()
    path = target.with_suffix(".mp4")
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as fh:
        for chunk in res.iter_content(chunk_size=1 << 20):
            fh.write(chunk)
    if not path.exists() or path.stat().st_size == 0:
        raise RuntimeError("媒体下载失败")
    return path


def _resolve_engine() -> str:
    if ASR_ENGINE in {"sensevoice", "whisper"}:
        return ASR_ENGINE
    return "sensevoice" if (SENSEVOICE_DIR / "model.int8.onnx").is_file() else "whisper"


def _load_asr() -> tuple[str, Any]:
    engine = _resolve_engine()
    if engine == "sensevoice":
        import sherpa_onnx

        return engine, sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(SENSEVOICE_DIR / "model.int8.onnx"),
            tokens=str(SENSEVOICE_DIR / "tokens.txt"),
            use_itn=True,
            language="auto",
            num_threads=min(8, os.cpu_count() or 4),
        )
    return engine, _whisper()


_whisper_model: Any = None


def _whisper() -> Any:
    global _whisper_model
    if _whisper_model is None:
        from faster_whisper import WhisperModel

        os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
        _whisper_model = WhisperModel(WHISPER_MODEL, device="cpu", compute_type="int8")
    return _whisper_model


def _decode_audio(audio: Path) -> tuple[int, Any]:
    import av
    import numpy as np

    chunks = []
    with av.open(str(audio)) as container:
        if not container.streams.audio:
            raise RuntimeError("这个文件没有音轨（抖音只取到了画面轨）")
        stream = container.streams.audio[0]
        resampler = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in container.decode(stream):
            for resampled in resampler.resample(frame):
                chunks.append(resampled.to_ndarray().reshape(-1))
    return 16000, np.concatenate(chunks).astype(np.float32) / 32768.0


def _transcribe(engine: str, model: Any, audio: Path) -> tuple[str, str]:
    """Return (engine_used, text)."""
    if engine == "sensevoice":
        sample_rate, samples = _decode_audio(audio)
        stream = model.create_stream()
        stream.accept_waveform(sample_rate, samples)
        model.decode_stream(stream)
        result = stream.result
        text = result.text.strip()
        # SenseVoice is strong on Chinese and weak on English; reroute English
        # audio to Whisper, which is the opposite. Its language tag misfires on
        # Chinese audio with an English intro, so also require mostly-ASCII text.
        if text and "en" in (result.lang or "") and _ascii_ratio(text) > 0.7:
            try:
                return "whisper", _whisper_text(audio)
            except Exception:
                pass
        return engine, text
    return "whisper", _whisper_text(audio)


def _ascii_ratio(text: str) -> float:
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return 0.0
    return sum(1 for ch in letters if ch.isascii()) / len(letters)


def _whisper_text(audio: Path) -> str:
    segments, _info = _whisper().transcribe(
        str(audio), vad_filter=True, beam_size=1, condition_on_previous_text=False
    )
    lines = [segment.text.strip() for segment in segments if segment.text.strip()]
    return "\n".join(lines)


def _update_run(run_dir: Path, **changes: Any) -> dict[str, Any]:
    run = _read_json(run_dir / "run.json", {})
    run.update(changes)
    _write_json(run_dir / "run.json", run)
    return run


def _import_ideas(items: list[dict[str, Any]]) -> None:
    from backlot.ideas import add_idea

    for item in items:
        title = str(item.get("title") or item.get("url") or "").strip()
        if not title:
            continue
        try:
            add_idea(title, "", str(item.get("url") or ""))
        except ValueError:
            continue


def _execute(run_id: str) -> None:
    run_dir = _run_dir(run_id)
    run = _read_json(run_dir / "run.json", {})
    params = run.get("params") or {}
    strategy = run.get("strategy")
    limit = max(1, int(params.get("limit") or 10))
    max_duration = int(params.get("max_duration") or 0)

    try:
        _update_run(run_dir, status="running", started_at=_now(), current="采集候选视频")
        if strategy == "bilibili_keyword":
            items = _collect_bilibili_keyword(params.get("keyword") or "")
        elif strategy == "bilibili_popular":
            items = _collect_bilibili_popular()
        elif strategy == "bilibili_account":
            items = _collect_bilibili_account(params.get("account") or params.get("mid") or "", limit)
        elif strategy == "douyin_user":
            items = _collect_douyin_user(params.get("account") or params.get("url") or "", limit)
        elif strategy == "douyin_keyword":
            items = _collect_douyin_keyword(params.get("keyword") or "", limit)
        elif strategy == "douyin_hot":
            items = _collect_douyin_hot(limit)
        elif strategy == "urls":
            raw = params.get("urls") or ""
            items = _collect_urls(raw.splitlines() if isinstance(raw, str) else list(raw))
        else:
            raise RuntimeError(f"未知采集方式：{strategy}")

        if max_duration:
            items = [item for item in items if not item.get("duration") or item["duration"] <= max_duration]
        items = items[:limit]
        if not items:
            raise RuntimeError("没有采集到符合条件的视频（可放宽时长上限或换关键词）")

        for index, item in enumerate(items):
            item.update({"index": index, "status": "pending", "error": item.get("error"), "transcript_chars": 0})
        _write_json(run_dir / "items.json", items)
        _update_run(run_dir, total=len(items), done=0, failed=0, current="准备转写")
        unit = "条热榜词条" if strategy == "douyin_hot" else "条视频"
        _log(run_dir, f"采集到 {len(items)} {unit}（请求上限 {limit} 条）")
        _import_ideas(items)

        engine, model = _load_asr()
        _update_run(run_dir, asr=engine)
        _log(run_dir, f"语音识别引擎：{engine}")

        sub_urls: dict[str, str] = {}
        bvids = [str(it.get("id")) for it in items if str(it.get("id") or "").startswith("BV")]
        if bvids:
            try:
                from backlot import browser

                sub_urls = browser.bili_subtitle_urls(bvids)
                hit = sum(1 for url in sub_urls.values() if url)
                _log(run_dir, f"B站字幕：{hit}/{len(bvids)} 条可用")
            except Exception as exc:
                _log(run_dir, f"B站字幕不可用：{str(exc)[:120]}")

        done = failed = 0
        for item in items:
            if _read_json(run_dir / "run.json", {}).get("cancel"):
                _update_run(run_dir, status="cancelled", finished_at=_now(), current="已取消")
                _log(run_dir, "用户取消")
                return
            if item.get("kind") == "hot":
                item.update({"status": "done", "transcript_chars": 0})
                done += 1
                _write_json(run_dir / "items.json", items)
                _update_run(run_dir, done=done, failed=failed)
                continue
            if item.get("error"):
                item["status"] = "failed"
                failed += 1
                _write_json(run_dir / "items.json", items)
                _update_run(run_dir, done=done, failed=failed)
                continue

            item["status"] = "transcribing"
            _write_json(run_dir / "items.json", items)
            _update_run(run_dir, current=item.get("title") or item.get("url") or "")
            try:
                text = ""
                used_engine = ""
                audio = None
                bvid = str(item.get("id") or "")
                if bvid.startswith("BV"):
                    _log(run_dir, f"读取字幕：{item.get('title') or item.get('url')}")
                    try:
                        cues = _bili_subtitle_cues(bvid, sub_urls.get(bvid) or "")
                    except Exception as exc:
                        _log(run_dir, f"字幕不可用：{str(exc)[:120]}")
                        cues = []
                    if cues:
                        text = "\n".join(cue["text"] for cue in cues)
                        used_engine = "bilibili_subtitle"
                        srt_path = run_dir / "transcripts" / f"{item['index']:02d}.srt"
                        srt_path.parent.mkdir(parents=True, exist_ok=True)
                        srt_path.write_text(_to_srt(cues), encoding="utf-8")
                        item["srt_file"] = f"transcripts/{item['index']:02d}.srt"
                        _log(run_dir, f"字幕命中：{len(text)} 字")
                if not text.strip():
                    _log(run_dir, f"下载音频：{item.get('title') or item.get('url')}")
                    target = run_dir / "audio" / f"{item['index']:02d}"
                    if item.get("video_src"):
                        audio = _download_media(item["video_src"], target)
                    else:
                        audio = _download_audio(item["url"], target)
                    _log(run_dir, f"转写：{item.get('title') or item.get('url')}")
                    used_engine, text = _transcribe(engine, model, audio)
                transcript_path = run_dir / "transcripts" / f"{item['index']:02d}.txt"
                transcript_path.parent.mkdir(parents=True, exist_ok=True)
                transcript_path.write_text(text, encoding="utf-8")
                item.update({
                    "status": "done" if text.strip() else "no_speech",
                    "transcript_chars": len(text),
                    "transcript_file": f"transcripts/{item['index']:02d}.txt",
                    "asr": used_engine,
                })
                if audio is not None:
                    item["media_file"] = audio.relative_to(run_dir).as_posix()
                done += 1
                _log(run_dir, f"完成：{len(text)} 字（{used_engine}）")
            except Exception as exc:  # one bad video must not kill the run
                item.update({"status": "failed", "error": str(exc)[:300]})
                failed += 1
                _log(run_dir, f"失败：{str(exc)[:160]}")
            _write_json(run_dir / "items.json", items)
            _update_run(run_dir, done=done, failed=failed)

        _update_run(
            run_dir,
            status="done",
            finished_at=_now(),
            current="",
            done=done,
            failed=failed,
        )
        _log(run_dir, f"结束：成功 {done}，失败 {failed}")
    except Exception as exc:
        _update_run(run_dir, status="failed", finished_at=_now(), error=str(exc)[:500])
        _log(run_dir, f"失败：{str(exc)[:200]}")


def create_run(
    platform: str,
    keyword: str = "",
    account: str = "",
    hot: bool = False,
    urls: str = "",
    limit: int = 10,
    max_duration: int = 600,
    expect: Optional[list[str]] = None,
) -> dict[str, Any]:
    platform = (platform or "").strip().lower()
    if platform not in PLATFORMS:
        raise ValueError("请选择平台")
    keyword = (keyword or "").strip()
    account = (account or "").strip()
    urls = (urls or "").strip()
    modes = [
        name
        for name, active in (
            ("keyword", bool(keyword)),
            ("account", bool(account)),
            ("hot", bool(hot)),
            ("urls", bool(urls)),
        )
        if active
    ]
    if not modes:
        raise ValueError("请填写关键词、账号、链接，或勾选热榜")
    if len(modes) > 1:
        raise ValueError("关键词、账号、热榜、链接 只能填一个")
    mode = modes[0]
    strategy = _strategy_for(platform, mode)
    params = {
        "platform": "" if mode == "urls" else platform,
        "keyword": keyword,
        "account": account,
        "hot": bool(hot),
        "urls": urls,
        "limit": max(1, int(limit or 10)),
        "max_duration": max(0, int(max_duration or 0)),
        "expect": expect or [],
    }

    run_id = _allocate_run_id()
    run_dir = _run_dir(run_id)
    run_dir.mkdir(parents=True, exist_ok=True)
    run = {
        "id": run_id,
        "strategy": strategy,
        "platform": platform if mode != "urls" else "",
        "mode": mode,
        "label": MODES[mode] if mode == "urls" else f"{PLATFORMS[platform]} · {MODES[mode]}",
        "params": params,
        "status": "queued",
        "created_at": _now(),
        "started_at": None,
        "finished_at": None,
        "total": 0,
        "done": 0,
        "failed": 0,
        "current": "",
        "cancel": False,
        "error": None,
        "log": [],
    }
    _write_json(run_dir / "run.json", run)
    _write_json(run_dir / "items.json", [])

    if not _worker_lock.acquire(blocking=False):
        raise RuntimeError("已有任务在执行，等它结束再开新的")

    def worker() -> None:
        try:
            _execute(run_id)
        finally:
            _worker_lock.release()

    threading.Thread(target=worker, daemon=True).start()
    return run


def list_runs(limit: int = 20) -> list[dict[str, Any]]:
    if not RUNS_DIR.is_dir():
        return []
    runs = []
    for entry in sorted(RUNS_DIR.iterdir(), reverse=True):
        if entry.is_dir():
            run = _read_json(entry / "run.json", None)
            if run:
                runs.append(_decorate_run(run))
    runs.sort(key=lambda run: run.get("created_at") or "", reverse=True)
    return runs[:limit]


def get_run(run_id: str) -> Optional[dict[str, Any]]:
    if "/" in run_id or "\\" in run_id or run_id in (".", ".."):
        return None
    run_dir = _run_dir(run_id)
    run = _read_json(run_dir / "run.json", None)
    if not run:
        return None
    _decorate_run(run)
    run["items"] = _read_json(run_dir / "items.json", [])
    return run


def get_transcript(run_id: str, index: int) -> Optional[str]:
    if "/" in run_id or "\\" in run_id:
        return None
    path = _run_dir(run_id) / "transcripts" / f"{index:02d}.txt"
    try:
        return path.read_text(encoding="utf-8")
    except OSError:
        return None


def _item_file(run_id: str, index: int, field: str) -> Optional[Path]:
    if "/" in run_id or "\\" in run_id:
        return None
    run_dir = _run_dir(run_id)
    items = _read_json(run_dir / "items.json", [])
    item = next((row for row in items if row.get("index") == index), None)
    rel = (item or {}).get(field) or ""
    if not rel:
        return None
    path = (run_dir / rel).resolve()
    if run_dir.resolve() not in path.parents or not path.is_file():
        return None
    return path


def get_srt(run_id: str, index: int) -> Optional[Path]:
    return _item_file(run_id, index, "srt_file")


def get_media(run_id: str, index: int) -> Optional[Path]:
    return _item_file(run_id, index, "media_file")


def cancel_run(run_id: str) -> bool:
    run_dir = _run_dir(run_id)
    run = _read_json(run_dir / "run.json", None)
    if not run:
        return False
    if run.get("status") in {"queued", "running"}:
        _update_run(run_dir, cancel=True)
        return True
    return False
