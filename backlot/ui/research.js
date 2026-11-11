import { el, fmtAgo, getJSON, subscribe } from "/ui/lib.js";
import { bindNewProjectModal, openNewProject } from "/ui/new-project.js";

const app = document.getElementById("research");
const count = document.getElementById("count");
const liveBadge = document.getElementById("liveBadge");
const liveText = document.getElementById("liveText");
const isStatic = new URLSearchParams(location.search).has("static");
const THEME_KEY = "backlot.theme";
let currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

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
      const replacement = renderThemeToggle();
      document.querySelector(".theme-toggle").replaceWith(replacement);
    },
  }, el("span", { class: "theme-toggle-icon", "aria-hidden": "true" }, currentTheme === "light" ? "☾" : "☀"));
}

applyTheme(currentTheme);
liveBadge.before(renderThemeToggle());

const STATUS = {
  completed: { label: "已完成", cls: "ok" },
  in_progress: { label: "进行中", cls: "run" },
  awaiting_human: { label: "等待审批", cls: "wait" },
  pending: { label: "待调研", cls: "idle" },
  skipped: { label: "已跳过", cls: "idle" },
};

function statusPill(status) {
  const meta = STATUS[status] || { label: status || "未知", cls: "idle" };
  return el("span", { class: `rs-status ${meta.cls}` }, meta.label);
}

function subline(text) {
  return el("div", { class: "rs-sub" }, text);
}

function render(rows) {
  count.textContent = `${rows.length} 项调研`;
  const live = rows.some((row) => row.live);
  liveBadge.classList.toggle("idle", !live);
  liveText.textContent = live ? "有调研在跑" : "空闲";

  app.innerHTML = "";
  if (!rows.length) {
    app.append(el("p", { class: "hint" }, "还没有调研项目。到项目库点“新调研”开始。"));
    return;
  }

  const head = el("tr", {},
    el("th", {}, "项目"),
    el("th", {}, "主题"),
    el("th", {}, "调研状态"),
    el("th", { class: "num" }, "角度"),
    el("th", { class: "num" }, "来源"),
    el("th", { class: "num" }, "数据点"),
    el("th", { class: "num" }, "参考视频"),
    el("th", {}, "调研日期"),
    el("th", {}, "最近更新"),
    el("th", {}, "看板"),
  );

  const body = el("tbody");
  for (const row of rows) {
    const board = `/p/${encodeURIComponent(row.project_id)}`;
    const detail = `/research/${encodeURIComponent(row.project_id)}`;
    const angles = row.angles || [];
    const objects = row.research_objects || [];
    body.append(el("tr", {},
      el("td", {},
        el("a", { class: "rs-project", href: detail }, row.title || row.project_id),
        subline(row.project_id),
      ),
      el("td", { class: "rs-topic-cell" },
        el("div", {}, row.topic || "—"),
        objects.length ? subline(`对象：${objects.join("；")}`) : null,
      ),
      el("td", {}, statusPill(row.status)),
      el("td", { class: "num" },
        el("div", {}, row.has_brief ? String(angles.length) : "—"),
        angles.length ? subline(angles.slice(0, 2).join("；") + (angles.length > 2 ? " …" : "")) : null,
      ),
      el("td", { class: "num" }, row.has_brief ? String(row.source_count) : "—"),
      el("td", { class: "num" }, row.has_brief ? String(row.data_point_count) : "—"),
      el("td", { class: "num" }, String(row.reference_videos || 0)),
      el("td", {}, row.research_date || "—"),
      el("td", {}, fmtAgo(row.updated_at) || "—"),
      el("td", {}, el("a", { class: "rs-open", href: board }, "打开 →")),
    ));
  }

  app.append(el("div", { class: "research-wrap" },
    el("table", { class: "research-table" },
      el("thead", {}, head),
      body,
    ),
  ));
}

async function refresh() {
  try {
    render(await getJSON("/api/research"));
  } catch (err) {
    app.innerHTML = "";
    app.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
  }
}

refresh();
const newBtn = document.getElementById("newResearchBtn");
if (isStatic) {
  newBtn.hidden = true;
} else {
  newBtn.addEventListener("click", () => openNewProject({ onCreated: () => refresh() }));
  bindNewProjectModal();
  subscribe("/api/library/events", refresh);
}
