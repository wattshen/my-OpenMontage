import { el, getJSON } from "/ui/lib.js";

document.documentElement.dataset.theme =
  localStorage.getItem("backlot.theme") === "light" ? "light" : "dark";

const root = document.getElementById("settings");
const modal = document.getElementById("settingsModal");
let catalog = [];
let scenarioDefs = [];
let config = null;
let defaultSelect = null;
let initialTab = "scenarios";

function field(label, control, hint, inline = false) {
  return el("label", { class: "nf-field" },
    el("span", { class: "nf-label" },
      label,
      inline && hint ? el("span", { class: "nf-hint nf-inline-hint" }, hint) : null),
    control,
    !inline && hint ? el("span", { class: "nf-hint" }, hint) : null,
  );
}

function providerEntry(value) {
  return catalog.find((item) => item.value === value);
}

function closeSettingsModal() {
  if (!modal) return;
  modal.classList.remove("open");
  modal.innerHTML = "";
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    const ok = document.execCommand("copy");
    area.remove();
    return ok;
  }
}

async function openEditProvider() {
  if (!modal) return;
  modal.innerHTML = "";
  modal.classList.add("open");

  const editable = catalog.filter((item) => item.custom);
  const card = el("div", { class: "nf-card" },
    el("h2", { class: "nf-title" }, "编辑供应商"),
    el("p", { class: "nf-sub" }, "内置供应商不支持编辑"));
  modal.append(
    el("span", { class: "modal-close", onclick: closeSettingsModal }, "ESC · 关闭"),
    el("div", { class: "modal-page set-modal" }, card),
  );
  if (!editable.length) {
    card.append(el("p", { class: "nf-sub" }, "当前没有可编辑的供应商"));
    return;
  }

  const picker = el("select", {});
  for (const item of editable) {
    picker.append(el("option", { value: item.value }, item.label));
  }
  const supplierName = el("input", { type: "text", required: "required" });
  const endpoint = el("input", { type: "text", required: "required" });
  const models = el("input", { type: "text" });
  const voiceField = el("input", { type: "text" });
  const apiKey = el("input", {
    type: "password",
    autocomplete: "off",
    placeholder: "留空表示不修改",
  });
  const error = el("p", { class: "nf-error" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "保存");
  const cancel = el("button", {
    class: "nf-cancel",
    type: "button",
    onclick: closeSettingsModal,
  }, "取消");

  function fill() {
    const entry = providerEntry(picker.value);
    if (!entry) return;
    supplierName.value = entry.label || "";
    endpoint.value = entry.endpoint && entry.endpoint !== "—" ? entry.endpoint : "";
    models.value = (entry.models || []).join(", ");
    voiceField.value = entry.voice_field || "";
  }
  picker.addEventListener("change", fill);
  fill();

  const form = el("form", { class: "nf-form" },
    field("供应商", picker),
    el("div", { class: "nf-row" },
      field("供应商名 *", supplierName),
      field("TTS 接口地址 *", endpoint)),
    el("div", { class: "nf-row" },
      field("模型（逗号分隔）", models),
      field("音色字段名", voiceField)),
    field("API Key", apiKey, "留空表示不修改"),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    error.textContent = "";
    try {
      const res = await fetch(
        `/api/settings/voice/providers/${encodeURIComponent(picker.value)}`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            supplier_name: supplierName.value.trim(),
            endpoint: endpoint.value.trim(),
            models: models.value.split(",").map((item) => item.trim()).filter(Boolean),
            voice_field: voiceField.value.trim(),
            api_key: apiKey.value.trim(),
          }),
        },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 保存失败`);
      }
      const data = await res.json();
      config = data.config;
      catalog = data.catalog;
      scenarioDefs = data.scenario_defs;
      initialTab = "advanced";
      closeSettingsModal();
      render();
      const status = root.querySelector(".set-status");
      if (status) {
        status.className = "set-status ok";
        status.textContent = `已更新 ${supplierName.value.trim()}${data.key_saved ? " · Key 已写入 .env" : ""}`;
      }
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  card.append(form);
}

async function openNewAdapter() {
  if (!modal) return;
  modal.innerHTML = "";
  modal.classList.add("open");

  const card = el("div", { class: "nf-card" },
    el("h2", { class: "nf-title" }, "新建供应商"),
    el("p", { class: "nf-sub" },
      "创建供应商就是生成一个适配器文件，但本次提交仅创建草稿，更多请联系 AI 处理"));
  modal.append(
    el("span", { class: "modal-close", onclick: closeSettingsModal }, "ESC · 关闭"),
    el("div", { class: "modal-page set-modal" }, card),
  );

  const provider = el("span", { class: "nf-echo" }, "—");
  const supplierName = el("input", {
    type: "text",
    required: "required",
    placeholder: "例如 My TTS",
  });
  const adapterFile = el("span", { class: "nf-echo" }, "—");
  const fallbackId = `tts_${Date.now().toString(36).slice(-6)}`;
  function autoProvider() {
    const base = supplierName.value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32)
      .replace(/_+$/g, "");
    let value = base || fallbackId;
    if (!/^[a-z]/.test(value)) value = `tts_${value}`;
    provider.textContent = value;
    const module = value.endsWith("_tts") ? value : `${value}_tts`;
    adapterFile.textContent = `tools/audio/${module}.py`;
  }
  supplierName.addEventListener("input", autoProvider);
  const endpoint = el("input", {
    type: "text",
    required: "required",
    placeholder: "https://api.example.com/v1/tts",
  });
  const apiKey = el("input", {
    type: "password",
    autocomplete: "off",
    placeholder: "粘贴 Key；可留空",
  });
  const models = el("input", {
    type: "text",
    placeholder: "逗号分隔；没有模型参数可留空",
  });
  const voiceField = el("input", {
    type: "text",
    value: "voice",
    placeholder: "voice / voice_id / reference_id",
  });
  const notes = el("textarea", {
    rows: "3",
    placeholder: "文档链接、特殊签名、注意事项（可选）",
  });

  const error = el("p", { class: "nf-error" });
  const submit = el("button", { class: "nf-submit", type: "submit" }, "保存草稿");
  const cancel = el("button", {
    class: "nf-cancel",
    type: "button",
    onclick: closeSettingsModal,
  }, "取消");

  const form = el("form", { class: "nf-form" },
    el("p", { class: "nf-echo-line" },
      "适配器标识: ", provider,
      el("span", { class: "nf-echo-sep" }),
      "适配器文件: ", adapterFile),
    el("div", { class: "nf-row" },
      field("供应商名 *", supplierName, "显示在供应商列表和场景选择中"),
      field("TTS 接口地址 *", endpoint,
        "厂商 API 的实际请求 URL，不是官网或文档页")),
    el("div", { class: "nf-row" },
      field("模型（逗号分隔）", models),
      field("音色字段名", voiceField)),
    field("API Key", apiKey, "只写入 .env，不进入草稿（可选）"),
    field("备注", notes),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!provider.textContent.trim() || provider.textContent === "—") {
      error.textContent = "请先填写供应商名，系统会自动生成标识";
      return;
    }
    submit.disabled = true;
    error.textContent = "";
    try {
      const res = await fetch("/api/settings/voice/adapter-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: provider.textContent.trim(),
          supplier_name: supplierName.value.trim(),
          endpoint: endpoint.value.trim(),
          key_env: `${provider.textContent.trim().toUpperCase()}_API_KEY`,
          api_key: apiKey.value.trim(),
          models: models.value.split(",").map((item) => item.trim()).filter(Boolean),
          voice_field: voiceField.value.trim(),
          notes: notes.value.trim(),
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 保存失败`);
      }
      const data = await res.json();
      card.innerHTML = "";
      card.append(
        el("h2", { class: "nf-title" }, "草稿已保存"),
        el("p", { class: "nf-sub" },
          "回到 Codex 输入下面这句话，我会读取草稿并生成适配器。"),
        el("pre", { class: "nf-cmd" }, data.instruction),
        el("p", { class: "nf-sub" }, `草稿：${data.path}`),
        data.key_saved
          ? el("p", { class: "nf-sub" }, `Key 已写入 .env：${data.key_env}`)
          : null,
        el("div", { class: "nf-actions" },
          el("button", {
            class: "nf-cancel",
            type: "button",
            onclick: closeSettingsModal,
          }, "关闭"),
          el("button", {
            class: "nf-submit",
            type: "button",
            onclick: async (event) => {
              const button = event.currentTarget;
              button.textContent = await copyText(data.instruction)
                ? "已复制" : "复制失败";
            },
          }, "复制指令")),
      );
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  card.append(form);
}

