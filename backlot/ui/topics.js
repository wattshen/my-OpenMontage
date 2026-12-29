import { el, getJSON, platformLabel } from "/ui/lib.js";

const countEl = document.getElementById("runCount");
const runsEl = document.getElementById("runs");
const platformSelect = document.getElementById("platformSelect");
const collectMode = document.getElementById("collectMode");
const inputKeyword = document.getElementById("inputKeyword");
const inputAccount = document.getElementById("inputAccount");
const inputUrls = document.getElementById("inputUrls");
const keywordField = document.getElementById("keywordField");
const accountField = document.getElementById("accountField");
const hotField = document.getElementById("hotField");
const urlsField = document.getElementById("urlsField");
const inputLimit = document.getElementById("inputLimit");
const inputMaxDuration = document.getElementById("inputMaxDuration");
const form = document.getElementById("runForm");
const runBtn = document.getElementById("runBtn");
const formMsg = document.getElementById("formMsg");
const biliLogin = document.getElementById("biliLogin");
const collectBtn = document.getElementById("collectBtn");
const collectModal = document.getElementById("collectModal");
const collectClose = document.getElementById("collectClose");
const collectCancel = document.getElementById("collectCancel");
const runKeyword = document.getElementById("runKeyword");
const runAccountFilter = document.getElementById("runAccountFilter");
const runSourceFilter = document.getElementById("runSourceFilter");
const runModeFilter = document.getElementById("runModeFilter");
const runStatusFilter = document.getElementById("runStatusFilter");
const runSearchBtn = document.getElementById("runSearchBtn");
const runClear = document.getElementById("runClear");
const logDrawer = document.getElementById("logDrawer");
const logDrawerBackdrop = document.getElementById("logDrawerBackdrop");
const logDrawerTitle = document.getElementById("logDrawerTitle");
const logDrawerBody = document.getElementById("logDrawerBody");
const THEME_KEY = "backlot.theme";

let runs = [];
let pollTimer = null;
const runFilters = { keyword: "", account: "", source: "", mode: "", status: "" };
const accountNames = new Map();
const MODE_LABELS = { keyword: "关键词", account: "账号", hot: "热榜", urls: "链接" };
const PLATFORM_LABELS = { bilibili: "B站", douyin: "抖音" };
const EXPECT_LABELS = { transcript: "文字稿", srt: "SRT", audio: "音频" };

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

function openCollect() {
  formMsg.textContent = "";
  collectModal.classList.add("open");
  const target = { keyword: inputKeyword, account: inputAccount, urls: inputUrls }[collectMode.value];
  (target || collectMode).focus();
}

function closeCollect() {
  collectModal.classList.remove("open");
}

function openLogDrawer(run) {
  const status = RUN_STATUS[run.status] || { label: run.status, cls: "idle" };
  const log = run.log || [];
  logDrawerTitle.textContent = `执行日志 · ${runLabel(run)} · ${status.label}`;
  logDrawerBody.innerHTML = "";
  logDrawerBody.append(
    log.length
      ? el("pre", { class: "idea-drawer-text" }, log.join("\n"))
      : el("p", { class: "hint" }, "还没有日志。"),
  );
  logDrawerBackdrop.hidden = false;
  logDrawer.classList.add("open");
  logDrawer.setAttribute("aria-hidden", "false");
}

function closeLogDrawer() {
  logDrawer.classList.remove("open");
  logDrawer.setAttribute("aria-hidden", "true");
  logDrawerBackdrop.hidden = true;
  logDrawerBody.innerHTML = "";
}

collectBtn.addEventListener("click", openCollect);
collectClose.addEventListener("click", closeCollect);
collectCancel.addEventListener("click", closeCollect);
collectModal.addEventListener("click", (event) => {
  if (event.target === collectModal) closeCollect();
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  closeCollect();
  closeLogDrawer();
});
document.getElementById("logDrawerClose").addEventListener("click", closeLogDrawer);
logDrawerBackdrop.addEventListener("click", closeLogDrawer);

