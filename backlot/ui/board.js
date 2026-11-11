// Backlot project board — renders BoardState and stays live via SSE.

import {
  STAGE_ICONS, decisionCategoryLabel, el, fmtAgo, fmtClock, fmtDuration, fmtMoney, pipelineLabel, playbookLabel, runtimeLabel,
  getJSON, mediaURL, stageLabel, statusLabel, subscribe, thumbURL, waveBars,
} from "/ui/lib.js";

const rawProjectPath = location.pathname.split("/p/")[1] || "";
const projectId = decodeURIComponent(rawProjectPath);
const encodedProjectId = encodeURIComponent(projectId);
const app = document.getElementById("app");
const modal = document.getElementById("modal");
const player = document.getElementById("player");

player.addEventListener("ended", () => {
  document.querySelectorAll(".asset-row.is-playing").forEach((row) => row.classList.remove("is-playing"));
});

const THEME_KEY = "backlot.theme";
let currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
let state = null;
let projectChoices = [];
let selectedStage = null;   // stage selected for the 阶段成果 tab
let boardTab = "todo";      // board tab under the stage rail
let artifactFormat = "card"; // "card" | "json" — 阶段成果 view mode
let briefTab = "sources";    // research_brief tab: sources | points | angles
let openConcepts = null;     // Set of expanded proposal option ids
let activeRender = 0;
let replay = null;          // {t0, t1, t, playing} — replay mode when non-null
let firstPaint = true;
let startPrompted = false;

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
      render();
    },
  }, el("span", { class: "theme-toggle-icon", "aria-hidden": "true" }, currentTheme === "light" ? "☾" : "☀"));
}

applyTheme(currentTheme);

function startField(label, control, hint) {
  return el("label", { class: "nf-field" },
    el("span", { class: "nf-label" }, label),
    control,
    hint ? (hint.nodeType ? hint : el("span", { class: "nf-hint" }, hint)) : null,
  );
}

