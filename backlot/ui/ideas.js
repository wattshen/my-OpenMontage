import { el, fmtAgo, getJSON } from "/ui/lib.js";
import { bindNewProjectModal, openNewProject } from "/ui/new-project.js";

const app = document.getElementById("ideas");
const count = document.getElementById("count");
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

function openIdeaModal(onCreated) {
  const bg = document.getElementById("ideaModal");
  bg.innerHTML = "";
  bg.classList.add("open");

  const error = el("p", { class: "nf-error" });
  const title = el("input", { type: "text", required: "required", placeholder: "例如：本地部署到底值不值" });
  const source = el("input", { type: "text", placeholder: "账号、链接或灵感来源" });
  const note = el("textarea", { rows: "3", placeholder: "一句话说清这个选题的角度，或它要回答的问题" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "加入选题池");
  const cancel = el("button", { class: "nf-cancel", type: "button", onclick: closeIdeaModal }, "取消");

  const form = el("form", { class: "nf-form" },
    el("div", { class: "nf-row" },
      el("label", { class: "nf-field" }, el("span", { class: "nf-label" }, "选题名 *"), title),
      el("label", { class: "nf-field" }, el("span", { class: "nf-label" }, "来源"), source),
    ),
    el("label", { class: "nf-field" }, el("span", { class: "nf-label" }, "说明 / 角度"), note),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    try {
      const res = await fetch("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.value, note: note.value, source: source.value }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 保存失败`);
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
        el("h2", { class: "nf-title" }, "新选题"),
        el("p", { class: "nf-sub" }, "先记下来源和角度；决定做了再点“立项”。"),
        form,
      ),
    ),
  );
  title.focus();
}

async function startIdea(idea) {
  openNewProject({
    initial: { title: idea.title, topic: idea.note || idea.title },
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
  if (!window.confirm(`从选题池删除“${idea.title}”？`)) return;
  const res = await fetch(`/api/ideas/${encodeURIComponent(idea.id)}`, { method: "DELETE" });
  if (!res.ok) {
    window.alert(`删除失败：${res.status}`);
    return;
  }
  await refresh();
}

function render(rows) {
  count.textContent = `${rows.length} 个选题`;
  app.innerHTML = "";
  if (!rows.length) {
    app.append(el("p", { class: "hint" }, "选题池是空的。点右上角“＋ 新选题”记下第一个想法。"));
    return;
  }

  const head = el("tr", {},
    el("th", {}, "选题"),
    el("th", {}, "说明 / 角度"),
    el("th", {}, "来源"),
    el("th", {}, "状态"),
    el("th", {}, "更新"),
    el("th", {}, "操作"),
  );

  const body = el("tbody");
  for (const idea of rows) {
    const actions = el("div", { class: "idea-actions" });
    if (idea.status === "started" && idea.project_id) {
      actions.append(el("a", { class: "idea-act", href: `/p/${encodeURIComponent(idea.project_id)}` }, "看板 →"));
    } else {
      actions.append(el("button", { class: "idea-act", type: "button", onclick: () => startIdea(idea) }, "立项"));
    }
    actions.append(el("button", { class: "idea-del", type: "button", onclick: () => removeIdea(idea) }, "删除"));

    body.append(el("tr", {},
      el("td", {},
        el("div", { class: "idea-title" }, idea.title),
        el("div", { class: "rs-sub" }, idea.id),
      ),
      el("td", { class: "idea-note" }, idea.note || "—"),
      el("td", { class: "idea-source" }, idea.source || "—"),
      el("td", {}, statusPill(idea.status)),
      el("td", { class: "idea-time" }, ago(idea.updated_at) || "—"),
      el("td", {}, actions),
    ));
  }

  app.append(el("div", { class: "ideas-wrap" },
    el("table", { class: "ideas-table" },
      el("thead", {}, head),
      body,
    ),
  ));
}

async function refresh() {
  try {
    render(await getJSON("/api/ideas"));
  } catch (err) {
    app.innerHTML = "";
    app.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
  }
}

document.getElementById("newIdeaBtn").addEventListener("click", () => openIdeaModal(refresh));
bindNewProjectModal();
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeIdeaModal();
});
document.getElementById("ideaModal").addEventListener("click", (event) => {
  if (event.target.id === "ideaModal") closeIdeaModal();
});

refresh();
