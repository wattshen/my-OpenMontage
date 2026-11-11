"""Douyin scraping through the local ego-browser.

Douyin signs its JSON APIs, so listing, searching, and resolving a play URL
only works from a real browser session. We drive ego-browser (`ego-browser
nodejs`) instead of launching our own Chrome: it runs the user's existing
profile, so a normal logged-in Douyin session is reused.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import uuid
from pathlib import Path
from typing import Any

from lib.paths import REPO_ROOT

EGO_DIR = REPO_ROOT / ".backlot" / "ego"
MARKER = "EGO_RESULT="

_TEMPLATE = """const task = await taskSpace(__NAME__);
const pages = await task.pages();
const page = pages[0] || (await task.newPage());
__BODY__
__FINISH__console.log(__MARKER__ + JSON.stringify(result));
"""

_SCROLL_JS = """for (let i = 0; i < __SCROLLS__; i++) {
  await page.evaluate(() => window.scrollBy(0, 1500));
  await page.waitForTimeout(1800);
}
"""

_LINKS_JS = """const collectLinks = () => page.evaluate(() =>
  [...new Set([...document.querySelectorAll('a[href*="/video/"]')].map((a) => a.href.split('?')[0]))]);
await page.goto(__URL__, { timeout: 45000 });
await page.waitForTimeout(6000);
let found = await collectLinks();
if (!found.length) {
  await page.waitForTimeout(5000);
  found = await collectLinks();
}
let result = { author: (await page.title()).replace(" - 抖音", ""), links: found.slice(0, __LIMIT__) };
"""

_VIDEO_JS = """() => {
    const usable = (s) => !!s && !s.startsWith('blob:') && !s.includes('douyinstatic')
      && (/douyinvod/.test(s) || /\\/video\\/tos\\//.test(s));
    const video = document.querySelector('video');
    const candidates = [];
    if (video) candidates.push(video.currentSrc || video.src || '');
    for (const entry of performance.getEntriesByType('resource')) candidates.push(entry.name);
    // Douyin streams DASH tracks separately: only media-audio has sound.
    const score = (s) => (/media-audio/.test(s) ? 3 : 0)
      + (/mime_type=video_mp4/.test(s) ? 1 : 0)
      - (/media-video/.test(s) ? 1 : 0);
    const ranked = candidates.filter(usable).sort((a, b) => score(b) - score(a));
    return {
      title: document.title || '',
      src: ranked[0] || '',
      duration: video && video.duration ? Math.round(video.duration) : null,
    };
  }"""

_VIDEOS_JS = """const items = [];
for (const link of __LINKS__) {
  await page.goto(link, { timeout: 45000 });
  await page.waitForTimeout(5000);
  let info = await page.evaluate(__VIDEO_JS__);
  if (!info.src) {
    await page.waitForTimeout(4000);
    info = await page.evaluate(__VIDEO_JS__);
  }
  items.push({
    url: link,
    title: (info.title || '').replace(' - 抖音', ''),
    src: info.src || '',
    duration: info.duration,
  });
}
let result = { items };
"""

_LOGIN_JS = """await page.goto("https://www.douyin.com/", { timeout: 45000 });
await page.waitForTimeout(3000);
let result = { ok: true };
"""


def _run(body: str, finish: str = "await task.finish({ keep: [] });", timeout: float = 300) -> Any:
    name = f"backlot-{uuid.uuid4().hex[:10]}"
    script = (
        _TEMPLATE.replace("__NAME__", json.dumps(name))
        .replace("__BODY__", body)
        .replace("__FINISH__", f"{finish}\n" if finish else "")
        .replace("__MARKER__", json.dumps(MARKER))
    )
    path = EGO_DIR / f"{name}.mjs"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(script, encoding="utf-8")

    exe = shutil.which("ego-browser") or "ego-browser"
    try:
        proc = subprocess.run(
            [exe, "nodejs", "-e", f"await import('file:///{path.as_posix()}')"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
        )
    except FileNotFoundError as exc:
        raise RuntimeError("找不到 ego-browser，请先安装 ego lite") from exc
    except subprocess.TimeoutExpired as exc:
        raise RuntimeError("ego-browser 执行超时") from exc

    output = f"{proc.stdout or ''}\n{proc.stderr or ''}"
    for line in reversed(output.splitlines()):
        if MARKER in line:
            try:
                return json.loads(line.split(MARKER, 1)[1])
            except json.JSONDecodeError:
                continue
    detail = " ".join((proc.stderr or "").strip().splitlines()[-3:])[:300]
    raise RuntimeError(f"ego-browser 执行失败：{detail or '无输出'}")


def douyin_links(url: str, limit: int, scrolls: int = 3) -> dict[str, Any]:
    body = _LINKS_JS.replace("__URL__", json.dumps(url)).replace("__LIMIT__", str(limit))
    if scrolls:
        body = _SCROLL_JS.replace("__SCROLLS__", str(scrolls)) + body
    return _run(body)


def douyin_search(keyword: str, limit: int) -> dict[str, Any]:
    from urllib.parse import quote

    return douyin_links(
        f"https://www.douyin.com/search/{quote(keyword)}?type=video", limit, scrolls=2
    )


def douyin_videos(links: list[str]) -> list[dict[str, Any]]:
    if not links:
        return []
    body = _VIDEOS_JS.replace("__LINKS__", json.dumps(links, ensure_ascii=False)).replace(
        "__VIDEO_JS__", _VIDEO_JS
    )
    return (_run(body).get("items")) or []


def open_login() -> str:
    _run(_LOGIN_JS, finish='await task.finish({ keep: ["p1"] });', timeout=120)
    return "已在 ego 浏览器打开抖音：完成扫码登录后，直接回来执行"
