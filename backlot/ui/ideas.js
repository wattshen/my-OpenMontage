import { el, fmtAgo, getJSON, platformLabel } from "/ui/lib.js";
import { bindNewProjectModal, openNewProject } from "/ui/new-project.js";

const app = document.getElementById("ideas");
const count = document.getElementById("count");
const drawer = document.getElementById("ideaDrawer");
const drawerBackdrop = document.getElementById("drawerBackdrop");
const drawerTitle = document.getElementById("drawerTitle");
const drawerBody = document.getElementById("drawerBody");
const THEME_KEY = "backlot.theme";
let currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

const STATUS = {
  candidate: { label: "候选", cls: "run" },
  started: { label: "已立项", cls: "ok" },
  dropped: { label: "已放弃", cls: "idle" },
};

function applyTheme(theme) {
  currentTheme = theme === "light" ? "light" : "dark";
  document.documentElement.dataset.theme = currentTheme;
  localStorage.setItem(THEME_KEY, currentTheme);
}

function renderThemeToggle() {
  const next = currentTheme === "light" ? "dark" : "light";
  return el("button", {
    class: "theme-toggle",
    type: "button",
    title: `切换到${next === "light" ? "浅色" : "深色"}主题`,
    "aria-label": `切换到${next === "light" ? "浅色" : "深色"}主题`,
    "aria-pressed": currentTheme === "light" ? "true" : "false",
    onclick: () => {
      applyTheme(next);
      document.querySelector(".theme-toggle").replaceWith(renderThemeToggle());
    },
  }, el("span", { class: "theme-toggle-icon", "aria-hidden": "true" }, currentTheme === "light" ? "☾" : "☀"));
}

applyTheme(currentTheme);
document.querySelector(".slate .spacer").before(renderThemeToggle());

function statusPill(status) {
  const meta = STATUS[status] || { label: status || "未知", cls: "idle" };
  return el("span", { class: `rs-status ${meta.cls}` }, meta.label);
}

function ago(value) {
  if (!value) return "";
  const ts = typeof value === "number"
    ? value
    : Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, "$1:$2")) / 1000;
  return Number.isFinite(ts) ? fmtAgo(ts) : "";
}

function closeIdeaModal() {
  const bg = document.getElementById("ideaModal");
  if (!bg) return;
  bg.classList.remove("open");
  bg.innerHTML = "";
}

const RESOURCE_LABELS = { transcript: "文字稿", srt: "SRT", audio: "音频" };

function closeDrawer() {
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  drawerBackdrop.hidden = true;
  drawerBody.innerHTML = "";
}

async function openResource(idea, info, kind) {
  const pointer = info[kind === "audio" ? "media" : kind];
  const base = `/api/topic-runs/${encodeURIComponent(pointer.runId)}`;
  const label = RESOURCE_LABELS[kind] || kind;
  drawerTitle.textContent = `${label} · ${idea.title}`;
  drawerBody.innerHTML = "";
  drawer.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  drawerBackdrop.hidden = false;

  if (kind === "audio") {
    drawerBody.append(
      el("audio", { class: "idea-drawer-audio", controls: "controls", src: `${base}/media/${pointer.index}` }),
      el("a", { class: "idea-drawer-download", href: `${base}/media/${pointer.index}`, download: "" }, "下载音频"),
    );
    return;
  }

  const pre = el("pre", { class: "idea-drawer-text" }, "加载中…");
  drawerBody.append(pre);
  try {
    if (kind === "srt") {
      const res = await fetch(`${base}/srt/${pointer.index}`);
      if (!res.ok) throw new Error(`${res.status}`);
      pre.textContent = await res.text();
      drawerBody.append(el("a", {
        class: "idea-drawer-download",
        href: `${base}/srt/${pointer.index}`,
        download: "",
      }, "下载 SRT"));
    } else {
      const data = await getJSON(`${base}/transcripts/${pointer.index}`);
      pre.textContent = data.text || "（空）";
    }
  } catch (err) {
    pre.textContent = `读取失败：${err.message}`;
  }
}

