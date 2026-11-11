import { el, fmtAgo, getJSON } from "/ui/lib.js";

const countEl = document.getElementById("runCount");
const runsEl = document.getElementById("runs");
const resultsEl = document.getElementById("results");
const resultMeta = document.getElementById("resultMeta");
const strategySelect = document.getElementById("strategySelect");
const fieldsEl = document.getElementById("strategyFields");
const form = document.getElementById("runForm");
const runBtn = document.getElementById("runBtn");
const formMsg = document.getElementById("formMsg");
const THEME_KEY = "backlot.theme";

let strategies = [];
let runs = [];
let selectedRunId = null;
let pollTimer = null;
const transcriptCache = new Map();

let currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

const RUN_STATUS = {
  queued: { label: "排队中", cls: "idle" },
  running: { label: "执行中", cls: "run" },
  done: { label: "完成", cls: "ok" },
  failed: { label: "失败", cls: "fail" },
  cancelled: { label: "已取消", cls: "idle" },
};
const ITEM_STATUS = {
  pending: { label: "待处理", cls: "idle" },
  transcribing: { label: "转写中", cls: "run" },
  done: { label: "完成", cls: "ok" },
  no_speech: { label: "无语音", cls: "idle" },
  failed: { label: "失败", cls: "fail" },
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

function pill(meta) {
  return el("span", { class: `rs-status ${meta.cls}` }, meta.label);
}

function fmtDuration(seconds) {
  if (!seconds) return "—";
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

function fmtCount(value) {
  if (value == null) return "—";
  if (value >= 10000) return `${(value / 10000).toFixed(1)}万`;
  return String(value);
}

function parseTime(value) {
  if (!value) return NaN;
  return Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

function renderFields() {
  fieldsEl.innerHTML = "";
  const spec = strategies.find((entry) => entry.id === strategySelect.value);
  if (!spec) return;
  for (const field of spec.fields) {
    const control =
      field.type === "textarea"
        ? el("textarea", { name: field.name, rows: "3", placeholder: field.placeholder || "" })
        : el("input", {
            type: field.type === "number" ? "number" : "text",
            name: field.name,
            placeholder: field.placeholder || "",
            value: field.default != null ? String(field.default) : "",
          });
    if (field.required) control.setAttribute("required", "required");
    fieldsEl.append(el("label", { class: `nf-field tp-field tp-field-${field.type}` },
      el("span", { class: "nf-label" }, `${field.label}${field.required ? " *" : ""}`),
      control,
    ));
  }
}

function initStrategies() {
  strategySelect.innerHTML = "";
  for (const spec of strategies) {
    strategySelect.append(el("option", { value: spec.id }, spec.label));
  }
  renderFields();
}

function renderRuns() {
  runsEl.innerHTML = "";
  if (!runs.length) {
    runsEl.append(el("span", { class: "tp-runs-empty" }, "暂无执行记录"));
    return;
  }
  for (const run of runs) {
    const status = RUN_STATUS[run.status] || { label: run.status, cls: "idle" };
    const chip = el("button", {
      class: `tp-run-chip${run.id === selectedRunId ? " is-active" : ""}`,
      type: "button",
      onclick: () => selectRun(run.id),
    },
      el("span", { class: `tp-dot ${status.cls}` }),
      el("span", { class: "tp-run-label" }, run.label),
      el("span", { class: "tp-run-time" }, fmtAgo(parseTime(run.created_at) / 1000)),
    );
    runsEl.append(chip);
  }
}

function transcriptRow(item, colspan) {
  const row = el("tr", { class: "tp-transcript-row" },
    el("td", { colspan: String(colspan) },
      el("pre", { class: "tp-transcript" }, "加载中…"),
    ),
  );
  const pre = row.querySelector("pre");
  const index = item.index;
  const key = `${selectedRunId}:${index}`;
  if (transcriptCache.has(key)) {
    pre.textContent = transcriptCache.get(key);
  } else {
    getJSON(`/api/topic-runs/${encodeURIComponent(selectedRunId)}/transcripts/${index}`)
      .then((data) => {
        transcriptCache.set(key, data.text);
        pre.textContent = data.text || "（空）";
      })
      .catch((err) => {
        pre.textContent = `读取失败：${err.message}`;
      });
  }
  return row;
}

function renderRun(run) {
  const status = RUN_STATUS[run.status] || { label: run.status, cls: "idle" };
  resultMeta.textContent = `${run.label} · ${status.label}${run.total ? ` · ${run.done}/${run.total}` : ""}`;
  resultsEl.innerHTML = "";

  const head = el("div", { class: "tp-result-head" },
    el("div", { class: "tp-result-title" },
      el("span", { class: "tp-result-id" }, run.id),
      statusCard(status),
      run.error ? el("span", { class: "tp-error" }, run.error) : null,
      run.current ? el("span", { class: "tp-current" }, run.current) : null,
    ),
    run.status === "running" || run.status === "queued"
      ? el("button", { class: "nf-cancel", type: "button", onclick: () => cancelRun(run.id) }, "取消")
      : null,
  );
  resultsEl.append(head);

  if (run.log && run.log.length) {
    resultsEl.append(el("details", { class: "tp-log" },
      el("summary", {}, `执行日志（${run.log.length}）`),
      el("pre", {}, run.log.join("\n")),
    ));
  }

  const items = run.items || [];
  if (!items.length) {
    resultsEl.append(el("p", { class: "hint" }, run.status === "queued" ? "排队中…" : "还没有结果。"));
    return;
  }

  const body = el("tbody");
  for (const item of items) {
    const itemStatus = item.kind === "hot"
      ? { label: "词条", cls: "idle" }
      : ITEM_STATUS[item.status] || { label: item.status || "未知", cls: "idle" };
    const row = el("tr", {},
      el("td", { class: "tp-index" }, String(item.index + 1)),
      el("td", {},
        el("a", { class: "tp-title", href: item.url, target: "_blank", rel: "noreferrer" }, item.title || item.url),
        item.error ? el("div", { class: "tp-error" }, item.error) : null,
      ),
      el("td", { class: "tp-author" }, item.author || "—"),
      el("td", { class: "tp-num" }, fmtDuration(item.duration)),
      el("td", { class: "tp-num" }, fmtCount(item.views)),
      el("td", {}, pill(itemStatus)),
      el("td", {}, el("div", { class: "tp-actions" },
        item.status === "done" && item.kind !== "hot"
          ? el("button", {
              class: "idea-act", type: "button",
              onclick: (event) => toggleTranscript(event.currentTarget, item, body),
            }, "文字稿")
          : null,
        item.status === "done" || item.status === "no_speech"
          ? el("button", {
              class: "idea-act", type: "button",
              onclick: () => addToIdeas(item),
            }, "加入选题池")
          : null,
      )),
    );
    body.append(row);
  }

  resultsEl.append(el("div", { class: "ideas-wrap tp-table-wrap" },
    el("table", { class: "ideas-table tp-table" },
      el("thead", {}, el("tr", {},
        el("th", {}, "#"),
        el("th", {}, "标题"),
        el("th", {}, "作者"),
        el("th", {}, "时长"),
        el("th", {}, "播放"),
        el("th", {}, "状态"),
        el("th", {}, "操作"),
      )),
      body,
    ),
  ));
}

function statusCard(status) {
  return el("span", { class: `rs-status ${status.cls}` }, status.label);
}

function toggleTranscript(button, item, body) {
  const row = button.closest("tr");
  const next = row.nextElementSibling;
  if (next && next.classList.contains("tp-transcript-row")) {
    next.remove();
    button.textContent = "文字稿";
    return;
  }
  body.insertBefore(transcriptRow(item, 7), row.nextSibling);
  button.textContent = "收起";
}

async function addToIdeas(item) {
  try {
    let note = "";
    const key = `${selectedRunId}:${item.index}`;
    if (transcriptCache.has(key)) {
      note = transcriptCache.get(key).replace(/\s+/g, " ").slice(0, 120);
    }
    const res = await fetch("/api/ideas", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: item.title, note, source: item.url }),
    });
    if (!res.ok) throw new Error(`${res.status}`);
    formMsg.textContent = "已加入选题池";
    setTimeout(() => (formMsg.textContent = ""), 2500);
  } catch (err) {
    formMsg.textContent = `加入失败：${err.message}`;
  }
}

