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
  const note = el("textarea", { rows: "3", placeholder: "一句话说清这个选题的角度，或它要回答的问题" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "记录到选题池");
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
        error.textContent = `这条来源已在选题池里：“${data.title}”（${ago(data.updated_at) || "早先"}加入）`;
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
    app.append(el("p", { class: "hint" }, "选题池是空的。点右上角“＋ 记录灵感”，或从选题工作台把看中的视频加进来。"));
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
    actions.append(el("button", {
      class: "idea-act", type: "button",
      onclick: () => { location.href = `/topics?keyword=${encodeURIComponent(idea.title)}`; },
    }, "扫同题"));
    actions.append(el("button", { class: "idea-del", type: "button", onclick: () => removeIdea(idea) }, "删除"));

    body.append(el("tr", {},
      el("td", {},
        el("div", { class: "idea-title" }, idea.title),
        el("div", { class: "rs-sub" }, idea.id),
      ),
      el("td", { class: "idea-note" }, idea.note || "—"),
      el("td", { class: "idea-source" }, sourceLinks(idea.source)),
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

function sourceLinks(value) {
  const urls = (value || "").split(/\s+/).filter(Boolean);
  if (!urls.length) return "—";
  const box = el("div", { class: "idea-links" });
  for (const url of urls) {
    let label = url;
    try {
      const parsed = new URL(url);
      const tail = parsed.pathname.length > 1 ? parsed.pathname.slice(0, 16) : "";
      label = parsed.hostname.replace(/^www\./, "") + tail;
    } catch (err) { /* keep the raw text */ }
    box.append(el("a", { class: "idea-link", href: url, target: "_blank", rel: "noreferrer", title: url }, label));
  }
  return box;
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