function openIdeaModal(onCreated) {
  const bg = document.getElementById("ideaModal");
  bg.innerHTML = "";
  bg.classList.add("open");

  const error = el("p", { class: "nf-error" });
  const title = el("input", { type: "text", required: "required", placeholder: "例如：本地部署到底值不值" });
  const note = el("textarea", { rows: "3", placeholder: "一句话说清这个选题的角度，或它要回答的问题" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "记录到参考库");
  const cancel = el("button", { class: "nf-cancel", type: "button", onclick: closeIdeaModal }, "取消");

  const sources = el("div", { class: "nf-links" });
  const addSource = el("button", { class: "nf-link-add", type: "button", onclick: () => addSourceRow() }, "＋ 添加来源链接");

  function addSourceRow() {
    const row = el("div", { class: "nf-link-row" });
    const input = el("input", { type: "text", placeholder: "https://…（看到它的地方）" });
    const remove = el("button", { class: "nf-link-remove", type: "button", "aria-label": "删除这条来源链接" }, "×");
    remove.addEventListener("click", () => {
      if (sources.querySelectorAll(".nf-link-row").length === 1) input.value = "";
      else row.remove();
    });
    row.append(input, remove);
    sources.append(row);
    input.focus();
  }
  addSourceRow();

  const form = el("form", { class: "nf-form" },
    el("label", { class: "nf-field" }, el("span", { class: "nf-label" }, "选题名 *"), title),
    el("label", { class: "nf-field" }, el("span", { class: "nf-label" }, "说明 / 角度"), note),
    el("label", { class: "nf-field" },
      el("span", { class: "nf-label" }, "来源链接"),
      el("div", { class: "nf-links-box" }, sources, addSource),
    ),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    try {
      const source = [...sources.querySelectorAll("input")]
        .map((input) => input.value.trim())
        .filter(Boolean)
        .join("\n");
      const res = await fetch("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.value, note: note.value, source }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 保存失败`);
      }
      const data = await res.json().catch(() => ({}));
      if (data.duplicate) {
        error.classList.add("is-note");
        error.textContent = `这条来源已在参考库里：“${data.title}”（${ago(data.updated_at) || "早先"}加入）`;
        submit.disabled = false;
        return;
      }
      closeIdeaModal();
      await onCreated();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  bg.append(
    el("span", { class: "modal-close", onclick: closeIdeaModal }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, "记录灵感"),
        el("p", { class: "nf-sub" }, "只做记录，不会建项目；决定做了再点“立项”。"),
        form,
      ),
    ),
  );
  title.focus();
}

async function startIdea(idea) {
  const info = resourceFor(idea) || {};
  const links = platformLinks(idea);
  const index = info.transcript?.index ?? info.srt?.index ?? null;
  let background = null;
  if (info.transcript) {
    try {
      const data = await getJSON(
        `/api/topic-runs/${encodeURIComponent(info.transcript.runId)}/transcripts/${info.transcript.index}`);
      const text = String(data.text || "").replace(/\s+/g, " ").trim();
      background = { excerpt: text.slice(0, 700), chars: text.length };
    } catch {
      background = null;
    }
  }
  openNewProject({
    initial: {
      title: cleanTitle(idea.title),
      topic: `分析《${cleanTitle(idea.title)}》的选题角度、结构与节奏，判断能否复刻`,
      referenceVideos: links.slice(0, 5).map((item) => item.url),
      background,
      sourceIdeas: [{
        idea_id: idea.id,
        title: cleanTitle(idea.title),
        url: links[0]?.url || "",
        platform: platformOf(idea),
        account: cleanAuthor(info.author),
        duration: info.duration ?? null,
        views: info.views ?? null,
        published: idea.published || null,
        run_id: info.runId || null,
        index,
        note: idea.note || "",
      }],
    },
    onCreated: async (data) => {
      await fetch(`/api/ideas/${encodeURIComponent(idea.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "started", project_id: data.project_id }),
      });
      await refresh();
    },
  });
}

async function removeIdea(idea) {
  if (!window.confirm(`从参考库删除“${cleanTitle(idea.title)}”？`)) return;
  const res = await fetch(`/api/ideas/${encodeURIComponent(idea.id)}`, { method: "DELETE" });
  if (!res.ok) {
    window.alert(`删除失败：${res.status}`);
    return;
  }
  await refresh();
}

const query = new URLSearchParams(location.search);
const fromRunId = (query.get("from") || "").trim();
const filters = {
  title: (query.get("q") || "").trim(),
  account: "",
  status: query.get("status") || (fromRunId ? "" : "candidate"),
  platform: query.get("platform") || "",
  time: query.get("time") || "",
  taskId: fromRunId,
};
let allRows = [];

const resourceIndex = new Map();
let resourcePromise = null;

function normUrl(value) {
  return String(value || "").replace(/\/+$/, "").toLowerCase();
}

async function loadResourceIndex() {
  try {
    const runs = (await getJSON("/api/topic-runs") || [])
      .slice()
      .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
    const details = await Promise.all(runs.map(async (run) => {
      try {
        return { run, detail: await getJSON(`/api/topic-runs/${encodeURIComponent(run.id)}`) };
      } catch {
        return null;
      }
    }));
    for (const row of details) {
      if (!row) continue;
      const { run, detail } = row;
      for (const item of detail.items || []) {
        const key = normUrl(item.url);
        if (!key) continue;
        const entry = resourceIndex.get(key) || {};
        if (!entry.runId) entry.runId = run.id;
        const pointer = { runId: run.id, index: item.index };
        if (item.transcript_file && !entry.transcript) entry.transcript = pointer;
        if (item.srt_file && !entry.srt) entry.srt = pointer;
        if (item.media_file && !entry.media) entry.media = pointer;
        if (item.author && !entry.author) entry.author = item.author;
        if (item.duration && !entry.duration) entry.duration = item.duration;
        if (item.views != null && entry.views == null) entry.views = item.views;
        resourceIndex.set(key, entry);
      }
    }
  } catch { /* resources stay unavailable */ }
  return resourceIndex;
}

function ensureResourceIndex() {
  if (!resourcePromise) resourcePromise = loadResourceIndex();
  return resourcePromise;
}

function resourceFor(idea) {
  for (const url of (idea.source || "").split(/\s+/).filter(Boolean)) {
    const hit = resourceIndex.get(normUrl(url));
    if (hit) return hit;
  }
  return null;
}

function platformLinks(idea) {
  const found = new Map();
  for (const url of (idea.source || "").split(/\s+/).filter(Boolean)) {
    let host = "";
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      continue;
    }
    const label = platformLabel(host);
    if (!found.has(label)) found.set(label, { label, url });
  }
  return [...found.values()];
}

function cleanTitle(value) {
  const text = String(value || "")
    .replace(/#[^\s#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[，,、|·\-\s]+$/, "");
  return text || String(value || "");
}

function ideaTime(value) {
  if (!value) return NaN;
  return Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

function cleanAuthor(value) {
  return String(value || "")
    .replace(/\s*-\s*(抖音|哔哩哔哩)\s*$/, "")
    .replace(/的抖音$/, "")
    .trim();
}

function fmtDuration(value) {
  const total = Math.round(Number(value));
  if (!Number.isFinite(total) || total <= 0) return "—";
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

function fmtCount(value) {
  const count = Number(value);
  if (!Number.isFinite(count)) return "—";
  if (count >= 100000000) return `${(count / 100000000).toFixed(1)}亿`;
  if (count >= 10000) return `${(count / 10000).toFixed(1)}万`;
  return String(count);
}

function platformOf(idea) {
  const urls = (idea.source || "").split(/\s+/).filter(Boolean);
  if (!urls.length) return "none";
  for (const url of urls) {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    if (host.includes("douyin")) return "douyin";
    if (host.includes("bilibili")) return "bili";
  }
  return "other";
}

function matchText(hay, value) {
  if (!value) return true;
  const text = String(hay || "").toLowerCase();
  return value.toLowerCase().split(/\s+/).filter(Boolean).every((word) => text.includes(word));
}

function matchTitle(idea, value) {
  return matchText(cleanTitle(idea.title), value);
}

function matchTime(idea, range) {
  if (!range) return true;
  const ts = ideaTime(idea.updated_at);
  if (!Number.isFinite(ts)) return range === "older";
  if (range === "today") {
    const date = new Date(ts);
    const now = new Date();
    return date.getFullYear() === now.getFullYear()
      && date.getMonth() === now.getMonth()
      && date.getDate() === now.getDate();
  }
  const days = (Date.now() - ts) / 86400000;
  if (range === "7") return days <= 7;
  if (range === "30") return days <= 30;
  return days > 30;
}

function visibleRows() {
  const rows = allRows.filter((idea) => {
    if (!matchText(resourceFor(idea)?.runId, filters.taskId)) return false;
    if (filters.status && idea.status !== filters.status) return false;
    if (filters.platform && platformOf(idea) !== filters.platform) return false;
    if (!matchTime(idea, filters.time)) return false;
    if (!matchText(cleanAuthor(resourceFor(idea)?.author), filters.account)) return false;
    return matchTitle(idea, filters.title);
  });
  return rows.sort((a, b) => String(b.updated_at || "").localeCompare(String(a.updated_at || "")));
}

function makeSelect(options) {
  const node = el("select", { class: "ideas-select" },
    ...options.map(([value, label]) => el("option", { value }, label)));
  return node;
}

let toolbar = null;
let titleInput = null;
let accountInput = null;
let statusSelect = null;
let platformSelect = null;
let timeSelect = null;
let taskInput = null;

function buildToolbar() {
  titleInput = el("input", {
    class: "ideas-search ideas-search-title", type: "search",
    placeholder: "标题", title: "多个关键词用空格分隔",
    value: filters.title,
  });
  titleInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyFilters();
  });

  accountInput = el("input", {
    class: "ideas-search ideas-search-account", type: "search",
    placeholder: "帐号", title: "按采集到的作者帐号筛选",
    value: filters.account,
  });
  accountInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyFilters();
  });

  statusSelect = makeSelect([
    ["", "全部状态"], ["candidate", "候选"], ["started", "已立项"], ["dropped", "已放弃"],
  ]);
  statusSelect.value = filters.status;
  platformSelect = makeSelect([
    ["", "全部平台"], ["douyin", "抖音"], ["bili", "B站"], ["other", "其他"], ["none", "无来源"],
  ]);
  platformSelect.value = filters.platform;
  timeSelect = makeSelect([
    ["", "全部时间"], ["today", "当天"], ["7", "近 7 天"], ["30", "近 30 天"], ["older", "30 天以前"],
  ]);
  timeSelect.value = filters.time;
  taskInput = el("input", {
    class: "ideas-search ideas-search-task", type: "search",
    placeholder: "任务ID", title: "例如 20261114-001",
    value: filters.taskId,
  });
  taskInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") applyFilters();
  });

  const search = el("button", {
    class: "ideas-search-btn", type: "button",
    onclick: () => applyFilters(),
  }, "搜索");
  const clear = el("button", {
    class: "ideas-clear", type: "button",
    onclick: () => clearAllFilters(),
  }, "清除");

  toolbar = el("div", { class: "ideas-toolbar ideas-toolbar-single" },
    titleInput, accountInput, statusSelect, platformSelect, timeSelect, taskInput, search, clear,
  );
  return toolbar;
}

function applyFilters() {
  filters.title = titleInput.value.trim();
  filters.account = accountInput.value.trim();
  filters.status = statusSelect.value;
  filters.platform = platformSelect.value;
  filters.time = timeSelect.value;
  filters.taskId = taskInput.value.trim();
  renderResults();
}

function clearAllFilters() {
  filters.title = "";
  filters.account = "";
  filters.status = "";
  filters.platform = "";
  filters.time = "";
  filters.taskId = "";
  titleInput.value = "";
  accountInput.value = "";
  taskInput.value = "";
  for (const node of toolbar.querySelectorAll("select")) node.selectedIndex = 0;
  history.replaceState(null, "", "/ideas");
  renderResults();
  titleInput.focus();
}

function renderResults() {
  if (!toolbar) buildToolbar();

  const rows = visibleRows();
  const active = Object.values(filters).some(Boolean);
  if (count) count.textContent = filters.taskId
    ? `${rows.length} 条任务结果`
    : active
      ? `${rows.length} / ${allRows.length} 条参考`
      : `${allRows.length} 条参考`;

  app.innerHTML = "";
  app.append(toolbar);
  app.append(buildTable(rows, filters.taskId ? "该任务没有采集到结果" : "没有符合条件的参考"));
}

function resourceCell(idea) {
  const info = resourceFor(idea);
  if (!info) return "—";
  const items = [];
  if (info.transcript) items.push(["transcript", "文字稿"]);
  if (info.srt) items.push(["srt", "SRT"]);
  if (info.media) items.push(["audio", "音频"]);
  if (!items.length) return "—";
  return el("div", { class: "idea-resources" },
    ...items.map(([kind, label]) =>
      el("button", {
        class: "idea-resource", type: "button",
        onclick: () => openResource(idea, info, kind),
      }, label)));
}

function buildTable(rows, emptyText) {
  const head = el("tr", {},
    el("th", {}, "标题"),
    el("th", {}, "帐号"),
    el("th", {}, "时长"),
    el("th", {}, "播放"),
    el("th", {}, "来源"),
    el("th", {}, "任务ID"),
    el("th", {}, "资源"),
    el("th", {}, "状态"),
    el("th", {}, "操作"),
  );

  const body = el("tbody");
  if (!rows.length) {
    body.append(el("tr", {}, el("td", { class: "ideas-empty", colspan: "9" }, emptyText)));
  }
  for (const idea of rows) {
    const actions = el("div", { class: "idea-actions" });
    if (idea.status === "started" && idea.project_id) {
      actions.append(el("a", { class: "idea-act", href: `/p/${encodeURIComponent(idea.project_id)}` }, "看板 →"));
    } else {
      actions.append(el("button", { class: "idea-act", type: "button", onclick: () => startIdea(idea) }, "立项"));
    }
    actions.append(el("button", { class: "idea-del", type: "button", onclick: () => removeIdea(idea) }, "删除"));

    const platforms = platformLinks(idea);
    const info = resourceFor(idea) || {};
    body.append(el("tr", {},
      el("td", {},
        el("div", { class: "idea-title" }, cleanTitle(idea.title)),
        el("div", { class: "rs-sub" }, idea.id),
      ),
      el("td", { class: "idea-author" }, cleanAuthor(info.author) || "—"),
      el("td", { class: "idea-num" }, fmtDuration(info.duration)),
      el("td", { class: "idea-num" }, fmtCount(info.views)),
      el("td", { class: "idea-source" },
        platforms.length
          ? el("div", { class: "idea-platforms" },
              ...platforms.map((item) =>
                el("a", {
                  class: "idea-platform", href: item.url,
                  target: "_blank", rel: "noreferrer",
                }, item.label)))
          : "—"),
      el("td", { class: "idea-runid" }, info.runId || "—"),
      el("td", {}, resourceCell(idea)),
      el("td", {}, statusPill(idea.status)),
      el("td", {}, actions),
    ));
  }

  return el("div", { class: "ideas-wrap" },
    el("table", { class: "ideas-table" },
      el("thead", {}, head),
      body,
    ),
  );
}

async function refresh() {
  try {
    await ensureResourceIndex();
    allRows = await getJSON("/api/ideas");
    renderResults();
  } catch (err) {
    app.innerHTML = "";
    app.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
  }
}

document.getElementById("newIdeaBtn").addEventListener("click", () => openIdeaModal(refresh));
document.getElementById("drawerClose").addEventListener("click", closeDrawer);
drawerBackdrop.addEventListener("click", closeDrawer);
bindNewProjectModal();
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeIdeaModal();
  closeDrawer();
});
document.getElementById("ideaModal").addEventListener("click", (event) => {
  if (event.target.id === "ideaModal") closeIdeaModal();
});

refresh();