biliLogin.addEventListener("click", async () => {
  biliLogin.disabled = true;
  formMsg.textContent = "正在打开 B 站…";
  try {
    const res = await fetch("/api/bilibili/login", { method: "POST" });
    const data = await res.json();
    formMsg.textContent = res.ok ? data.message : (data.detail || "打开失败");
  } catch (err) {
    formMsg.textContent = `打开失败：${err.message}`;
  } finally {
    biliLogin.disabled = false;
  }
});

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

function fmtStamp(value) {
  const epoch = parseTime(value);
  if (!epoch) return "";
  const date = new Date(epoch);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseTime(value) {
  if (!value) return NaN;
  return Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
}

function shortUrl(value, keepTail = true) {
  try {
    const url = new URL(String(value));
    const segs = url.pathname.split("/").filter(Boolean);
    let text = url.hostname.replace(/^www\./, "");
    if (segs.length === 1) text += `/${segs[0]}`;
    else if (segs.length > 1) {
      text += `/${segs[0]}`;
      if (keepTail) text += `/${segs[segs.length - 1].slice(0, 10)}…`;
    }
    return text.length > 34 ? `${text.slice(0, 34)}…` : text;
  } catch {
    return String(value).slice(0, 34);
  }
}

function fmtLimit(seconds) {
  const total = Number(seconds);
  if (!total) return "";
  return total % 60 === 0 ? `≤${total / 60} 分` : `≤${total} 秒`;
}

// 任务详情：带字段名的全部输入
function runDetail(run) {
  const params = run.params || {};
  const bits = [];
  if (params.keyword) bits.push(`关键词 ${params.keyword}`);
  if (params.account) bits.push(`账号 ${shortUrl(params.account)}`);
  if (params.hot) bits.push("热榜");
  if (params.urls) {
    const count = String(params.urls).split(/\s+/).filter(Boolean).length;
    bits.push(`${count} 条链接`);
  }
  if (Array.isArray(params.expect) && params.expect.length) {
    bits.push(`期待 ${params.expect.map((key) => EXPECT_LABELS[key] || key).join("/")}`);
  }
  if (params.limit) bits.push(`取前 ${params.limit} 条`);
  if (params.max_duration) bits.push(`时长上限 ${fmtLimit(params.max_duration)}`);
  return bits;
}

function runMode(run) {
  if (run.mode) return run.mode;
  const strategy = String(run.strategy || "");
  if (strategy === "urls") return "urls";
  if (strategy.includes("keyword")) return "keyword";
  if (strategy === "bilibili_account" || strategy === "douyin_user") return "account";
  if (strategy === "bilibili_popular" || strategy === "douyin_hot") return "hot";
  return "";
}

function runLabel(run) {
  const platform = runPlatform(run);
  const mode = MODE_LABELS[runMode(run)] || "";
  return [platform, mode].filter((part) => part && part !== "—").join(" · ") || run.label || run.id;
}

function cleanAccount(value) {
  return String(value || "")
    .replace(/\s*-\s*(抖音|哔哩哔哩)\s*$/, "")
    .replace(/的抖音$/, "")
    .trim();
}

function runPlatform(run) {
  if (run.platform) return PLATFORM_LABELS[run.platform] || run.platform;
  const strategy = String(run.strategy || "");
  if (strategy.startsWith("bilibili")) return "B站";
  if (strategy.startsWith("douyin")) return "抖音";
  if (strategy !== "urls") return "—";
  const names = [];
  for (const url of String(run.params?.urls || "").split(/\s+/).filter(Boolean)) {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      continue;
    }
    const name = platformLabel(host);
    if (!names.includes(name)) names.push(name);
  }
  return names.length ? names.join(" / ") : "—";
}

function runAccount(run) {
  if (runMode(run) !== "account") return "—";
  if (!accountNames.has(run.id)) return "…";
  const name = cleanAccount(accountNames.get(run.id));
  if (name) return name;
  const account = run.params?.account || run.params?.mid || "";
  if (!account) return "—";
  return /^\d+$/.test(account) ? `UID ${account}` : shortUrl(account);
}

async function ensureAccountNames() {
  const targets = runs.filter((run) =>
    runMode(run) === "account" && !accountNames.has(run.id));
  if (!targets.length) return;
  await Promise.all(targets.map(async (run) => {
    try {
      const detail = await getJSON(`/api/topic-runs/${encodeURIComponent(run.id)}`);
      const author = cleanAccount((detail.items || []).find((item) => item && item.author)?.author);
      if (author || run.status === "done" || run.status === "failed") accountNames.set(run.id, author.trim());
    } catch {
      if (run.status === "done" || run.status === "failed") accountNames.set(run.id, "");
    }
  }));
  renderRuns();
}