async function copyProviderKey(provider, cell, prefix) {
  try {
    const res = await fetch(
      `/api/settings/voice/key/${encodeURIComponent(provider)}`,
      { cache: "no-store" },
    );
    if (!res.ok) throw new Error("no key");
    const data = await res.json();
    await navigator.clipboard.writeText(data.value);
    cell.textContent = "已复制";
    cell.classList.add("is-copied");
    setTimeout(() => {
      cell.textContent = prefix;
      cell.classList.remove("is-copied");
    }, 1200);
  } catch {
    cell.textContent = "复制失败";
    setTimeout(() => {
      cell.textContent = prefix;
    }, 1200);
  }
}

async function copyEndpoint(text, cell, label) {
  try {
    await navigator.clipboard.writeText(text);
    label.textContent = "已复制";
    cell.classList.add("is-copied");
    setTimeout(() => {
      label.textContent = text;
      cell.classList.remove("is-copied");
    }, 1200);
  } catch {
    label.textContent = "复制失败";
    setTimeout(() => {
      label.textContent = text;
    }, 1200);
  }
}

function fillModelSelect(select, provider, selected) {
  const entry = providerEntry(provider);
  const models = entry?.models || [];
  select.innerHTML = "";
  if (!models.length) {
    select.dataset.noModels = "1";
    select.append(el("option", { value: "" }, "该提供商无模型参数"));
    select.disabled = true;
    return;
  }
  delete select.dataset.noModels;
  select.disabled = false;
  for (const model of models) {
    select.append(el("option", { value: model }, model));
  }
  select.value = models.includes(selected)
    ? selected
    : (entry.default_model && models.includes(entry.default_model) ? entry.default_model : models[0]);
}