async function openStartProject() {
  const request = state && state.request;
  if (!request) return;
  const brief = (state.artifacts && state.artifacts.research_brief) || null;
  const angles = Array.isArray(brief?.angles_discovered) ? brief.angles_discovered : [];

  modal.innerHTML = "";
  const error = el("p", { class: "nf-error" });
  const pipelines = el("select", { name: "pipeline_type" });
  const playbooks = el("select", { name: "style_playbook" }, el("option", { value: "" }, "未指定"));
  const tts = el("select", { name: "tts_provider" },
    el("option", { value: "auto" }, "自动打分（推荐）"));
  const scenario = el("select", { name: "tts_scenario" },
    el("option", { value: "auto" }, "未指定（按原有打分）"));
  const scenarioHint = el("span", { class: "nf-hint" });
  const angle = el("select", { name: "research_angle" },
    el("option", { value: "" }, "不指定（由 agent 依据调研报告决定）"));
  for (const item of angles) {
    if (item && item.name) angle.append(el("option", { value: item.name }, item.name));
  }
  const angleHint = el("span", { class: "nf-hint" });
  const requirements = el("textarea", { name: "requirements", rows: "2", placeholder: "角度约束 / 禁区 / 交付标准，可留空" });
  const platform = el("input", { name: "target_platform", type: "text", placeholder: "douyin / bilibili / youtube …" });
  const duration = el("input", { name: "target_duration_seconds", type: "number", min: "1", step: "1", placeholder: "60" });
  const budget = el("input", { name: "budget_usd", type: "number", min: "0", step: "0.5", value: "2" });
  const audience = el("input", { name: "target_audience", type: "text", placeholder: "例如：关注 AI 工具的中文开发者" });
  const paid = el("input", { name: "allow_paid_apis", type: "checkbox" });
  const references = el("textarea", { name: "references", rows: "2", placeholder: "参考链接或素材路径，每行一个" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "启动项目");
  submit.disabled = true;
  const cancel = el("button", { class: "nf-cancel", type: "button", onclick: closeModal }, "取消");

  requirements.value = request.requirements || "";
  platform.value = request.target_platform || "";
  duration.value = request.target_duration_seconds ?? "";
  budget.value = request.budget_usd ?? 2;
  audience.value = request.target_audience || "";
  paid.checked = request.allow_paid_apis !== false;
  references.value = (request.references || []).join("\n");
  const syncAngleHint = () => {
    const selected = angles.find((item) => item.name === angle.value);
    angleHint.textContent = selected
      ? [selected.hook, selected.why_now].filter(Boolean).join(" · ")
      : "agent 将使用 research_brief 自行选择角度";
  };
  angle.addEventListener("change", syncAngleHint);
  syncAngleHint();

  const form = el("form", { class: "nf-form" },
    el("div", { class: "nf-summary" },
      el("p", { class: "nf-echo-line" }, el("strong", {}, "标题："), state.title),
      el("p", { class: "nf-echo-line" }, el("strong", {}, "主题："), request.topic || ""),
      request.research_objects && request.research_objects.length
        ? el("p", { class: "nf-echo-line" },
            el("strong", {}, "调研对象："), request.research_objects.join("；"))
        : null,
      request.reference_videos && request.reference_videos.length
        ? el("p", { class: "nf-echo-line" },
            el("strong", {}, "参考视频："), request.reference_videos.join("；"))
        : null,
      brief
        ? el("p", { class: "nf-echo-line" },
            el("strong", {}, "调研报告："), `${angles.length} 个角度 · ${(brief.sources || []).length} 个来源`)
        : el("p", { class: "nf-echo-line" }, el("strong", {}, "调研报告："), "尚未生成"),
    ),
    angles.length ? startField("采用调研角度", angle, angleHint) : null,
    el("div", { class: "nf-row" }, startField("Pipeline *", pipelines), startField("风格", playbooks)),
    el("div", { class: "nf-row" },
      startField("旁白场景", scenario, scenarioHint),
      startField("提供商（仅未选场景时）", tts, "选了场景就用场景映射的提供商和模型"),
    ),
    startField("角度与禁区", requirements),
    el("div", { class: "nf-row nf-row-3" },
      startField("平台", platform),
      startField("时长（秒）", duration),
      startField("预算（USD）", budget),
    ),
    el("div", { class: "nf-row" },
      startField("目标受众", audience),
      el("label", { class: "nf-check" }, paid, el("span", {}, "允许付费 API")),
    ),
    startField("参考素材", references, "每行一个链接或路径"),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    const payload = {
      pipeline_type: pipelines.value,
      style_playbook: playbooks.value || null,
      requirements: requirements.value || null,
      target_platform: platform.value || null,
      target_duration_seconds: duration.value ? Number(duration.value) : null,
      target_audience: audience.value || null,
      budget_usd: budget.value ? Number(budget.value) : null,
      allow_paid_apis: paid.checked,
      tts_scenario: scenario.value || "auto",
      tts_provider: tts.value || "auto",
      research_angle: angle.value || null,
      references: references.value.split("\n").map((s) => s.trim()).filter(Boolean),
    };
    try {
      const res = await fetch(`/api/project/${encodedProjectId}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 启动失败`);
      }
      closeModal();
      await refresh();
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  modal.append(
    el("span", { class: "modal-close", onclick: closeModal }, "ESC · 关闭"),
    el("div", { class: "modal-page start-modal" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, "启动项目"),
        el("p", { class: "nf-sub" }, "补充制作信息后，项目将从调研阶段切换到正式 pipeline。"),
        form,
      ),
    ),
  );
  modal.classList.add("open");

  try {
    const options = await getJSON("/api/options");
    const productionPipelines = options.pipelines.filter((p) => p !== "research");
    for (const p of productionPipelines) pipelines.append(el("option", { value: p }, pipelineLabel(p)));
    for (const s of options.playbooks) playbooks.append(el("option", { value: s }, playbookLabel(s)));
    for (const t of options.tts_providers || []) {
      if (t.value === "auto") continue;
      tts.append(el("option", { value: t.value, title: t.hint || "" }, t.label));
    }
    for (const s of options.tts_scenarios || []) {
      if (s.value === "auto") continue;
      scenario.append(el("option", { value: s.value, title: s.hint || "" }, s.label));
    }
    const syncScenarioHint = () => {
      const selected = (options.tts_scenarios || []).find((s) => s.value === scenario.value);
      scenarioHint.textContent = selected?.hint || "";
    };
    scenario.addEventListener("change", syncScenarioHint);
    syncScenarioHint();
    playbooks.value = request.style_playbook || "";
    tts.value = request.tts_provider || "auto";
    scenario.value = request.tts_scenario || "auto";
    syncScenarioHint();
    pipelines.value = productionPipelines.includes(request.pipeline_type)
      ? request.pipeline_type
      : productionPipelines.includes("animated-explainer")
        ? "animated-explainer"
        : (productionPipelines[0] || "");
    submit.disabled = false;
  } catch {
    error.textContent = "无法加载 pipeline / 风格列表，请刷新重试";
  }
}

async function loadProjectChoices() {
  try {
    projectChoices = await getJSON("/api/projects");
  } catch {
    projectChoices = [];
  }
  render();
}

// ---------------------------------------------------------------------------
// header slate
// ---------------------------------------------------------------------------

function renderProjectPicker(s) {
  const choices = projectChoices.filter((item) => item.project_id);
  if (!choices.some((item) => item.project_id === projectId)) {
    choices.unshift({ project_id: projectId, title: s.title });
  }
  const select = el("select", {
    "aria-label": "选择项目",
    onchange: (event) => {
      location.href = `/p/${encodeURIComponent(event.target.value)}${location.search}`;
    },
  }, choices.map((item) => el("option", {
    value: item.project_id,
    selected: item.project_id === projectId ? "selected" : null,
  }, item.title || item.project_id)));

  return el("label", { class: "project-picker" },
    el("span", {}, "当前项目"),
    select,
  );
}

function renderRenderPicker(s) {
  const renders = s.media.renders;
  if (!renders.length) return null;
  if (activeRender >= renders.length) activeRender = 0;
  const select = el("select", {
    "aria-label": "选择成片版本",
    onchange: (event) => {
      activeRender = Number(event.target.value);
      render();
    },
  }, renders.map((r, i) => el("option", {
    value: String(i),
    selected: i === activeRender ? "selected" : null,
  }, `${r.path.split("/").pop()} · ${fmtStamp(r.mtime)}`)));
  return el("div", { class: "render-picker" },
    el("span", { class: "rp-label" }, "成片版本"),
    select,
    el("span", { class: "rp-count" },
      `${renders.length} 个版本 · ${(renders[activeRender].size / 1048576).toFixed(1)}M`),
  );
}

function renderSlate(s) {
  const board = s.storyboard;
  const chips = [
    el("span", { class: "chip" }, `${pipelineLabel(s.pipeline.pipeline_type)}`),
    board && board.total_duration_seconds
      ? el("span", { class: "chip" }, `${board.scenes.length} 个场景 · ${fmtDuration(board.total_duration_seconds)}`)
      : null,
    s.style_playbook ? el("span", { class: "chip" }, playbookLabel(s.style_playbook)) : null,
  ];

  const awaiting = s.stages.find((x) => x.status === "awaiting_human");
  const inProgress = s.stages.find((x) => x.status === "in_progress");
  const stalled = s.stages.find((x) => x.stalled);
  let liveEl;
  if (awaiting) {
    liveEl = el("span", { class: "live" }, el("span", { class: "dot" }), "◈ 等待你的审批");
  } else if (stalled) {
    liveEl = el("span", { class: "live", style: "color:var(--red)" },
      el("span", { class: "dot", style: "background:var(--red);animation:none" }), "⚠ 可能停滞");
  } else if (s.live || inProgress) {
    liveEl = el("span", { class: "live" }, el("span", { class: "dot" }), "运行中");
  } else {
    liveEl = el("span", { class: "live idle" }, el("span", { class: "dot" }),
      `空闲${s.last_activity ? " · " + fmtAgo(s.last_activity) : ""}`);
  }

  const cost = el("div", { class: "cost" });
  if (s.cost) {
    const spent = s.cost.total_spent_usd ?? 0;
    const budget = spent + (s.cost.budget_remaining_usd ?? 0);
    const hasBudget = s.cost.budget_remaining_usd != null;
    const pct = hasBudget && budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
    cost.append(el("div", { class: "nums" }, el("b", {}, fmtMoney(spent)),
      hasBudget ? el("span", {}, ` / ${fmtMoney(budget)}`) : ""));
    if (hasBudget) {
      cost.append(el("div", { class: "bar" }, el("i", {
        class: pct > 90 ? "crit" : pct > 75 ? "warn" : "", style: `width:${pct}%`,
      })));
    }
  }

  return el("header", { class: "slate board-slate" },
    el("div", { class: "slate-main-row" },
      renderProjectPicker(s),
      ...chips,
      s.started === false
        ? el("button", { class: "btn-new", type: "button", onclick: openStartProject }, "启动项目")
        : null,
      el("div", { class: "spacer" }),
      renderThemeToggle(),
      liveEl,
      cost,
    ),
  );
}

// ---------------------------------------------------------------------------
// stage rail
// ---------------------------------------------------------------------------

function stageSub(st) {
  if (st.status === "awaiting_human") return "等待你的审批\n在聊天中回复后继续";
  if (st.status === "in_progress" && st.stalled) {
    return `可能停滞：${st.stalled_minutes} 分钟无活动\n请向代理询问状态`;
  }
  if (st.status === "in_progress" && st.partial_progress) {
    const done = st.partial_progress.completed_scene_ids;
    if (Array.isArray(done)) return `${done.length} 个场景已完成`;
    return "进行中";
  }
  if (st.status === "in_progress") return "进行中";
  if (st.status === "failed") return st.error ? String(st.error).slice(0, 60) : "失败";
  if (st.timestamp) {
    const approved = st.gated && st.human_approved ? " · 已批准" : "";
    return fmtClock(st.timestamp) + approved;
  }
  return "";
}

function renderRail(s) {
  const rail = el("nav", { class: "rail" });
  let pendingIndex = 1;
  for (const st of s.stages) {
    const cls = st.status === "completed" ? "done"
      : st.status === "in_progress" ? (st.stalled ? "active stalled" : "active")
      : st.status === "awaiting_human" ? "await"
      : st.status === "failed" ? "failed" : "";
    const icon = STAGE_ICONS[st.status] || String(pendingIndex);
    if (!STAGE_ICONS[st.status]) pendingIndex += 1;
    const subText = (st.undeclared ? `${stageSub(st)} · 未声明` : stageSub(st))
      .replace(/\s*\n\s*/g, " · ");
    const node = el("div", {
      class: `stage ${cls}${selectedStage === st.name ? " selected" : ""}${st.undeclared ? " undeclared" : ""}`,
      title: st.undeclared ? `"${st.name}" 已运行，但当前管线清单中没有声明` : null,
      onclick: () => selectStage(st.name),
    },
      el("span", { class: "line" }),
      el("span", { class: "node" }, icon),
      el("span", { class: "name" }, stageLabel(st.name)),
      el("span", { class: "sub" }, subText),
    );
    rail.append(node);
  }
  return rail;
}

function selectStage(stageName) {
  selectedStage = stageName;
  boardTab = "artifacts";
  render();
}

function showStageOutput(stageName, format) {
  selectedStage = stageName;
  artifactFormat = format;
  boardTab = "artifacts";
  render();
  requestAnimationFrame(() => {
    document.querySelector(".board-tabs-wrap")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function focusApproval() {
  const awaiting = state && state.stages.find((x) => x.status === "awaiting_human");
  if (awaiting) selectedStage = awaiting.name;
  render();
  requestAnimationFrame(() => {
    document.querySelector(".approval-review")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function currentStageName(s) {
  const active = s.stages.find((st) => st.status === "in_progress")
    || s.stages.find((st) => st.status === "awaiting_human");
  if (active) return active.name;
  const completed = [...s.stages].reverse().find((st) => st.status === "completed");
  const fallback = completed || s.stages[0];
  return fallback ? fallback.name : null;
}

const STAGE_ARTIFACTS = {
  research: ["research_brief"],
  proposal: ["proposal_packet"],
  idea: ["brief"],
  script: ["script"],
  scene_plan: ["scene_plan"],
  assets: ["asset_manifest"],
  edit: ["edit_decisions"],
  compose: ["render_report", "final_review"],
  publish: ["publish_log"],
};

function artifactNamesForStage(st) {
  const declared = Array.isArray(st.produces) ? st.produces : [];
  const fallback = STAGE_ARTIFACTS[st.name] || [];
  return [...new Set([...declared, ...fallback].filter(Boolean))];
}

function reviewMetrics(review) {
  const nested = review && review.summary && typeof review.summary === "object"
    ? review.summary : {};
  return {
    critical: Number((review && review.critical) ?? nested.critical ?? 0),
    suggestions: Number((review && review.suggestions) ?? nested.suggestions ?? 0),
    nitpicks: Number((review && review.nitpicks) ?? nested.nitpicks ?? 0),
  };
}

function reviewSummaryText(review) {
  if (!review) return "";
  if (typeof review.summary === "string") return review.summary;
  const nested = review.summary && typeof review.summary === "object" ? review.summary : {};
  const counts = reviewMetrics(review);
  return [
    review.decision ? statusLabel(review.decision) : null,
    `${counts.critical} 个严重问题`,
    `${counts.suggestions} 条建议`,
    nested.review_focus_met != null ? `评审重点 ${statusLabel(nested.review_focus_met)}` : null,
    nested.schema_validation ? `结构校验 ${statusLabel(nested.schema_validation)}` : null,
  ].filter(Boolean).join(" · ");
}

// ---------------------------------------------------------------------------
// script card
// ---------------------------------------------------------------------------

function scriptSections(script, limit) {
  const sections = script.sections || [];
  const shown = limit ? sections.slice(0, limit) : sections;
  const nodes = [];
  for (const sec of shown) {
    nodes.push(el("div", { class: "sp-slug" },
      `${(sec.id || "").toUpperCase()} — ${sec.label || "片段"} `,
      el("span", { class: "tc" }, `${fmtDuration(sec.start_seconds)} – ${fmtDuration(sec.end_seconds)}`)));
    if (sec.text) nodes.push(el("div", { class: "sp-action" }, sec.text));
    if (sec.speaker_directions) nodes.push(el("div", { class: "sp-paren" }, `(${sec.speaker_directions})`));
    const cues = sec.enhancement_cues || [];
    if (cues.length) {
      nodes.push(el("div", { style: "margin-left:42px" },
        cues.map((c) => el("span", { class: "sp-cue" }, `▸ ${c.type} · ${String(c.description || "").slice(0, 60)}`))));
    }
  }
  if (limit && sections.length > limit) {
    nodes.push(el("div", { class: "sp-fade" }, `… 还有 ${sections.length - limit} 个片段`));
  }
  return nodes;
}

function renderScriptCard(s) {
  const script = s.artifacts.script;
  if (!script) return null;
  const scriptStage = s.stages.find((x) => x.name === "script");
  const status = scriptStage ? scriptStage.status : "unknown";
  const stamp = status === "completed"
    ? el("span", { class: "script-status script-approved" }, "已批准")
    : status === "awaiting_human"
      ? el("span", { class: "script-status script-pending" }, "等待审批")
      : status === "in_progress"
        ? el("span", { class: "script-status script-draft" }, "草拟中")
        : null;

  const card = el("div", { class: "script-card script-preview", title: "点击展开完整脚本", onclick: openScriptModal },
    stamp,
    el("div", { class: "sp-title" }, script.title || s.title),
    el("div", { class: "sp-meta" },
      `脚本 · ${fmtDuration(script.total_duration_seconds)} · ${(script.sections || []).length} 个片段`),
    ...scriptSections(script, 4),
    el("span", { class: "sp-expand" }, "⤢ 展开脚本"),
  );
  return card;
}

function humanize(value) {
  return String(value || "artifact").replaceAll("_", " ");
}

function shortText(value, limit = 180) {
  const text = String(value || "").trim();
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
}

function reviewFact(label, value) {
  if (value == null || value === "") return null;
  return el("div", { class: "approval-fact" },
    el("span", {}, label),
    el("b", {}, value),
  );
}

function reviewFacts(items) {
  const facts = items.filter(Boolean);
  return facts.length ? el("div", { class: "approval-facts" }, facts) : null;
}

function titledItems(items, selectedId = null) {
  const rows = (items || []).slice(0, 4).map((item, index) => {
    if (item == null) return null;
    if (typeof item !== "object") {
      return el("li", {}, shortText(item));
    }
    const id = item.id || item.concept_id || item.option_id;
    const title = item.title || item.name || item.display_name || item.label || id || item.path || item.platform || item.description || `项目 ${index + 1}`;
    const detail = item.hook || item.why_this_works || item.summary || item.description || item.silhouette_notes;
    return el("li", { class: id && id === selectedId ? "selected" : "" },
      el("div", { class: "approval-item-title" }, shortText(title, 100),
        id && id === selectedId ? el("span", { class: "approval-selected" }, "已选") : null),
      detail && detail !== title ? el("p", {}, shortText(detail)) : null,
    );
  }).filter(Boolean);
  return rows.length ? el("ul", { class: "approval-items" }, rows) : null;
}

function genericArtifactSummary(artifact) {
  const facts = [];
  const items = [];
  for (const [key, value] of Object.entries(artifact || {})) {
    if (["version", "decision_log_ref"].includes(key)) continue;
    if (["string", "number", "boolean"].includes(typeof value)) {
      facts.push(reviewFact(humanize(key), shortText(value, 90)));
    } else if (Array.isArray(value)) {
      facts.push(reviewFact(humanize(key), `${value.length} 项`));
      if (!items.length && value.length) items.push(titledItems(value));
    }
    if (facts.length >= 6) break;
  }
  return [reviewFacts(facts), ...items].filter(Boolean);
}

function renderCutTable(cuts) {
  const head = el("div", { class: "cut-row cut-head" },
    el("span", {}, "剪辑点"),
    el("span", {}, "时间"),
    el("span", {}, "时长"),
    el("span", {}, "理由"),
    el("span", {}, "转场"),
  );
  const rows = cuts.map((cut) => {
    const inS = Number(cut.in_seconds);
    const outS = Number(cut.out_seconds);
    const hasTime = Number.isFinite(inS) && Number.isFinite(outS);
    const tin = cut.transition_in;
    const tout = cut.transition_out;
    const transition = [tin, tout && tout !== tin ? tout : null].filter(Boolean).join(" → ") || "—";
    return el("div", { class: "cut-row" },
      el("span", { class: "cut-id" }, cut.id || "—"),
      el("span", {}, hasTime ? `${fmtDuration(inS)}–${fmtDuration(outS)}` : "—"),
      el("span", {}, hasTime ? `${(outS - inS).toFixed(1)}s` : "—"),
      el("span", { title: cut.reason || "" }, shortText(cut.reason || "—", 80)),
      el("span", { class: "cut-trans", title: transition }, transition),
    );
  });
  return el("div", { class: "cut-table" }, head, ...rows);
}

function renderAssetTable(assets) {
  const head = el("div", { class: "asset-row asset-head" },
    el("span", {}, "素材"),
    el("span", {}, "类型"),
    el("span", {}, "场景"),
    el("span", {}, "时长"),
    el("span", {}, "来源工具"),
    el("span", {}, "文件"),
  );
  const rows = assets.map((asset) => {
    const path = asset.path || "";
    const playable = /\.(mp3|wav|m4a|ogg)$/i.test(path);
    const pathCell = el("span", {
      class: `asset-path${playable ? " is-playable" : ""}`,
      title: playable ? `点击播放：${path}` : path,
    }, path || "—");
    if (playable) {
      pathCell.onclick = () => {
        const row = pathCell.parentElement;
        if (player.dataset.assetPath === path && !player.paused) {
          player.pause();
          row.classList.remove("is-playing");
          return;
        }
        document.querySelectorAll(".asset-row.is-playing").forEach((item) => item.classList.remove("is-playing"));
        player.src = mediaURL(projectId, path);
        player.dataset.assetPath = path;
        row.classList.add("is-playing");
        player.play().catch(() => row.classList.remove("is-playing"));
      };
    }
    return el("div", { class: "asset-row" },
      el("span", { class: "asset-id" }, asset.id || "—"),
      el("span", {}, asset.type || "—"),
      el("span", {}, asset.scene_id || "—"),
      el("span", {}, asset.duration_seconds != null ? fmtDuration(asset.duration_seconds) : "—"),
      el("span", { class: "asset-source" }, asset.source_tool || asset.provider || "—"),
      pathCell,
    );
  });
  return el("div", { class: "asset-table" }, head, ...rows);
}

function renderConceptList(options, selectedId) {
  if (!openConcepts) openConcepts = new Set(selectedId ? [selectedId] : []);
  return el("div", { class: "concept-list" }, options.map((option) => {
    const id = option.id || "";
    const open = openConcepts.has(id);
    const metaText = [
      option.narrative_structure,
      option.target_platform,
      option.target_duration_seconds ? fmtDuration(option.target_duration_seconds) : null,
      option.tone,
    ].filter(Boolean).join(" · ");
    const head = el("button", {
      class: `concept-head${open ? " is-open" : ""}`,
      type: "button",
      "aria-expanded": String(open),
      onclick: () => {
        if (openConcepts.has(id)) openConcepts.delete(id);
        else openConcepts.add(id);
        render();
      },
    },
      el("span", { class: "concept-title" }, option.title || option.id || ""),
      id === selectedId ? el("span", { class: "concept-selected" }, "已选") : null,
      el("span", { class: "concept-caret" }, open ? "−" : "+"),
    );
    if (!open) {
      return el("div", { class: `concept${id === selectedId ? " is-selected" : ""}` }, head,
        option.hook ? el("p", { class: "concept-hook" }, option.hook) : null);
    }
    return el("div", { class: `concept${id === selectedId ? " is-selected" : ""}` }, head,
      el("div", { class: "concept-body" },
        option.hook ? el("p", {}, option.hook) : null,
        option.core_message ? el("p", { class: "concept-core" }, option.core_message) : null,
        option.key_points && option.key_points.length
          ? el("ul", { class: "concept-points" }, ...option.key_points.map((point) => el("li", {}, point)))
          : null,
        option.visual_approach
          ? el("p", { class: "concept-field" }, el("b", {}, "视觉方案"), option.visual_approach)
          : null,
        metaText ? el("p", { class: "concept-meta" }, metaText) : null,
        option.cta
          ? el("p", { class: "concept-field" }, el("b", {}, "CTA"), option.cta)
          : null,
        option.why_this_works
          ? el("p", { class: "concept-field" }, el("b", {}, "为什么成立"), option.why_this_works)
          : null,
        option.grounded_in && option.grounded_in.length
          ? el("p", { class: "concept-meta" }, `依据 ${option.grounded_in.join(" · ")}`)
          : null,
      ));
  }));
}

function renderDataPointTable(points, showTitle = true) {
  const head = el("div", { class: "brief-row brief-head" },
    el("span", {}, "数据点"),
    el("span", {}, "来源"),
    el("span", {}, "可信度"),
  );
  const rows = points.map((point) => el("div", { class: "brief-row" },
    el("span", { class: "brief-claim" }, point.claim || "—"),
    el("span", { class: "brief-src", title: point.source_url || "" }, point.source_name || "—"),
    el("span", { class: "brief-cred" }, point.credibility || "—"),
  ));
  return el("div", { class: "brief-table" },
    showTitle ? el("div", { class: "brief-block-title" }, `数据点 · ${points.length}`) : null,
    head, ...rows);
}

function renderSourceList(sources, showTitle = true) {
  return el("div", { class: "brief-block" },
    showTitle ? el("div", { class: "brief-block-title" }, `来源 · ${sources.length}`) : null,
    ...sources.map((source) => el("div", { class: "brief-source" },
      el("a", { href: source.url || "#", target: "_blank", rel: "noreferrer" },
        source.title || source.url || "—"),
      el("span", { class: "brief-src-meta" },
        [source.reliability, source.used_for].filter(Boolean).join(" · ")),
    )));
}

function renderAngleList(angles, showTitle = true) {
  return el("div", { class: "brief-block" },
    showTitle ? el("div", { class: "brief-block-title" }, `切入角度 · ${angles.length}`) : null,
    ...angles.map((angle) => el("div", { class: "brief-angle" },
      el("div", { class: "brief-angle-title" }, angle.name || ""),
      angle.hook ? el("p", {}, angle.hook) : null,
      angle.why_now ? el("p", { class: "brief-why" }, angle.why_now) : null,
    )));
}

function artifactReviewContent(name, artifact) {
  if (name === "brief") {
    return [
      artifact.hook ? el("p", { class: "approval-lead" }, artifact.hook) : null,
      reviewFacts([
        reviewFact("平台", artifact.target_platform),
        reviewFact("时长", artifact.target_duration_seconds != null ? fmtDuration(artifact.target_duration_seconds) : null),
        reviewFact("语气", artifact.tone),
        reviewFact("风格", artifact.style),
      ]),
      titledItems(artifact.key_points),
    ].filter(Boolean);
  }
  if (name === "proposal_packet") {
    const selected = (artifact.selected_concept || {}).concept_id;
    const plan = artifact.production_plan || {};
    const cost = artifact.cost_estimate || {};
    return [
      reviewFacts([
        reviewFact("运行时", runtimeLabel(plan.render_runtime)),
        reviewFact("管线", plan.pipeline),
        reviewFact("预估成本", cost.total_estimated_usd != null ? fmtMoney(cost.total_estimated_usd) : null),
        reviewFact("方案", Array.isArray(artifact.concept_options) ? artifact.concept_options.length : null),
      ]),
      renderConceptList(artifact.concept_options || [], selected),
      (artifact.selected_concept || {}).rationale
        ? el("p", { class: "approval-rationale" },
          el("b", {}, "选择原因  "), shortText(artifact.selected_concept.rationale))
        : null,
    ].filter(Boolean);
  }
  if (name === "research_brief") {
    const angles = Array.isArray(artifact.angles_discovered) ? artifact.angles_discovered : [];
    const points = Array.isArray(artifact.data_points) ? artifact.data_points : [];
    const sources = Array.isArray(artifact.sources) ? artifact.sources : [];
    const tabs = [
      { key: "sources", label: "来源", count: sources.length },
      { key: "points", label: "数据点", count: points.length },
      { key: "angles", label: "角度", count: angles.length },
    ];
    const current = tabs.some((tab) => tab.key === briefTab) ? briefTab : "sources";
    return [
      artifact.research_date
        ? el("p", { class: "brief-date" }, `调研日期 ${artifact.research_date}`)
        : null,
      artifact.research_summary ? el("p", { class: "brief-summary" }, artifact.research_summary) : null,
      el("div", { class: "brief-tabs" }, tabs.map((tab) => el("button", {
        class: `brief-tab${tab.key === current ? " is-active" : ""}`,
        type: "button",
        onclick: () => { briefTab = tab.key; render(); },
      }, `${tab.label} ${tab.count}`))),
      current === "sources" ? renderSourceList(sources, false)
        : current === "points" ? renderDataPointTable(points, false)
        : renderAngleList(angles, false),
    ].filter(Boolean);
  }
  if (name === "script") {
    const first = (artifact.sections || [])[0];
    return [
      reviewFacts([
        reviewFact("时长", fmtDuration(artifact.total_duration_seconds)),
        reviewFact("片段", (artifact.sections || []).length),
      ]),
      first && first.text ? el("p", { class: "approval-lead" }, shortText(first.text, 220)) : null,
      el("p", { class: "approval-guidance" }, "完整脚本预览显示在下方。"),
    ].filter(Boolean);
  }
  if (name === "scene_plan") {
    const scenes = artifact.scenes || [];
    const end = scenes.reduce((max, scene) => Math.max(max, Number(scene.end_seconds) || 0), 0);
    return [
      reviewFacts([
        reviewFact("场景", scenes.length),
        reviewFact("时长", end ? fmtDuration(end) : null),
      ]),
      titledItems(scenes),
      el("p", { class: "approval-guidance" }, "请在下方分镜板中检查时长与镜头覆盖。"),
    ].filter(Boolean);
  }
  if (name === "asset_manifest") {
    const assets = artifact.assets || [];
    const types = [...new Set(assets.map((asset) => asset.type).filter(Boolean))];
    return [
      reviewFacts([
        reviewFact("素材", assets.length),
        reviewFact("类型", types.join(", ")),
        reviewFact("生成成本", artifact.total_cost_usd != null ? fmtMoney(artifact.total_cost_usd) : null),
      ]),
      assets.length ? renderAssetTable(assets) : null,
      el("p", { class: "approval-guidance" }, "批准合成前，请在下方胶片条中检查每个生成版本。"),
    ].filter(Boolean);
  }
  if (name === "edit_decisions") {
    const cuts = Array.isArray(artifact.cuts) ? artifact.cuts : [];
    return [
      reviewFacts([
        reviewFact("剪辑点", cuts.length || null),
        reviewFact("运行时", runtimeLabel(artifact.render_runtime || (artifact.metadata || {}).render_runtime)),
      ]),
      cuts.length ? renderCutTable(cuts) : null,
    ].filter(Boolean);
  }
  if (name === "render_report") {
    return [
      reviewFacts([
        reviewFact("输出", Array.isArray(artifact.outputs) ? artifact.outputs.length : null),
        reviewFact("时长", artifact.duration_seconds != null ? fmtDuration(artifact.duration_seconds) : null),
      ]),
      titledItems(artifact.outputs),
    ].filter(Boolean);
  }
  if (name === "publish_log") {
    const entries = Array.isArray(artifact.entries) ? artifact.entries : [];
    return [
      reviewFacts([reviewFact("发布目标", entries.length || null)]),
      ...entries.map((entry) => {
        const meta = entry.metadata_used || {};
        const chapters = Array.isArray(meta.chapters) ? meta.chapters : [];
        return el("div", { class: "publish-entry" },
          el("div", { class: "publish-head" },
            el("b", {}, entry.platform || entry.destination || "发布目标"),
            entry.status ? el("span", { class: "publish-status" }, statusLabel(entry.status)) : null,
            entry.visibility ? el("span", { class: "publish-meta" }, entry.visibility) : null,
            entry.timestamp ? el("span", { class: "publish-meta" }, fmtDateTime(entry.timestamp)) : null,
          ),
          entry.export_path ? el("div", { class: "publish-path" }, entry.export_path) : null,
          meta.title ? el("div", { class: "publish-title" }, meta.title) : null,
          meta.description ? el("p", { class: "publish-desc" }, meta.description) : null,
          meta.hashtags && meta.hashtags.length
            ? el("div", { class: "publish-tags" }, meta.hashtags.join("  "))
            : null,
          chapters.length
            ? el("div", { class: "publish-chapters" },
              el("span", { class: "publish-sub" }, `章节 · ${chapters.length}`),
              ...chapters.map((chapter) =>
                el("span", {}, `${fmtDuration(chapter.start_seconds)} ${chapter.title || ""}`)))
            : null,
        );
      }),
    ].filter(Boolean);
  }
  return genericArtifactSummary(artifact);
}

function artifactReviewTitle(name, artifact, s) {
  if (name === "proposal_packet") {
    const selected = (artifact.selected_concept || {}).concept_id;
    const concept = (artifact.concept_options || []).find((item) => item.id === selected);
    return (concept && concept.title) || "制作提案";
  }
  if (name === "research_brief") return artifact.topic || "研究简报";
  if (name === "scene_plan") return "分镜规划";
  if (name === "asset_manifest") return "生成素材";
  if (name === "edit_decisions") return "剪辑决策";
  if (name === "render_report") return "渲染报告";
  if (name === "publish_log") return "发布计划";
  return artifact.title || artifact.name || s.title;
}

function renderApprovalReview(s) {
  const awaiting = s.stages.find((item) => item.status === "awaiting_human");
  if (!awaiting) return null;
  // The approval card belongs to 当前待办 only — each tab shows its own content.
  if (boardTab !== "todo") return null;

  const names = artifactNamesForStage(awaiting);
  const entries = names
    .filter((name) => name !== "decision_log")
    .map((name) => [name, s.artifacts[name]])
    .filter(([, artifact]) => artifact && typeof artifact === "object");
  const stageIndex = s.stages.findIndex((item) => item.name === awaiting.name);
  const nextStage = stageIndex >= 0 ? s.stages[stageIndex + 1] : null;
  const review = awaiting.review || {};
  const reviewSummary = reviewSummaryText(review);

  const artifacts = entries.map(([name, artifact]) => el("article", {
    class: "approval-artifact",
    "data-artifact": name,
  },
    el("div", { class: "approval-artifact-kicker" }, humanize(name)),
    el("h2", {}, artifactReviewTitle(name, artifact, s)),
    ...artifactReviewContent(name, artifact),
  ));

  if (!artifacts.length) {
    artifacts.push(el("div", { class: "approval-missing", role: "alert" },
      el("b", {}, "没有找到可审阅的内容。 "),
      names.length
        ? `检查点 ${stageLabel(awaiting.name)} 声明了 ${names.map(humanize).join(", ")}，但 Backlot 无法加载。`
        : `检查点 ${stageLabel(awaiting.name)} 没有声明工件。`,
    ));
  }

  return el("section", { class: "approval-review", "data-stage": awaiting.name },
    el("div", { class: "approval-review-head" },
      el("div", {},
        el("div", { class: "approval-eyebrow" }, "审批关口"),
        el("h2", {}, `${stageLabel(awaiting.name)}已准备好，等待你的审阅`),
        el("p", {}, "请在这里审阅工件，然后在聊天中回复“批准”或提出修改。"),
      ),
      el("span", { class: "approval-status" }, "等待审批"),
    ),
    reviewSummary ? el("div", { class: "approval-review-note" },
      el("b", {}, "自检结论  "), shortText(reviewSummary, 260)) : null,
    el("div", { class: "approval-artifacts" }, artifacts),
    el("div", { class: "approval-review-foot" },
      el("span", {}, nextStage
        ? `批准后进入：${stageLabel(nextStage.name)}。`
        : "这是最后一处审批关口。"),
      el("button", { type: "button", onclick: () => showStageOutput(awaiting.name, "json") }, "查看完整工件"),
    ),
  );
}

function openScriptModal() {
  const script = state && state.artifacts.script;
  if (!script) return;
  modal.innerHTML = "";
  modal.append(
    el("span", { class: "modal-close", onclick: closeModal }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "script-card", style: "cursor:default" },
        el("div", { class: "sp-title" }, script.title || state.title),
        el("div", { class: "sp-meta" },
          `脚本 · ${fmtDuration(script.total_duration_seconds)} · ${(script.sections || []).length} 个片段`),
        ...scriptSections(script, 0),
        el("div", { class: "sp-fade" }, "结束"),
      )),
  );
  modal.classList.add("open");
}

function openNarrModal(card) {
  modal.innerHTML = "";
  const meta = [sceneLabel(card.id), card.section_label, fmtDuration(card.duration_seconds)]
    .filter(Boolean).join(" · ");
  modal.append(
    el("span", { class: "modal-close", onclick: closeModal }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "script-card", style: "cursor:default" },
        el("div", { class: "sp-meta" }, meta),
        card.narration ? el("div", { class: "sp-action", style: "margin-left:0" }, card.narration) : null,
        card.shot_intent ? el("div", { class: "sp-paren", style: "margin-left:0" }, `意图 — ${card.shot_intent}`) : null,
        card.description ? el("div", { class: "sp-paren", style: "margin-left:0" }, card.description) : null,
      )),
  );
  modal.classList.add("open");
}

function closeModal() { modal.classList.remove("open"); }
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });

// ---------------------------------------------------------------------------
// right rail: decisions, activity
// ---------------------------------------------------------------------------

function decisionEntries(s) {
  const log = s.artifacts.decision_log;
  const decisions = (log && log.decisions) || [];
  if (!decisions.length) return [];
  // Collapse by category+subject: a decision that changed mid-run (e.g. voice
  // openai_onyx → chirp3) is superseded by the later entry — show the CURRENT
  // choice, not the first one recorded, and mark that it was revised.
  const current = new Map();
  decisions.forEach((d, i) => {
    const key = `${d.category || "decision"}::${d.subject || ""}`;
    const prev = current.get(key);
    current.set(key, { d, order: i, revised: prev ? prev.revised + 1 : 0 });
  });
  return [...current.values()].sort((a, b) => b.order - a.order).slice(0, 8);
}

function decisionRows(s) {
  return decisionEntries(s).map(({ d, revised }) => {
    const selLabel = (() => {
      // Prefer the human label of the selected option over its bare id.
      const opt = (d.options_considered || []).find((o) => (o.option_id ?? o.label) === d.selected);
      return (opt && opt.label) || d.selected || "";
    })();
    const alts = (d.options_considered || [])
      .filter((o) => (o.option_id ?? o.label) !== d.selected && (o.option_id || o.label));
    const stageEntry = s.stages.find((item) => item.name === d.stage);
    const stamp = d.timestamp || (stageEntry && stageEntry.timestamp);
    const when = stamp ? fmtDateTime(stamp) : "";
    return el("div", { class: "decision" },
      el("div", { class: "d-cat" }, `${decisionCategoryLabel(d.category)}${d.confidence ? ` · ${d.confidence}` : ""}`,
        revised ? el("span", { class: "d-revised" }, " · 已修改") : null,
        when ? el("span", { class: "d-time" }, when) : null),
      el("div", { class: "d-pick" }, `${d.subject || ""} `, el("span", { class: "arrow" }, "→"), ` ${selLabel}`),
      d.reason ? el("div", { class: "d-why" }, d.reason) : null,
      alts.length ? el("div", { class: "d-alt" }, "同时考虑： ",
        alts.slice(0, 3).map((o, i) => [i ? " · " : "", el("s", {}, o.label || o.option_id)]).flat()) : null,
    );
  });
}

function activityRows(s) {
  const events = s.events || [];
  if (!events.length) return [];
  // A start is "running" only until a later finish/error for the same
  // tool+scene closes it — closed starts are dropped (the finish row tells
  // the story), unmatched starts render as live. Counted (not keyed-single)
  // so parallel runs of the same tool on the same scene stay visible.
  const open = new Map(); // key -> {count, ev}
  const eventsToShow = [];
  for (const ev of events) {
    const key = `${ev.tool}:${ev.scene_id || ""}`;
    if (ev.event === "start") {
      const slot = open.get(key) || { count: 0, ev };
      slot.count += 1;
      slot.ev = ev;
      open.set(key, slot);
    } else {
      const slot = open.get(key);
      if (slot) {
        slot.count -= 1;
        if (slot.count <= 0) open.delete(key);
      }
      eventsToShow.push(ev);
    }
  }
  for (const slot of open.values()) eventsToShow.push(slot.ev);
  eventsToShow.sort((a, b) => String(a.ts).localeCompare(String(b.ts)));
  const rows = [];
  for (const ev of eventsToShow.slice(-10).reverse()) {
    let statusEl;
    if (ev.event === "finish") {
      statusEl = el("span", { class: `status ${ev.success === false ? "err" : "ok"}` },
        `${ev.success === false ? "✕" : "✓"}${ev.duration_s != null ? ` ${ev.duration_s.toFixed ? ev.duration_s.toFixed(1) : ev.duration_s}s` : ""}${ev.cost_usd ? ` ${fmtMoney(ev.cost_usd)}` : ""}`);
    } else if (ev.event === "error") {
      statusEl = el("span", { class: "status err" }, "✕");
    } else {
      statusEl = el("span", { class: "status run" }, "● 运行中");
    }
    rows.push(el("div", { class: "act-row" },
      el("span", { class: "t" }, fmtClock(ev.ts)),
      el("span", { class: "tool" }, ev.tool || ""),
      el("span", { class: "target" }, ev.scene_id || ""),
      statusEl,
    ));
  }
  return rows;
}

function renderActivityPanel(s) {
  const rows = activityRows(s);
  const bar = renderReplayBar(state);
  const list = rows.length
    ? el("div", { class: "activity-list" }, ...rows)
    : el("div", { class: "tab-empty" }, "还没有活动记录。");
  return el("div", {}, bar, list);
}

// ---------------------------------------------------------------------------
// board tabs: todo, stage artifacts, activity, decision log
// ---------------------------------------------------------------------------

function todoItems(s) {
  const items = [];
  for (const st of s.stages) {
    const label = stageLabel(st.name);
    if (st.status === "awaiting_human") {
      items.push({ stage: st.name, label, kind: "等待审批", text: "在聊天中回复审批意见后继续" });
    } else if (st.status === "in_progress" && st.stalled) {
      items.push({
        stage: st.name, label, kind: "可能停滞",
        text: `${st.stalled_minutes} 分钟无活动，建议向代理询问状态`,
      });
    } else if (st.status === "in_progress") {
      const done = st.partial_progress && st.partial_progress.completed_scene_ids;
      items.push({
        stage: st.name, label, kind: "进行中",
        text: Array.isArray(done) ? `${done.length} 个场景已完成` : "代理正在推进该阶段",
      });
    } else if (st.status === "failed") {
      items.push({
        stage: st.name, label, kind: "失败",
        text: st.error ? String(st.error).slice(0, 120) : "阶段失败，需要处理",
      });
    }
  }
  return items;
}

const ARTIFACT_VISUALS = {
  script: renderScriptCard,
  scene_plan: renderStoryboard,
  asset_manifest: renderFoundMedia,
  render_report: renderRenders,
};

function stageArtifactNames(s, stageName) {
  const st = s.stages.find((x) => x.name === stageName);
  if (!st) return [];
  return artifactNamesForStage(st).filter((n) => s.artifacts[n]);
}

function artifactText(artifact) {
  if (artifact == null) return "";
  if (typeof artifact === "string") return artifact;
  try {
    return JSON.stringify(artifact, null, 2);
  } catch {
    return String(artifact);
  }
}

function artifactVisual(s, name) {
  const renderer = ARTIFACT_VISUALS[name];
  return renderer ? renderer(s) : null;
}

function formatButton(mode, label) {
  return el("button", {
    class: `artifact-format${artifactFormat === mode ? " is-active" : ""}`,
    type: "button",
    onclick: () => {
      artifactFormat = mode;
      render();
    },
  }, label);
}

function stageSummaryCard(s, name, artifact) {
  return el("article", { class: "stage-artifact-card" },
    el("div", { class: "artifact-kicker" }, name),
    el("h3", {}, artifactReviewTitle(name, artifact, s)),
    ...artifactReviewContent(name, artifact),
  );
}

function tabButton(key, label, count) {
  return el("button", {
    class: `set-tab${boardTab === key ? " is-active" : ""}`,
    type: "button",
    onclick: () => {
      if (key !== "activity" && replay) clearReplay();
      boardTab = key;
      render();
    },
  }, label, count ? el("span", { class: "tab-count" }, String(count)) : null);
}

function renderTodoPanel(s) {
  const items = todoItems(s);
  if (!items.length) return el("div", { class: "tab-empty" }, "当前没有待办事项。");
  return el("div", {}, ...items.map((item) =>
    el("div", {
      class: "todo-row",
      title: item.kind === "等待审批" ? "点击查看审批内容" : "点击打开该阶段详情",
      onclick: item.kind === "等待审批" ? focusApproval : () => selectStage(item.stage),
    },
      el("span", { class: "todo-stage" }, item.label),
      el("span", { class: "todo-kind" }, item.kind),
      el("span", { class: "todo-text" }, item.text),
    )));
}

function renderArtifactsPanel(s) {
  const st = s.stages.find((x) => x.name === selectedStage);
  if (!st) return el("div", { class: "tab-empty" }, "点击上方进度条中的阶段，查看该阶段的产出。");
  const names = stageArtifactNames(s, selectedStage);
  if (!names.length) return el("div", { class: "tab-empty" }, `${stageLabel(st.name)}阶段还没有产出。`);
  const meta = [
    statusLabel(st.status),
    st.versions > 1 ? `v${st.versions}` : null,
    st.timestamp ? fmtClock(st.timestamp) : null,
  ].filter(Boolean);
  const isRenderReport = names.includes("render_report");
  const renders = s.media.renders;
  const currentRender = isRenderReport && renders.length
    ? renders[Math.min(activeRender, renders.length - 1)]
    : null;
  const body = el("div", { class: "stage-output-body" });
  for (const name of names) {
    const artifact = s.artifacts[name];
    const block = el("div", { class: "artifact-block" });
    if (artifactFormat === "json") {
      block.append(
        el("div", { class: "artifact-kicker" }, name),
        el("pre", { class: "artifact-text" }, artifactText(artifact)),
      );
    } else {
      const visual = artifactVisual(s, name);
      block.append(visual
        ? el("div", { class: "artifact-visual" }, visual)
        : stageSummaryCard(s, name, artifact));
    }
    body.append(block);
  }
  return el("div", {},
    el("div", { class: "stage-output-head" },
      isRenderReport
        ? el("span", { class: "stage-output-title" }, currentRender ? currentRender.path.split("/").pop() : "")
        : el("span", { class: "stage-output-title" }, stageLabel(st.name)),
      isRenderReport
        ? el("span", { class: "stage-output-meta" },
          currentRender ? `${fmtStamp(currentRender.mtime)} · ${(currentRender.size / 1048576).toFixed(1)} MB` : "")
        : el("span", { class: "stage-output-meta" }, meta.join(" · ")),
      el("div", { class: "artifact-formats" },
        formatButton("card", "卡片"),
        formatButton("json", "JSON"),
      ),
    ),
    body);
}

function renderDecisionsPanel(s) {
  const rows = decisionRows(s);
  if (!rows.length) return el("div", { class: "tab-empty" }, "还没有决策记录。");
  return el("div", {}, ...rows);
}

function renderBoardTabs(s) {
  const decisions = decisionEntries(s).length;
  const activity = activityRows(s).length;
  const panel = boardTab === "artifacts" ? renderArtifactsPanel(s)
    : boardTab === "activity" ? renderActivityPanel(s)
    : boardTab === "decisions" ? renderDecisionsPanel(s)
    : renderTodoPanel(s);
  return el("section", { class: "board-tabs-wrap" },
    el("div", { class: "board-tabs" },
      tabButton("todo", "当前待办", todoItems(s).length),
      tabButton("artifacts", "阶段成果", selectedStage ? stageArtifactNames(s, selectedStage).length : 0),
      tabButton("activity", "活动", activity),
      tabButton("decisions", "决策记录", decisions),
    ),
    el("div", { class: "board-tab-body" }, panel),
  );
}

// ---------------------------------------------------------------------------
// storyboard filmstrip
// ---------------------------------------------------------------------------

function sceneLabel(id) {
  // "sc4" → "SC 04", "scene-11" → "SC 11", anything else → uppercased id
  const m = String(id).match(/(\d+)\s*$/);
  if (m) return `场 ${m[1].padStart(2, "0")}`;
  return String(id).toUpperCase().slice(0, 10);
}

function sceneCard(s, card) {
  const dur = card.duration_seconds;
  const width = Math.max(132, Math.min(300, 70 + (dur || 3) * 26));
  const wrap = el("div", { class: "scene-card", style: `width:${width}px` });

  const slate = el("div", { class: "sc-slate" },
    el("span", { class: "num" }, sceneLabel(card.id)),
    card.takes.length > 1 ? el("span", { class: "take" }, `${card.takes.length} 版`) : null,
    card.hero_moment ? el("span", { class: "hero" }, "★ 重点") : null,
    el("span", { class: "dur" }, fmtDuration(dur)),
  );
  wrap.append(slate);

  // visual slot
  let thumb;
  if (card.generating) {
    thumb = el("div", { class: "thumb generating" },
      el("div", { class: "shimmer" }),
      el("div", { class: "gen-label" },
        el("span", {}, "◉ 生成中"),
        el("span", { class: "sub" }, card.generating_tool || "")));
  } else if (card.visual && card.visual.exists) {
    const v = card.visual;
    const badge = [v.model || v.source_tool, v.cost_usd != null ? fmtMoney(v.cost_usd) : null,
      v.quality_score != null ? `质量 ${v.quality_score}` : null].filter(Boolean).join(" · ");
    if (v.type === "video") {
      thumb = el("div", { class: "thumb approved" },
        el("video", { src: mediaURL(s.project_id, v.path), muted: "", preload: "metadata", playsinline: "" }),
        el("span", { class: "play" }, "▶"),
        badge ? el("span", { class: "badge" }, badge) : null);
      thumb.onclick = () => {
        const vid = thumb.querySelector("video");
        if (vid.paused) vid.play(); else vid.pause();
      };
    } else {
      const img = el("img", { src: thumbURL(s.project_id, v.path, 640), loading: "lazy", alt: "" });
      // A thumbnail that fails to load must never show a broken-image icon —
      // fall back to the shot spec in place (F: broken links).
      img.onerror = () => {
        const t = img.closest(".thumb");
        if (!t) return;
        t.className = "thumb spec";
        t.innerHTML = "";
        t.append(el("div", { class: "spec-in" },
          el("div", { class: "spec-desc" }, card.description || "素材不可用"),
          el("div", { class: "spec-shot" }, [card.framing, card.movement].filter(Boolean).join(" · ").slice(0, 70))));
      };
      thumb = el("div", { class: "thumb approved" }, img,
        v.snapshot ? el("span", { class: "badge" }, "快照") : (badge ? el("span", { class: "badge" }, badge) : null));
    }
  } else if (card.type === "animation") {
    // Bespoke/atelier scene with no snapshot yet — name it as such rather
    // than "尚无素材" (the composition IS the asset).
    thumb = el("div", { class: "thumb spec bespoke" },
      el("div", { class: "spec-in" },
        el("span", { class: "bespoke-tag" }, "◆ 定制"),
        el("div", { class: "spec-desc" }, card.description || ""),
        el("div", { class: "spec-shot" }, "手工编排画面")));
  } else if (card.visual && !card.visual.exists) {
    thumb = el("div", { class: "thumb missing" },
      el("div", { class: "spec-in" },
        el("span", { class: "warn-ic" }, "⚑"),
        el("div", { class: "spec-desc" }, "清单中有素材，但文件缺失"),
        el("div", { class: "spec-shot" }, card.visual.path || "")));
  } else if (card.type === "text_card") {
    thumb = el("div", { class: "thumb textcard" },
      el("div", { class: "tc-copy" }, (card.narration || card.description || "").slice(0, 48)));
  } else if (card.required_assets.length) {
    thumb = el("div", { class: "thumb missing" },
      el("div", { class: "spec-in" },
        el("span", { class: "warn-ic" }, "⚑"),
        el("div", { class: "spec-desc" }, "尚无素材"),
        el("div", { class: "spec-shot" }, (card.required_assets[0].description || "").slice(0, 60))));
  } else {
    thumb = el("div", { class: "thumb spec" },
      el("div", { class: "spec-in" },
        el("div", { class: "spec-desc" }, card.description || ""),
        el("div", { class: "spec-shot" }, [card.framing, card.movement].filter(Boolean).join(" · ").slice(0, 70))));
  }
  wrap.append(thumb);

  // shot language chips
  const sl = card.shot_language;
  if (sl) {
    wrap.append(el("div", { class: "shotchips", style: "display:flex;flex-wrap:wrap;gap:4px;padding:7px 2px 0" },
      [sl.shot_size, sl.camera_movement, sl.lens_mm ? `${sl.lens_mm}mm` : null, sl.lighting_key]
        .filter(Boolean)
        .map((t) => el("span", { style: "font-family:var(--mono);font-size:calc(8.5px * var(--fs-scale));letter-spacing:.04em;color:#62626c;border:1px solid #212129;border-radius:3px;padding:1px 5px" }, String(t).replaceAll("_", " ")))));
  }

  // takes drawer
  if (card.takes.length > 1) {
    const takes = el("div", { class: "takes" });
    card.takes.forEach((t, i) => {
      const isActive = card.visual && (
        t === card.visual
        || (t.path && t.path === card.visual.path)
        || (t.id && t.id === card.visual.id)
      );
      const tk = el("span", { class: `tk${isActive ? " active" : ""}`, title: `第 ${i + 1} 版` });
      if (t.exists && t.type === "image") tk.append(el("img", { src: thumbURL(s.project_id, t.path, 320), loading: "lazy", alt: "" }));
      takes.append(tk);
    });
    takes.append(el("span", { class: "tk-label" }, `${card.takes.length} 个版本`));
    wrap.append(takes);
  }

  // narration + audio — clickable to read in full (F: narration text cut off)
  if (card.narration) {
    const long = card.narration.length > 90;
    wrap.append(el("div", {
      class: `narr${long ? " clip" : ""}`,
      title: "点击查看完整旁白",
      onclick: () => openNarrModal(card),
    }, card.narration, long ? el("span", { class: "narr-more" }, "⤢") : null));
  } else if (card.shot_intent || card.description) {
    wrap.append(el("div", { class: "narr tc-note" }, (card.shot_intent || card.description || "").slice(0, 110)));
  }
  const narrAudio = card.audio.find((a) => a.exists && (a.type === "narration" || a.type === "audio"));
  if (narrAudio) {
    const wave = el("div", { class: "wave", style: "cursor:pointer", title: "播放旁白" });
    waveBars(wave, card.id + narrAudio.path);
    wave.append(el("span", { class: "wv-time" }, narrAudio.duration_seconds ? fmtDuration(narrAudio.duration_seconds) : "♪"));
    wave.onclick = () => {
      player.src = mediaURL(s.project_id, narrAudio.path);
      player.play();
    };
    wrap.append(wave);
  }
  return wrap;
}

function renderStoryboard(s) {
  const board = s.storyboard;
  if (!board) return null;
  const strip = el("div", { class: "filmstrip" });
  for (const card of board.scenes) strip.append(sceneCard(s, card));
  return el("div", {},
    el("div", { class: "section-title" }, "分镜板",
      el("span", { class: "meta" },
        `${board.scenes.length} 个场景${board.total_duration_seconds ? ` · ${fmtDuration(board.total_duration_seconds)}` : ""} · 卡片宽度按时长变化`)),
    el("div", { class: "strip-legend" },
      ...[
        ["textcard", "文字卡（纯排版）"],
        ["bespoke", "定制（代码合成）"],
        ["missing", "缺素材"],
        ["approved", "已生成素材"],
        ["generating", "生成中"],
      ].map(([kind, label]) => el("span", { class: "legend-item" },
        el("i", { class: `legend-swatch ${kind}` }), label))),
    el("div", { class: "strip-outer" }, strip));
}

// ---------------------------------------------------------------------------
// renders + degraded media
// ---------------------------------------------------------------------------

function fmtStamp(epochSeconds) {
  if (!epochSeconds) return "";
  const d = new Date(epochSeconds * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function fmtDateTime(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function renderRenders(s) {
  const renders = s.media.renders;
  if (!renders.length) return null;
  if (activeRender >= renders.length) activeRender = 0;
  const current = renders[activeRender];
  // Full re-renders (every SSE refresh) must not reset an in-progress
  // watch: carry playback position/state over to the recreated element.
  const prev = document.querySelector(".render-hero video");
  const src = mediaURL(s.project_id, current.path);
  // preload="metadata" gives the element its intrinsic aspect ratio (and a
  // poster frame) before playback — without it a portrait 9:16 render sits
  // in a letterboxed 100%-wide black box that reads as landscape.
  const video = el("video", { src, controls: "", preload: "metadata" });
  // Click the frame to start playback (controls handle pause/scrub) — the
  // big player was inert to a click on the picture itself.
  video.addEventListener("click", () => { if (video.paused) video.play().catch(() => {}); });
  if (prev && prev.getAttribute("src") === src && (prev.currentTime > 0 || !prev.paused)) {
    const t = prev.currentTime;
    const wasPlaying = !prev.paused && !prev.ended;
    video.addEventListener("loadedmetadata", () => { video.currentTime = t; }, { once: true });
    video.setAttribute("preload", "metadata");
    if (wasPlaying) video.autoplay = true;
  }
  return el("div", { class: "render-hero" }, video);
}

function renderFoundMedia(s) {
  // Degraded view: show discovered snapshots when there's no storyboard.
  if (s.storyboard || !s.media.snapshots.length) return null;
  const grid = el("div", { class: "found-grid" });
  for (const snap of s.media.snapshots.slice(0, 12)) {
    grid.append(el("div", { class: "thumb" },
      el("img", { src: thumbURL(s.project_id, snap.path, 640), loading: "lazy", alt: "" })));
  }
  return el("div", {},
    el("div", { class: "section-title" }, "监听到的文件",
      el("span", { class: "meta" }, "快照 / 验收帧")),
    grid);
}

function renderNoState(s) {
  if (s.has_pipeline_state) return null;
  if (s.started === false && s.pipeline.pipeline_type === "research") {
    return el("div", { class: "notice", style: "border-color:#2b2b33;background:var(--surface-2);color:var(--text-3)" },
      el("span", { style: "font-size:calc(15px * var(--fs-scale))" }, "◌"),
      el("span", {},
        el("b", { style: "color:var(--text-2)" }, "调研占坑已创建。 "),
        "让 agent 按 project_request.json 开始调研；拿到报告后，点击上方“启动项目”补充制作信息。"));
  }
  return el("div", { class: "notice", style: "border-color:#2b2b33;background:var(--surface-2);color:var(--text-3)" },
    el("span", { style: "font-size:calc(15px * var(--fs-scale))" }, "◌"),
    el("span", {},
      el("b", { style: "color:var(--text-2)" }, "没有管线状态。 "),
      "这个项目没有检查点，Backlot 正在显示磁盘上发现的文件。 ",
      "遵循检查点协议的生产会显示完整看板。"));
}

function renderAwaitingNotice(s) {
  const awaiting = s.stages.find((x) => x.status === "awaiting_human");
  if (!awaiting) return null;
  return el("div", { class: "notice" },
    el("span", { style: "font-size:calc(16px * var(--fs-scale))" }, "◈"),
    el("span", {},
      el("b", {}, `${stageLabel(awaiting.name)}阶段正在等待你的审阅。 `),
      "代理已停在此关口 — 请在 ", el("b", {}, "聊天中"), " 回复批准或提出修改。"));
}

// ---------------------------------------------------------------------------
// replay — scrub a completed run from its timestamps
// ---------------------------------------------------------------------------

// Python writers emit tz-aware UTC isoformat, but treat tz-naive strings as
// UTC too — mixing local-parsed and UTC-parsed timestamps would skew replay
// ordering by the user's UTC offset.
const ts = (iso) => {
  if (!iso) return null;
  let s = String(iso);
  if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s)) s += "Z";
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : null;
};

function replayBounds(s) {
  const moments = [];
  for (const st of s.stages) {
    for (const h of st.history_entries || []) {
      const t = ts(h.timestamp);
      if (t) moments.push(t);
    }
  }
  for (const ev of s.events || []) {
    const t = ts(ev.ts);
    if (t) moments.push(t);
  }
  if (moments.length < 2) return null;
  return { t0: Math.min(...moments), t1: Math.max(...moments) };
}

function stateAt(s, T) {
  const view = structuredClone(s);
  for (const st of view.stages) {
    const past = (st.history_entries || []).filter((h) => ts(h.timestamp) != null && ts(h.timestamp) <= T);
    if (!past.length) {
      st.status = "pending"; st.review = null; st.timestamp = null;
      st.gate_skipped = false; st.partial_progress = null;
    } else {
      const cur = past[past.length - 1];
      st.status = cur.status || "pending";
      st.timestamp = cur.timestamp;
    }
  }
  view.events = (view.events || []).filter((ev) => ts(ev.ts) != null && ts(ev.ts) <= T);

  // Storyboard: visuals appear as their scene finishes (events) or when the
  // assets stage has completed as of T (legacy runs without events).
  if (view.storyboard) {
    const assetsStage = view.stages.find((x) => x.name === "assets");
    const assetsDone = assetsStage && assetsStage.status === "completed";
    const finished = new Set();
    const startedNow = new Map();
    for (const ev of view.events) {
      if (!ev.scene_id) continue;
      if (ev.event === "finish") { finished.add(ev.scene_id); startedNow.delete(ev.scene_id); }
      else if (ev.event === "start") startedNow.set(ev.scene_id, ev);
      else if (ev.event === "error") startedNow.delete(ev.scene_id);
    }
    const scenePlanStage = view.stages.find((x) => x.name === "scene_plan");
    const scenePlanDone = scenePlanStage && ["completed", "awaiting_human"].includes(scenePlanStage.status);
    if (!scenePlanDone) {
      view.storyboard = null;
    } else {
      for (const card of view.storyboard.scenes) {
        const visible = assetsDone || finished.has(card.id);
        if (!visible) { card.visual = null; card.takes = []; card.audio = []; }
        card.generating = startedNow.has(card.id);
        card.generating_tool = (startedNow.get(card.id) || {}).tool;
      }
    }
  }
  // Final artifacts hide until their stage happened — for every project
  // shape, storyboard or not (a degraded run must not show the finished
  // movie before its stages ran).
  const scriptStage = view.stages.find((x) => x.name === "script");
  if (!(scriptStage && ["completed", "awaiting_human"].includes(scriptStage.status))) {
    delete view.artifacts.script;
  }
  const composeStage = view.stages.find((x) => x.name === "compose");
  if (!(composeStage && composeStage.status === "completed")) {
    view.media.renders = [];
  }
  return view;
}

function renderReplayBar(s) {
  const bounds = replayBounds(s);
  if (!bounds) return null;
  if (!replay) {
    // collapsed: just the entry button
    return el("div", { class: "replay-bar", style: "justify-content:flex-end" },
      el("span", { class: "rp-time" }, "回放整个制作过程"),
      el("span", { class: "rp-btn", onclick: startReplay }, "▶ 回放运行"));
  }
  const pos = (replay.t - replay.t0) / Math.max(1, replay.t1 - replay.t0);
  const timeLabel = el("span", { class: "rp-time" },
    new Date(replay.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  const setT = (value) => {
    replay.t = replay.t0 + (Number(value) / 1000) * (replay.t1 - replay.t0);
    timeLabel.textContent = new Date(replay.t)
      .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  };
  return el("div", { class: "replay-bar" },
    el("span", { class: "rp-btn", onclick: toggleReplayPlay }, replay.playing ? "❚❚" : "▶"),
    el("input", {
      type: "range", min: "0", max: "1000", value: String(Math.round(pos * 1000)),
      // A full render() would destroy this slider mid-drag: while dragging,
      // only pause + track the time label; re-render the board on release.
      onpointerdown: () => { replay.playing = false; },
      oninput: (e) => setT(e.target.value),
      onchange: (e) => { setT(e.target.value); render(); },
    }),
    timeLabel,
    el("span", { class: "rp-btn", onclick: stopReplay }, "✕ 返回实时"),
  );
}

let replayTimer = null;

function startReplay() {
  const bounds = replayBounds(state);
  if (!bounds) return;
  replay = { ...bounds, t: bounds.t0, playing: true };
  document.body.classList.add("replaying");
  scheduleTick();
  render();
}

function stopReplay() {
  clearReplay();
  render();
}

function clearReplay() {
  replay = null;
  clearTimeout(replayTimer);
  document.body.classList.remove("replaying");
}

function toggleReplayPlay() {
  if (!replay) return;
  replay.playing = !replay.playing;
  if (replay.playing) scheduleTick();
  render();
}

function scheduleTick() {
  // Single pending tick, ever — rapid pause/play must not stack chains.
  clearTimeout(replayTimer);
  replayTimer = setTimeout(tickReplay, 100);
}

function tickReplay() {
  if (!replay || !replay.playing) return;
  // A full run replays in ~20 seconds regardless of real duration
  // (10 renders/second — full re-render per tick, keep it modest).
  const step = (replay.t1 - replay.t0) / 200;
  replay.t = Math.min(replay.t1, replay.t + step);
  if (replay.t >= replay.t1) replay.playing = false;
  render();
  if (replay.playing) scheduleTick();
}

// ---------------------------------------------------------------------------
// page assembly
// ---------------------------------------------------------------------------

function render() {
  if (!state) return;
  const s = replay ? stateAt(state, replay.t) : state;
  if (!selectedStage || !s.stages.some((st) => st.name === selectedStage)) {
    selectedStage = currentStageName(s);
  }
  document.title = `Backlot 看板 — ${s.title}`;
  document.body.classList.toggle("first", firstPaint);
  firstPaint = false;
  app.innerHTML = "";
  app.append(renderSlate(s));
  const renderPicker = renderRenderPicker(s);
  if (renderPicker) app.append(renderPicker);
  const awaitingNotice = renderAwaitingNotice(s);
  if (awaitingNotice) app.append(awaitingNotice);
  app.append(renderRail(s));
  app.append(renderBoardTabs(s));
  const noState = renderNoState(s);
  if (noState) app.append(noState);

  const main = el("div", { class: "main-col" });
  const approvalReview = renderApprovalReview(s);
  if (approvalReview) main.append(approvalReview);

  if (main.childNodes.length) {
    app.append(el("div", { class: "board solo" }, main));
  }
}

// Defensive normalization (F-02): the server contract guarantees these
// fields, but a sparse/legacy payload must degrade, never crash the board.
function normalize(s) {
  s.pipeline = s.pipeline || { pipeline_type: "unknown", stages: [], known: false };
  s.stages = Array.isArray(s.stages) ? s.stages : [];
  for (const stage of s.stages) {
    stage.produces = Array.isArray(stage.produces) ? stage.produces : [];
  }
  s.artifacts = s.artifacts || {};
  s.media = s.media || {};
  s.media.renders = Array.isArray(s.media.renders) ? s.media.renders : [];
  s.media.snapshots = Array.isArray(s.media.snapshots) ? s.media.snapshots : [];
  s.media.music = Array.isArray(s.media.music) ? s.media.music : [];
  s.events = Array.isArray(s.events) ? s.events : [];
  if (s.storyboard && Array.isArray(s.storyboard.scenes)) {
    for (const c of s.storyboard.scenes) {
      c.takes = Array.isArray(c.takes) ? c.takes : [];
      c.audio = Array.isArray(c.audio) ? c.audio : [];
      c.required_assets = Array.isArray(c.required_assets) ? c.required_assets : [];
    }
  } else {
    s.storyboard = null;
  }
  return s;
}

async function refresh() {
  state = normalize(await getJSON(`/api/project/${encodeURIComponent(projectId)}/state`));
  render();
  if (!startPrompted && new URLSearchParams(location.search).get("start") === "1" && state.started === false) {
    startPrompted = true;
    openStartProject();
  }
}

loadProjectChoices();

refresh().catch((err) => {
  app.innerHTML = "";
  app.append(el("div", { class: "empty", style: "margin-top:80px" },
    el("div", { class: "big" }, "找不到项目"),
    el("div", {}, String(err))));
});
// ?static=1 disables the live feed (screenshots, static exports).
if (!new URLSearchParams(location.search).has("static")) {
  subscribe(`/api/project/${encodeURIComponent(projectId)}/events`, () => refresh().catch(console.error));
}