function matchRun(run) {
  if (runFilters.mode && runMode(run) !== runFilters.mode) return false;
  if (runFilters.status && run.status !== runFilters.status) return false;
  if (runFilters.source && !runPlatform(run).split(" / ").includes(runFilters.source)) return false;
  if (runFilters.account) {
    const account = cleanAccount(accountNames.get(run.id) || "")
      || String(run.params?.account || run.params?.mid || "");
    if (!account.toLowerCase().includes(runFilters.account.toLowerCase())) return false;
  }
  const params = run.params || {};
  const words = runFilters.keyword.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const keyword = String(params.keyword || "").toLowerCase();
  return words.every((word) => keyword.includes(word));
}

function openRunInLibrary(run) {
  const query = new URLSearchParams();
  const platform = run.platform || (run.strategy.startsWith("douyin")
    ? "douyin"
    : run.strategy.startsWith("bilibili") ? "bilibili" : "");
  if (platform === "douyin") query.set("platform", "douyin");
  else if (platform === "bilibili") query.set("platform", "bili");
  query.set("from", run.id);
  location.href = `/ideas?${query.toString()}`;
}

function renderRuns() {
  runsEl.innerHTML = "";
  if (!runs.length) {
    runsEl.append(el("p", { class: "hint" }, "暂无采集任务，点右上角「采集」开始。"));
    return;
  }

  const rows = runs.filter(matchRun);
  const active = Boolean(runFilters.keyword || runFilters.account || runFilters.source || runFilters.mode || runFilters.status);
  countEl.textContent = active ? `${rows.length} / ${runs.length} 次执行` : `${runs.length} 次执行`;
  if (!rows.length) {
    runsEl.append(el("p", { class: "hint" }, "没有符合条件的采集任务。"));
    return;
  }

  const head = el("tr", {},
    el("th", {}, "状态"),
    el("th", {}, "方式"),
    el("th", {}, "任务ID"),
    el("th", {}, "关键词"),
    el("th", {}, "来源"),
    el("th", {}, "账号"),
    el("th", {}, "条数"),
    el("th", {}, "时长上限"),
    el("th", {}, "进度"),
    el("th", {}, "发起时间"),
    el("th", {}, "日志"),
  );
  const body = el("tbody");

  for (const run of rows) {
    const status = RUN_STATUS[run.status] || { label: run.status, cls: "idle" };
    const params = run.params || {};
    const progress = run.total ? `${run.done}/${run.total}` : "—";
    const requested = params.limit != null && params.limit !== "" ? String(params.limit) : "";
    const actual = run.total != null ? String(run.total) : "—";

    body.append(el("tr", {
      title: `点击到参考库查看该任务的采集结果 · ${runDetail(run).join(" · ")}`,
      onclick: () => openRunInLibrary(run),
    },
      el("td", {}, pill(status)),
      el("td", {}, el("div", { class: "tp-run-name" }, MODE_LABELS[runMode(run)] || run.label || "—")),
      el("td", { class: "tp-run-id", title: run.id }, run.id),
      el("td", {}, params.keyword || "—"),
      el("td", {}, runPlatform(run)),
      el("td", { class: "tp-account" }, runAccount(run)),
      el("td", {
        class: "tp-num",
        title: requested ? `请求 ${requested} 条，实收 ${actual} 条` : "",
      }, requested ? `${requested} / ${actual}` : "—"),
      el("td", { class: "tp-num" }, fmtLimit(params.max_duration) || "—"),
      el("td", { class: "tp-num" }, progress),
      el("td", { class: "tp-run-time" }, fmtStamp(run.created_at) || "—"),
      el("td", { class: "tp-row-actions", onclick: (event) => event.stopPropagation() },
        el("button", {
          class: "tp-mini", type: "button",
          onclick: () => openLogDrawer(run),
        }, `日志 ${(run.log || []).length}`),
        el("button", {
          class: "tp-mini", type: "button",
          onclick: () => openRunInLibrary(run),
        }, "结果"),
      ),
    ));
  }

  runsEl.append(el("div", { class: "ideas-wrap tp-runs-wrap" },
    el("table", { class: "ideas-table tp-runs-table" },
      el("thead", {}, head),
      body,
    ),
  ));
}