function scenarioCard(definition, onSave) {
  const saved = config.scenarios?.[definition.value] || {};
  const initialProvider = providerEntry(saved.provider) ? saved.provider : definition.provider;
  let editing = false;

  const providerSelect = el("select", {
    "data-scenario-provider": definition.value,
    "aria-label": "供应商",
  });
  for (const item of catalog) {
    providerSelect.append(el("option", { value: item.value }, item.label));
  }
  providerSelect.value = initialProvider;

  const modelSelect = el("select", {
    "data-scenario-model": definition.value,
    "aria-label": "模型",
  });
  const voiceInput = el("input", {
    type: "text",
    "data-scenario-voice": definition.value,
    "aria-label": "音色",
    value: saved.voice || "",
    placeholder: "可选：平台音色 ID",
  });
  const audioInput = el("input", {
    type: "text",
    "data-scenario-audio": definition.value,
    "aria-label": "音色参考音频",
    value: saved.ref_audio_path || "",
    placeholder: "例如 projects/demo/assets/audio/reference.wav",
  });
  const refTextInput = el("textarea", {
    "data-scenario-ref-text": definition.value,
    rows: "2",
    placeholder: "参考音频里说的原话（可选）",
  });
  refTextInput.value = saved.ref_text || "";
  const voiceControl = el("div", { class: "set-voice-control" },
    voiceInput, audioInput);
  const voiceField = field("音色", voiceControl, "可选；AMD 填参考音频路径", true);
  const voiceHint = voiceField.querySelector(".nf-hint");
  const refTextWrap = el("div", { class: "set-voice-extra" },
    field("参考音频文本", refTextInput, "AMD 参考音频里说的原话（可选）", true));
  let row = null;
  let resetButton = null;
  let cancelButton = null;
  let snapshot = null;

  function syncVoiceFields() {
    const entry = providerEntry(providerSelect.value);
    const referenceAudio = entry?.clone_style === "reference_audio";
    voiceInput.hidden = referenceAudio;
    audioInput.hidden = !referenceAudio;
    refTextWrap.hidden = !referenceAudio;
    voiceHint.textContent = referenceAudio
      ? "AMD 使用本地参考音频 WAV，不填音色 ID"
      : "可选：平台音色 ID 或预设音色名";
    voiceInput.placeholder = entry?.value === "fish_audio"
      ? "Fish reference_id" : "可选：平台音色 ID";
  }

  function useProvider(value) {
    const entry = providerEntry(value);
    if (!entry) return;
    providerSelect.value = entry.value;
    fillModelSelect(modelSelect, entry.value, "");
    syncVoiceFields();
    applyLock();
  }

  function applyLock() {
    providerSelect.disabled = !editing;
    modelSelect.disabled = !editing || modelSelect.dataset.noModels === "1";
    voiceInput.disabled = !editing;
    audioInput.disabled = !editing;
    refTextInput.disabled = !editing;
    voiceInput.placeholder = editing
      ? (providerEntry(providerSelect.value)?.value === "fish_audio"
        ? "Fish reference_id" : "可选：平台音色 ID")
      : "未设置";
    audioInput.placeholder = editing
      ? "例如 projects/demo/assets/audio/reference.wav" : "未设置";
    refTextInput.placeholder = editing ? "参考音频里说的原话（可选）" : "未设置";
    if (resetButton) resetButton.hidden = !editing;
    if (cancelButton) cancelButton.hidden = !editing;
    if (row) row.classList.toggle("is-editing", editing);
  }

  providerSelect.addEventListener("change", () => useProvider(providerSelect.value));

  useProvider(initialProvider);
  fillModelSelect(modelSelect, providerSelect.value, saved.model ?? definition.model);
  syncVoiceFields();
  applyLock();

  const editButton = el("button", { class: "set-edit", type: "button" }, "编辑");
  editButton.addEventListener("click", async () => {
    if (!editing) {
      snapshot = {
        provider: providerSelect.value,
        model: modelSelect.dataset.noModels ? "" : modelSelect.value,
        voice: voiceInput.value,
        ref_audio_path: audioInput.value,
        ref_text: refTextInput.value,
      };
      editing = true;
      applyLock();
      editButton.textContent = "保存";
      return;
    }
    editButton.disabled = true;
    const savedOk = await onSave();
    editButton.disabled = false;
    if (!savedOk) return;
    editing = false;
    editButton.textContent = "编辑";
    applyLock();
  });

  resetButton = el("button", {
    class: "set-reset",
    type: "button",
    hidden: true,
    onclick: () => {
      useProvider(definition.provider);
      fillModelSelect(modelSelect, definition.provider, definition.model);
      voiceInput.value = "";
      audioInput.value = "";
      refTextInput.value = "";
      syncVoiceFields();
    },
  }, "恢复默认");

  cancelButton = el("button", {
    class: "set-reset",
    type: "button",
    hidden: true,
    onclick: () => {
      if (!snapshot) return;
      providerSelect.value = snapshot.provider;
      fillModelSelect(modelSelect, snapshot.provider, snapshot.model);
      voiceInput.value = snapshot.voice;
      audioInput.value = snapshot.ref_audio_path;
      refTextInput.value = snapshot.ref_text;
      editing = false;
      editButton.textContent = "编辑";
      syncVoiceFields();
      applyLock();
    },
  }, "取消");

  row = el("div", { class: "set-scenario" },
    el("div", { class: "set-scenario-head" },
      el("div", { class: "set-scenario-title" },
        el("span", { class: "set-scenario-no" },
          String(definition.order).padStart(2, "0")),
        el("b", {}, definition.label)),
      el("div", { class: "set-row-actions" }, resetButton, cancelButton, editButton)),
    el("p", { class: "set-desc" },
      definition.why,
      el("span", {}, ` 适合：${definition.fit}。代价：${definition.tradeoff}。`)),
    el("div", { class: "set-scenario-fields" },
      field("供应商", providerSelect),
      field("模型", modelSelect, definition.value === "zh-production"
        ? "中文主力建议保持 Fish s2.1-pro" : null, true),
      voiceField,
    ),
    refTextWrap,
  );
  return row;
}

