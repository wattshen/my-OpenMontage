import { el, getJSON, pipelineLabel, playbookLabel } from "/ui/lib.js";

export function field(label, control, hint) {
  return el("label", { class: "nf-field" },
    el("span", { class: "nf-label" }, label),
    control,
    hint ? (hint.nodeType ? hint : el("span", { class: "nf-hint" }, hint)) : null,
  );
}

export function closeNewProject() {
  const bg = document.getElementById("newProjectModal");
  if (!bg) return;
  bg.classList.remove("open");
  bg.innerHTML = "";
}

const SOURCE_PLATFORMS = { bili: "B站", douyin: "抖音", other: "其他", none: "无来源" };

function backgroundBlock(background, source) {
  const meta = [
    source?.run_id || "",
    SOURCE_PLATFORMS[source?.platform] || "",
    background?.chars ? `文字稿 ${background.chars} 字` : "",
  ].filter(Boolean).join(" · ");
  return el("div", { class: "nf-background" },
    el("div", { class: "nf-background-head" },
      "任务提示词",
      meta ? el("span", { class: "nf-background-meta" }, meta) : null),
    el("div", { class: "nf-background-text" },
      background?.excerpt || "未取到文字稿，可在参考库的“文字稿”中查看原文。"),
  );
}

export function starterPrompt(projectId, pipeline) {
  return [
    `继续项目 ${projectId}。读取 projects/${projectId}/project_request.json 和 AGENT_GUIDE.md，`,
    `按 ${pipeline} pipeline 的阶段顺序执行。先完成 research（若该 pipeline 有）与 proposal，`,
    "在提案审批点暂停，汇报方案、成本和风险，等我批准后再继续。每个阶段按规范写入 checkpoint。",
  ].join("\n");
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = el("textarea", { style: "position:fixed;opacity:0" });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

function showCreated(data, { pipeline, onCreated } = {}) {
  const bg = document.getElementById("newProjectModal");
  bg.innerHTML = "";
  bg.classList.add("open");
  bg.scrollTop = 0;
  const prompt = starterPrompt(data.project_id, pipeline);
  const copy = el("button", { class: "nf-submit", type: "button" }, "复制指令");
  copy.addEventListener("click", async () => {
    const ok = await copyText(prompt);
    copy.textContent = ok ? "已复制" : "复制失败，请手动选择";
    setTimeout(() => { copy.textContent = "复制指令"; }, 1800);
  });
  bg.append(
    el("span", { class: "modal-close", onclick: closeNewProject }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, "项目已创建"),
        el("p", { class: "nf-sub" }, `projects/${data.project_id}/project_request.json`),
        el("p", { class: "nf-sub" }, "复制下面的启动指令，到 Codex 中粘贴执行；看板会随阶段检查点更新。"),
        el("pre", { class: "nf-cmd" }, prompt),
        el("div", { class: "nf-actions" },
          el("button", { class: "nf-cancel", type: "button", onclick: closeNewProject }, "留在这里"),
          el("a", { class: "nf-cancel", href: data.board_url, style: "text-decoration:none;display:inline-block" }, "打开看板"),
          copy,
        ),
      ),
    ),
  );
  if (onCreated) onCreated(data);
}