function hasActiveRun() {
  return runs.some((run) => run.status === "queued" || run.status === "running");
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!hasActiveRun()) return;
  pollTimer = setTimeout(async () => {
    await refreshRuns();
    schedulePoll();
  }, 2500);
}

async function refreshRuns() {
  try {
    const list = await getJSON("/api/topic-runs");
    runs = [...new Map((list || []).filter((run) => run && run.id).map((run) => [run.id, run])).values()];
  } catch (err) {
    runsEl.innerHTML = "";
    runsEl.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
    return;
  }
  runs.sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));
  renderRuns();
  ensureAccountNames();
  schedulePoll();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  formMsg.textContent = "";
  const mode = collectMode.value;
  const keyword = mode === "keyword" ? inputKeyword.value.trim() : "";
  const account = mode === "account" ? inputAccount.value.trim() : "";
  const hot = mode === "hot";
  const urls = mode === "urls" ? inputUrls.value.trim() : "";
  if (mode === "keyword" && !keyword) {
    formMsg.textContent = "请填写关键词";
    return;
  }
  if (mode === "account" && !account) {
    formMsg.textContent = "请填写账号";
    return;
  }
  if (mode === "urls" && !urls) {
    formMsg.textContent = "请填写视频链接";
    return;
  }
  const expect = [...document.querySelectorAll("#expectOptions input:checked")].map((input) => input.value);
  if (!expect.length) {
    formMsg.textContent = "至少选择一项期待的采集内容";
    return;
  }
  runBtn.disabled = true;
  try {
    const res = await fetch("/api/topic-runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: platformSelect.value,
        keyword,
        account,
        hot,
        urls,
        limit: Number(inputLimit.value) || 10,
        max_duration: Number(inputMaxDuration.value) || 0,
        expect,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `${res.status} 启动失败`);
    closeCollect();
    form.reset();
    syncCollectMode();
    updateAccountPlaceholder();
    await refreshRuns();
  } catch (err) {
    formMsg.textContent = err.message;
  } finally {
    runBtn.disabled = false;
  }
});

function updateAccountPlaceholder() {
  inputAccount.placeholder = platformSelect.value === "douyin"
    ? "抖音主页链接"
    : "UP主主页或 UID";
}

function syncCollectMode() {
  const mode = collectMode.value;
  keywordField.hidden = mode !== "keyword";
  accountField.hidden = mode !== "account";
  hotField.hidden = mode !== "hot";
  urlsField.hidden = mode !== "urls";
  if (mode !== "keyword") inputKeyword.value = "";
  if (mode !== "account") inputAccount.value = "";
  if (mode !== "urls") inputUrls.value = "";
  formMsg.textContent = "";
}

collectMode.addEventListener("change", syncCollectMode);
syncCollectMode();

platformSelect.addEventListener("change", updateAccountPlaceholder);
updateAccountPlaceholder();

function applyRunFilters() {
  runFilters.keyword = runKeyword.value.trim();
  runFilters.account = runAccountFilter.value.trim();
  runFilters.source = runSourceFilter.value;
  runFilters.mode = runModeFilter.value;
  runFilters.status = runStatusFilter.value;
  renderRuns();
}

runKeyword.addEventListener("keydown", (event) => {
  if (event.key === "Enter") applyRunFilters();
});
runAccountFilter.addEventListener("keydown", (event) => {
  if (event.key === "Enter") applyRunFilters();
});
runSearchBtn.addEventListener("click", applyRunFilters);
runClear.addEventListener("click", () => {
  runFilters.keyword = "";
  runFilters.account = "";
  runFilters.source = "";
  runFilters.mode = "";
  runFilters.status = "";
  runKeyword.value = "";
  runAccountFilter.value = "";
  runSourceFilter.value = "";
  runModeFilter.value = "";
  runStatusFilter.value = "";
  renderRuns();
  runKeyword.focus();
});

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
  await refreshRuns();
}

boot();