function render() {
  root.innerHTML = "";

  defaultSelect = el("select", { id: "set-default", "aria-label": "缺省场景" },
    el("option", { value: "scored" }, "自动打分（按任务评分）"),
    el("option", { value: "auto" }, "跟随 .env（旧默认）"));
  for (const item of catalog) {
    defaultSelect.append(el("option", { value: item.value }, item.label));
  }
  defaultSelect.value = config.default_provider || "auto";

  let fallbackEditing = false;
  let fallbackSnapshot = defaultSelect.value;
  const fallbackCancel = el("button", {
    class: "set-reset",
    type: "button",
    hidden: true,
    onclick: () => {
      defaultSelect.value = fallbackSnapshot;
      fallbackEditing = false;
      applyFallbackLock();
    },
  }, "取消");
  const fallbackEdit = el("button", { class: "set-edit", type: "button" }, "编辑");
  const fallbackRow = el("div", { class: "set-scenario set-scenario-default" },
    el("div", { class: "set-scenario-head" },
      el("div", { class: "set-scenario-title" },
        el("span", { class: "set-scenario-no" }, "00"),
        el("b", {}, "缺省场景")),
      el("div", { class: "set-row-actions" }, fallbackCancel, fallbackEdit)),
    el("div", { class: "set-scenario-fields set-scenario-fields-single" },
      el("div", { class: "nf-field" }, defaultSelect)));

  function applyFallbackLock() {
    defaultSelect.disabled = !fallbackEditing;
    fallbackCancel.hidden = !fallbackEditing;
    fallbackEdit.textContent = fallbackEditing ? "保存" : "编辑";
    fallbackRow.classList.toggle("is-editing", fallbackEditing);
  }

  fallbackEdit.addEventListener("click", async () => {
    if (!fallbackEditing) {
      fallbackSnapshot = defaultSelect.value;
      fallbackEditing = true;
      applyFallbackLock();
      return;
    }
    fallbackEdit.disabled = true;
    const savedOk = await saveDefaultProvider();
    fallbackEdit.disabled = false;
    if (!savedOk) return;
    fallbackEditing = false;
    applyFallbackLock();
  });

  applyFallbackLock();

  const scenarioGrid = el("div", { class: "set-scenario-grid" });
  scenarioGrid.append(fallbackRow);
  for (const definition of scenarioDefs) {
    scenarioGrid.append(scenarioCard(definition, saveAll));
  }
  const scenarioPanel = el("section", {
    class: "set-card set-panel",
    id: "panel-scenarios",
    role: "tabpanel",
    "aria-labelledby": "tab-scenarios",
  },
    el("p", { class: "nf-sub" },
      "8 个场景统一编号。每个场景独立绑定供应商、模型和可选音色。"),
    scenarioGrid);

  const selectedModels = new Map();
  for (const scenario of Object.values(config.scenarios || {})) {
    if (!scenario?.provider || !scenario.model) continue;
    if (!selectedModels.has(scenario.provider)) selectedModels.set(scenario.provider, new Set());
    selectedModels.get(scenario.provider).add(scenario.model);
  }

  const columnDefs = [
    { key: "index", label: "编号", className: "set-col-index" },
    { key: "supplier", label: "供应商", className: "set-col-supplier" },
    { key: "adapter", label: "适配器标识", className: "set-col-adapter" },
    { key: "file", label: "适配器文件", className: "set-col-file" },
    { key: "model", label: "模型名", className: "set-col-model" },
    { key: "key", label: "当前 Key", className: "set-col-key" },
    { key: "endpoint", label: "接入地址", className: "set-col-endpoint" },
    { key: "fit", label: "适用场景", className: "set-col-fit" },
    { key: "avoid", label: "不适用", className: "set-col-avoid" },
  ];

  const guideBody = el("tbody");
  const rowEntries = [];
  let rowNumber = 0;
  for (const item of catalog) {
    rowNumber += 1;
    const guide = item.guide || {};
    const key = item.key || {};
    const keyLabel = !key.env
      ? "无需 Key"
      : key.configured
        ? key.prefix
        : "未配置";
    const keyCell = el("td", {
      class: key.configured
        ? "set-key is-copyable"
        : key.env ? "set-key is-missing" : "set-key",
      title: key.configured ? `点击复制 ${key.env}` : "",
      role: key.configured ? "button" : null,
      tabindex: key.configured ? "0" : null,
    }, keyLabel);
    if (key.configured) {
      const copy = () => void copyProviderKey(item.value, keyCell, key.prefix);
      keyCell.addEventListener("click", copy);
      keyCell.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          copy();
        }
      });
    }
    const endpoint = item.endpoint || "—";
    const endpointText = el("div", { class: "set-mono" }, endpoint);
    const endpointCopyable = /^(https?|wss?):\/\//i.test(endpoint);
    const endpointCell = el("td", {
      class: endpointCopyable ? "set-endpoint is-copyable" : "set-endpoint",
      title: endpointCopyable ? `${endpoint}\n点击复制接入地址` : "",
      role: endpointCopyable ? "button" : null,
      tabindex: endpointCopyable ? "0" : null,
    }, endpointText);
    if (endpointCopyable) {
      const copy = () => void copyEndpoint(endpoint, endpointCell, endpointText);
      endpointCell.addEventListener("click", copy);
      endpointCell.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          copy();
        }
      });
    }
    const models = item.models || [];
    const defaultModel = item.default_model || models[0] || "";
    const orderedModels = defaultModel
      ? [defaultModel, ...models.filter((model) => model !== defaultModel)]
      : [];
    const modelCell = el("td", { class: "set-models" },
      orderedModels.length
        ? orderedModels.map((model) => el("div", {
            class: selectedModels.get(item.value)?.has(model)
              ? "set-model-name is-current"
              : "set-model-name is-alt",
          }, model))
        : el("div", { class: "set-model-name" }, "—"));
    const isFree = String(guide.cost || "").includes("免费");
    const record = {
      index: rowNumber,
      supplier: item.label,
      adapter: item.value,
      file: `${item.tool}.py`,
      model: defaultModel,
      key: keyLabel,
      endpoint,
      fit: guide.use_case || (item.custom ? "" : item.hint) || "—",
      avoid: guide.avoid || "—",
    };
    const row = el("tr", {},
      el("td", { class: "set-index" }, String(rowNumber).padStart(2, "0")),
      el("td", {
        class: isFree ? "set-supplier is-free" : "set-supplier",
        title: `内部标识：${item.value}`,
      },
        el("b", { class: "set-supplier-name" }, item.label)),
      el("td", { class: "set-adapter" }, item.value),
      el("td", { class: "set-file" }, `${item.tool}.py`),
      modelCell,
      keyCell,
      endpointCell,
      el("td", { class: "set-fit" }, record.fit),
      el("td", { class: "set-avoid" }, record.avoid),
    );
    rowEntries.push({ row, record });
  }

  let sortKey = null;
  let sortDir = 1;
  const headerCells = new Map();

  function sortValue(entry, key) {
    return entry.record[key] ?? "";
  }

  function updateHeaders() {
    for (const [key, th] of headerCells) {
      const active = key === sortKey;
      th.setAttribute("aria-sort", active
        ? (sortDir === 1 ? "ascending" : "descending")
        : "none");
      th.classList.toggle("is-sorted", active);
      th.querySelector(".set-sort-mark").textContent = active
        ? (sortDir === 1 ? "↑" : "↓")
        : "";
    }
  }

  function renderRows() {
    const sorted = rowEntries.slice();
    if (sortKey) {
      sorted.sort((a, b) => {
        const left = sortValue(a, sortKey);
        const right = sortValue(b, sortKey);
        let cmp;
        if (typeof left === "number" && typeof right === "number") {
          cmp = left - right;
        } else {
          cmp = String(left).localeCompare(String(right), "zh-CN", {
            numeric: true,
            sensitivity: "base",
          });
        }
        if (cmp === 0) cmp = a.record.index - b.record.index;
        return cmp * sortDir;
      });
    }
    guideBody.innerHTML = "";
    for (const entry of sorted) guideBody.append(entry.row);
    updateHeaders();
  }

  function toggleSort(key) {
    if (sortKey === key) {
      sortDir = -sortDir;
    } else {
      sortKey = key;
      sortDir = 1;
    }
    renderRows();
  }

  const guideTable = el("div", { class: "set-table-wrap" },
    el("table", { class: "set-table" },
      el("colgroup", {}, columnDefs.map((column) => el("col", { class: column.className }))),
      el("thead", {}, el("tr", {}, columnDefs.map((column) => {
        const mark = el("span", { class: "set-sort-mark" }, "");
        const th = el("th", {
          class: "is-sortable",
          tabindex: "0",
          "aria-sort": "none",
          "data-sort": column.key,
          title: "点击排序",
        }, column.label, mark);
        const activate = () => toggleSort(column.key);
        th.addEventListener("click", activate);
        th.addEventListener("keydown", (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
          }
        });
        headerCells.set(column.key, th);
        return th;
      }))),
      guideBody,
    ));
  renderRows();

  const editExisting = el("button", {
    class: "set-add",
    type: "button",
    onclick: () => void openEditProvider(),
  }, "编辑供应商");
  const addNew = el("button", {
    class: "set-add",
    type: "button",
    onclick: () => void openNewAdapter(),
  }, "新建供应商");
  const advancedPanel = el("section", {
    class: "set-card set-panel",
    id: "panel-advanced",
    role: "tabpanel",
    "aria-labelledby": "tab-advanced",
    hidden: true,
  },
    el("div", { class: "set-panel-head" },
      el("p", { class: "nf-sub" },
        "当前已启用的供应商及其适配器：标识、文件、Key 与接入地址。绿字为免费供应商，蓝字为当前场景选中的模型；点击表头可排序。"),
      el("div", { class: "set-panel-actions" }, editExisting, addNew)),
    guideTable,
  );

  const scenarioTab = el("button", {
    class: "set-tab is-active",
    type: "button",
    role: "tab",
    id: "tab-scenarios",
    "aria-selected": "true",
    "aria-controls": "panel-scenarios",
  }, "场景模型匹配");
  const advancedTab = el("button", {
    class: "set-tab",
    type: "button",
    role: "tab",
    id: "tab-advanced",
    "aria-selected": "false",
    "aria-controls": "panel-advanced",
  }, "模型及供应商");

  function showPanel(key) {
    const scenarios = key === "scenarios";
    scenarioTab.classList.toggle("is-active", scenarios);
    advancedTab.classList.toggle("is-active", !scenarios);
    scenarioTab.setAttribute("aria-selected", String(scenarios));
    advancedTab.setAttribute("aria-selected", String(!scenarios));
    scenarioPanel.hidden = !scenarios;
    advancedPanel.hidden = scenarios;
  }
  scenarioTab.addEventListener("click", () => showPanel("scenarios"));
  advancedTab.addEventListener("click", () => showPanel("advanced"));
  showPanel(initialTab === "advanced" ? "advanced" : "scenarios");

  const status = el("span", { class: "set-status" }, "");

  async function postVoiceConfig(payload) {
    status.className = "set-status";
    status.textContent = "保存中…";

    let savedOk = false;
    try {
      const res = await fetch("/api/settings/voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `${res.status} 保存失败`);
      }
      const data = await res.json();
      config = data.config;
      catalog = data.catalog;
      scenarioDefs = data.scenario_defs;
      status.className = "set-status ok";
      status.textContent = "已保存 · 下个任务生效";
      savedOk = true;
    } catch (err) {
      status.className = "set-status err";
      status.textContent = err.message;
    }
    return savedOk;
  }

  function storedPayload() {
    return JSON.parse(JSON.stringify({
      default_provider: config.default_provider,
      scenarios: config.scenarios,
      defaults: config.defaults,
    }));
  }

  async function saveDefaultProvider() {
    const payload = storedPayload();
    payload.default_provider = defaultSelect.value;
    return postVoiceConfig(payload);
  }

  async function saveAll() {
    const scenarios = {};
    for (const definition of scenarioDefs) {
      const provider = root.querySelector(`[data-scenario-provider="${definition.value}"]`).value;
      const modelSelect = root.querySelector(`[data-scenario-model="${definition.value}"]`);
      scenarios[definition.value] = {
        provider,
        model: modelSelect.dataset.noModels ? "" : modelSelect.value,
      };
      const previous = config.scenarios?.[definition.value];
      if (previous?.provider === provider && previous.endpoint) {
        scenarios[definition.value].endpoint = previous.endpoint;
      }
      const entry = providerEntry(provider);
      const voice = root.querySelector(
        `[data-scenario-voice="${definition.value}"]`,
      ).value.trim();
      const audio = root.querySelector(
        `[data-scenario-audio="${definition.value}"]`,
      ).value.trim();
      if (entry?.clone_style === "reference_audio") {
        if (audio) scenarios[definition.value].ref_audio_path = audio;
        const refText = root.querySelector(
          `[data-scenario-ref-text="${definition.value}"]`,
        ).value.trim();
        if (refText) scenarios[definition.value].ref_text = refText;
      } else if (voice) {
        scenarios[definition.value].voice = voice;
      }
    }
    const payload = {
      default_provider: defaultSelect.value,
      scenarios,
      defaults: config.defaults,
    };
    return postVoiceConfig(payload);
  }

  root.append(
    el("div", { class: "set-tabs", role: "tablist" }, scenarioTab, advancedTab),
    scenarioPanel,
    advancedPanel,
    el("div", { class: "set-actions" }, status),
  );
}

async function load() {
  try {
    const data = await getJSON("/api/settings/voice");
    catalog = data.catalog;
    scenarioDefs = data.scenario_defs;
    config = data.config;
    render();
  } catch (err) {
    root.innerHTML = "";
    root.append(el("p", { class: "nf-error" }, `无法加载设置：${err.message}`));
  }
}

if (modal) {
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeSettingsModal();
  });
  modal.addEventListener("click", (event) => {
    if (event.target === modal) closeSettingsModal();
  });
}

load();