export async function openNewProject({ onCreated, initial } = {}) {
  const bg = document.getElementById("newProjectModal");
  if (!bg) return;
  bg.innerHTML = "";
  bg.classList.add("open");
  bg.scrollTop = 0;

  const error = el("p", { class: "nf-error" });
  const title = el("input", { name: "title", type: "text", required: "required", placeholder: "例如：本地部署到底值不值" });
  const topic = el("textarea", { name: "topic", rows: "2", required: "required", placeholder: "一句话说清想弄明白或想讲什么" });
  const pipelines = el("select", { name: "pipeline_type" });
  const playbooks = el("select", { name: "style_playbook" }, el("option", { value: "" }, "未指定"));
  const tts = el("select", { name: "tts_provider" }, el("option", { value: "auto" }, "自动打分（推荐）"));
  const scenario = el("select", { name: "tts_scenario" }, el("option", { value: "auto" }, "未指定（按原有打分）"));
  const scenarioHint = el("span", { class: "nf-hint" });
  const requirements = el("textarea", { name: "requirements", rows: "2", placeholder: "角度约束 / 禁区 / 交付标准，可留空" });
  const platform = el("select", { name: "target_platform" },
    el("option", { value: "" }, "未指定"),
    el("option", { value: "douyin" }, "抖音"),
    el("option", { value: "bilibili" }, "B站"),
    el("option", { value: "youtube" }, "YouTube"));
  const duration = el("input", { name: "target_duration_seconds", type: "number", min: "1", step: "1", placeholder: "60" });
  const budget = el("input", { name: "budget_usd", type: "number", min: "0", step: "0.5", value: "2" });
  const audience = el("input", { name: "target_audience", type: "text", placeholder: "例如：关注 AI 工具的中文开发者" });
  const paid = el("input", { name: "allow_paid_apis", type: "checkbox" });
  paid.checked = true;
  if (initial?.title) title.value = initial.title;
  if (initial?.topic) topic.value = initial.topic;
  const sourceIdeas = Array.isArray(initial?.sourceIdeas) ? initial.sourceIdeas.slice() : [];
  const isFromIdea = sourceIdeas.length > 0;
  if (isFromIdea) topic.rows = 4;
  const referenceVideos = el("div", { class: "nf-links" });
  const addReference = el("button", { class: "nf-link-add", type: "button", onclick: () => addReferenceRow() }, "＋ 添加参考链接");

  function addReferenceRow(value = "") {
    const row = el("div", { class: "nf-link-row" });
    const input = el("input", { type: "text", placeholder: "https://…", value });
    const remove = el("button", { class: "nf-link-remove", type: "button", "aria-label": "删除这条参考链接" }, "×");
    remove.addEventListener("click", () => {
      if (referenceVideos.querySelectorAll(".nf-link-row").length === 1) input.value = "";
      else row.remove();
    });
    row.append(input, remove);
    referenceVideos.append(row);
    if (!value) input.focus();
  }
  const initialVideos = Array.isArray(initial?.referenceVideos) ? initial.referenceVideos.filter(Boolean) : [];
  if (initialVideos.length) initialVideos.forEach((url) => addReferenceRow(url));
  else addReferenceRow();

  const submit = el("button", { class: "nf-submit", type: "submit" }, isFromIdea ? "立项并复制启动指令" : "创建并复制启动指令");
  submit.disabled = true;
  const cancel = el("button", { class: "nf-cancel", type: "button", onclick: closeNewProject }, "取消");

  const linksBox = el("div", { class: "nf-links-box" }, referenceVideos, addReference);
  const essentials = [
    field("项目名 *", title, "项目目录和看板地址自动生成"),
    field("调研要求 *", topic),
    field("目标受众", audience),
    field("参考视频", linksBox, "调研时会分析这些视频；可添加多条"),
  ];
  const production = [
    el("div", { class: "nf-row" },
      field("Pipeline *", pipelines),
      field("风格", playbooks)),
    el("div", { class: "nf-row" },
      field("旁白场景", scenario, scenarioHint),
      field("提供商（仅未选场景时）", tts, "选了场景就用场景映射的提供商和模型")),
    field("角度与禁区", requirements),
    el("div", { class: "nf-row nf-row-3" },
      field("平台", platform),
      field("时长（秒）", duration),
      field("预算（USD）", budget)),
    el("label", { class: "nf-check" }, paid, el("span", {}, "允许付费 API")),
  ];
  const promptBody = isFromIdea
    ? backgroundBlock(initial?.background, sourceIdeas[0])
    : el("div", { class: "nf-hint" }, "本次未关联采集任务。");
  const sectionDefs = [
    { id: "prompt", label: "任务提示词", body: [promptBody] },
    { id: "basics", label: "基础", body: essentials },
    { id: "production", label: "制作", body: production },
  ];
  const axis = el("nav", { class: "nf-axis" });
  const content = el("div", { class: "nf-sections" });
  const axisItems = [];
  const sectionEls = [];
  function setActive(index) {
    axisItems.forEach((item, i) => item.classList.toggle("active", i === index));
  }
  sectionDefs.forEach((def, index) => {
    const section = el("section", { class: "nf-section" },
      el("button", {
        class: "nf-section-head",
        type: "button",
        onclick: () => section.classList.toggle("collapsed"),
      },
        el("span", { class: "nf-section-no" }, String(index + 1).padStart(2, "0")),
        el("span", { class: "nf-section-title" }, def.label),
        el("span", { class: "nf-section-caret" }, "▾")),
      el("div", { class: "nf-section-body" }, ...def.body));
    const item = el("button", {
      class: "nf-axis-item" + (index === 0 ? " active" : ""),
      type: "button",
      onclick: () => {
        section.classList.remove("collapsed");
        const delta = section.getBoundingClientRect().top - bg.getBoundingClientRect().top - 12;
        bg.scrollTo({ top: bg.scrollTop + delta, behavior: "smooth" });
        setActive(index);
      },
    }, def.label);
    axisItems.push(item);
    sectionEls.push(section);
    axis.append(item);
    content.append(section);
  });
  bg.onscroll = () => {
    const bgTop = bg.getBoundingClientRect().top;
    let active = 0;
    sectionEls.forEach((section, index) => {
      if (section.getBoundingClientRect().top - bgTop <= 120) active = index;
    });
    if (bg.scrollTop + bg.clientHeight >= bg.scrollHeight - 4) active = sectionEls.length - 1;
    setActive(active);
  };
  const form = el("form", { class: "nf-form" },
    el("div", { class: "nf-layout" }, axis, content),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    const payload = {
      title: title.value,
      project_id: null,
      topic: topic.value,
      mode: "start",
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
      reference_videos: [...referenceVideos.querySelectorAll("input")].map((input) => input.value.trim()).filter(Boolean),
      source_ideas: sourceIdeas,
      background: initial?.background
        ? {
            ...initial.background,
            run_id: sourceIdeas[0]?.run_id || null,
            platform: sourceIdeas[0]?.platform || null,
            index: sourceIdeas[0]?.index ?? null,
          }
        : null,
    };
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 创建失败`);
      }
      showCreated(await res.json(), { pipeline: payload.pipeline_type, onCreated });
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  bg.append(
    el("span", { class: "modal-close", onclick: closeNewProject }, "ESC · 关闭"),
    el("div", { class: "modal-page research-modal" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, isFromIdea ? "立项" : "新项目"),
        el("p", { class: "nf-sub" }, isFromIdea
          ? "从参考库立项：确认调研与制作信息，创建后复制启动指令去 Codex 继续。"
          : "填写项目与制作信息，创建后复制启动指令去 Codex 继续。"),
        form,
      ),
    ),
  );

  try {
    const options = await getJSON("/api/options");
    const productionPipelines = (options.pipelines || []).filter((item) => item !== "research");
    for (const item of productionPipelines) {
      pipelines.append(el("option", { value: item }, pipelineLabel(item)));
    }
    for (const item of options.playbooks || []) {
      playbooks.append(el("option", { value: item }, playbookLabel(item)));
    }
    for (const item of options.tts_providers || []) {
      if (item.value === "auto") continue;
      tts.append(el("option", { value: item.value, title: item.hint || "" }, item.label));
    }
    for (const item of options.tts_scenarios || []) {
      if (item.value === "auto") continue;
      scenario.append(el("option", { value: item.value, title: item.hint || "" }, item.label));
    }
    const syncScenarioHint = () => {
      const selected = (options.tts_scenarios || []).find((item) => item.value === scenario.value);
      scenarioHint.textContent = selected?.hint || "";
    };
    scenario.addEventListener("change", syncScenarioHint);
    syncScenarioHint();
    pipelines.value = productionPipelines.includes("animated-explainer")
      ? "animated-explainer"
      : (productionPipelines[0] || "");
    submit.disabled = false;
  } catch {
    error.textContent = "无法加载 pipeline / 风格列表，请刷新重试";
  }

  title.focus();
}

export function bindNewProjectModal() {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeNewProject();
  });
  const bg = document.getElementById("newProjectModal");
  if (bg) {
    bg.addEventListener("click", (event) => {
      if (event.target.id === "newProjectModal") closeNewProject();
    });
  }
}