async function cancelRun(runId) {
  await fetch(`/api/topic-runs/${encodeURIComponent(runId)}/cancel`, { method: "POST" });
  refreshRuns();
}

async function selectRun(runId) {
  selectedRunId = runId;
  renderRuns();
  try {
    renderRun(await getJSON(`/api/topic-runs/${encodeURIComponent(runId)}`));
  } catch (err) {
    resultsEl.innerHTML = "";
    resultsEl.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
  }
}

function hasActiveRun() {
  return runs.some((run) => run.status === "queued" || run.status === "running");
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!hasActiveRun()) return;
  pollTimer = setTimeout(async () => {
    await refreshRuns();
    if (selectedRunId) {
      try {
        renderRun(await getJSON(`/api/topic-runs/${encodeURIComponent(selectedRunId)}`));
      } catch { /* keep last render */ }
    }
    schedulePoll();
  }, 2500);
}

async function refreshRuns() {
  try {
    runs = await getJSON("/api/topic-runs");
  } catch (err) {
    resultsEl.innerHTML = "";
    resultsEl.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
    return;
  }
  countEl.textContent = `${runs.length} 次执行`;
  if (!selectedRunId && runs.length) selectedRunId = runs[0].id;
  renderRuns();
  schedulePoll();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  formMsg.textContent = "";
  runBtn.disabled = true;
  const params = {};
  for (const control of fieldsEl.querySelectorAll("input, textarea")) {
    params[control.name] = control.type === "number" ? Number(control.value) : control.value;
  }
  try {
    const res = await fetch("/api/topic-runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ strategy: strategySelect.value, params }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `${res.status} 启动失败`);
    selectedRunId = data.id;
    formMsg.textContent = "已开始，转写需要几分钟";
    await refreshRuns();
    await selectRun(data.id);
  } catch (err) {
    formMsg.textContent = err.message;
  } finally {
    runBtn.disabled = false;
  }
});

strategySelect.addEventListener("change", renderFields);

document.getElementById("douyinLogin").addEventListener("click", async () => {
  formMsg.textContent = "正在打开抖音窗口…";
  try {
    const res = await fetch("/api/douyin/login", { method: "POST" });
    const data = await res.json().catch(() => ({}));
    formMsg.textContent = res.ok ? data.message : data.detail || "打开失败";
  } catch (err) {
    formMsg.textContent = `打开失败：${err.message}`;
  }
});

async function boot() {
  try {
    strategies = await getJSON("/api/topics/strategies");
    initStrategies();
    const keyword = new URLSearchParams(location.search).get("keyword");
    if (keyword) {
      strategySelect.value = "bilibili_keyword";
      renderFields();
      const input = fieldsEl.querySelector('[name="keyword"]');
      if (input) {
        input.value = keyword;
        input.focus();
      }
    }
  } catch (err) {
    formMsg.textContent = `策略加载失败：${err.message}`;
  }
  await refreshRuns();
  if (selectedRunId) await selectRun(selectedRunId);
}

boot();
