import { el } from "/ui/lib.js";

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

function showCreated(data, onCreated) {
  const bg = document.getElementById("newProjectModal");
  bg.innerHTML = "";
  bg.classList.add("open");
  bg.append(
    el("span", { class: "modal-close", onclick: closeNewProject }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, "调研项目已创建"),
        el("p", { class: "nf-sub" }, `projects/${data.project_id}/project_request.json`),
        el("p", { class: "nf-sub" }, "打开看板开始调研；调研完成后点击“启动项目”补充制作信息。"),
        el("div", { class: "nf-actions" },
          el("button", { class: "nf-cancel", type: "button", onclick: closeNewProject }, "留在这里"),
          el("a", { class: "nf-submit", href: data.board_url }, "打开看板"),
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

  const error = el("p", { class: "nf-error" });
  const title = el("input", { name: "title", type: "text", required: "required", placeholder: "例如：本地部署到底值不值" });
  const pid = el("input", { name: "project_id", type: "text", placeholder: "留空则自动生成" });
  const topic = el("textarea", { name: "topic", rows: "4", required: "required", placeholder: "一句话说清想弄明白或想讲什么" });
  const researchObjects = el("textarea", { name: "research_objects", rows: "4", placeholder: "调研对象：人名、公司、产品、链接或待回答的问题，每行一个" });
  if (initial?.title) title.value = initial.title;
  if (initial?.topic) topic.value = initial.topic;
  const referenceVideos = el("div", { class: "nf-links" });
  const addReference = el("button", { class: "nf-link-add", type: "button", onclick: () => addReferenceRow() }, "＋ 添加参考链接");

  function addReferenceRow() {
    const row = el("div", { class: "nf-link-row" });
    const input = el("input", { type: "text", placeholder: "https://…" });
    const remove = el("button", { class: "nf-link-remove", type: "button", "aria-label": "删除这条参考链接" }, "×");
    remove.addEventListener("click", () => {
      if (referenceVideos.querySelectorAll(".nf-link-row").length === 1) input.value = "";
      else row.remove();
    });
    row.append(input, remove);
    referenceVideos.append(row);
    input.focus();
  }
  addReferenceRow();

  const submit = el("button", { class: "nf-submit", type: "submit" }, "新调研");
  const cancel = el("button", { class: "nf-cancel", type: "button", onclick: closeNewProject }, "取消");

  const form = el("form", { class: "nf-form" },
    el("div", { class: "nf-row" }, field("项目名 *", title), field("项目 ID", pid, "小写字母、数字、- . _")),
    field("主题 / 核心需求 *", topic),
    field("调研对象", researchObjects),
    field("参考视频", el("div", { class: "nf-links-box" }, referenceVideos, addReference), "调研时会分析这些视频；可添加多条"),
    error,
    el("div", { class: "nf-actions" }, cancel, submit),
  );

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    const payload = {
      title: title.value,
      project_id: pid.value || null,
      topic: topic.value,
      mode: "research",
      research_objects: researchObjects.value.split("\n").map((s) => s.trim()).filter(Boolean),
      reference_videos: [...referenceVideos.querySelectorAll("input")].map((input) => input.value.trim()).filter(Boolean),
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
      showCreated(await res.json(), onCreated);
    } catch (err) {
      error.textContent = err.message;
      submit.disabled = false;
    }
  });

  bg.append(
    el("span", { class: "modal-close", onclick: closeNewProject }, "ESC · 关闭"),
    el("div", { class: "modal-page" },
      el("div", { class: "nf-card" },
        el("h2", { class: "nf-title" }, "新调研"),
        el("p", { class: "nf-sub" }, "先创建调研占坑：只填主题和调研对象，拿到报告后再补充制作信息并启动项目。"),
        form,
      ),
    ),
  );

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
