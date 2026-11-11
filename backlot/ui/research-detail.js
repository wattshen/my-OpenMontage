import { el, fmtAgo, getJSON, subscribe } from "/ui/lib.js";

const projectId = decodeURIComponent(
  location.pathname.replace(/^\/research\//, "").replace(/\/+$/, ""),
);
const app = document.getElementById("detail");
const titleEl = document.getElementById("title");
const metaEl = document.getElementById("meta");
const statusEl = document.getElementById("status");
const boardLink = document.getElementById("boardLink");
const THEME_KEY = "backlot.theme";
let currentTheme = localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";

const STATUS = {
  completed: { label: "已完成", cls: "ok" },
  in_progress: { label: "进行中", cls: "run" },
  awaiting_human: { label: "等待审批", cls: "wait" },
  pending: { label: "待调研", cls: "idle" },
  skipped: { label: "已跳过", cls: "idle" },
};
const ANGLE_TYPE = {
  trending: "热点",
  evergreen: "常青",
  contrarian: "反共识",
  narrative: "叙事",
  data_driven: "数据驱动",
};
const CREDIBILITY = {
  primary_source: "一手来源",
  secondary_source: "二手来源",
  anecdotal: "轶事",
};
const RELIABILITY = { primary: "一手", secondary: "二手", anecdotal: "轶事" };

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

function isUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function extLink(url, text) {
  return el("a", { class: "rd-link", href: url, target: "_blank", rel: "noreferrer" }, text || url);
}

function siteOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function section(index, kind, title, sub, body) {
  return el("section", { class: `rd-sec rd-sec-${kind}` },
    el("div", { class: "rd-sec-head" },
      el("span", { class: "rd-sec-num" }, index),
      el("span", { class: `rd-sec-kind ${kind}` }, kind === "in" ? "输入" : "输出"),
      el("h2", { class: "rd-sec-title" }, title),
      sub ? el("span", { class: "rd-sec-sub" }, sub) : null,
    ),
    body,
  );
}

function block(title, body, count) {
  return el("div", { class: "rd-block" },
    el("h3", { class: "rd-block-title" },
      el("span", {}, title),
      count ? el("span", { class: "rd-count" }, String(count)) : null,
    ),
    body,
  );
}

function kv(label, value) {
  return el("div", { class: "rd-row" },
    el("span", { class: "rd-key" }, label),
    el("div", { class: "rd-val" }, value),
  );
}

function chips(items) {
  return el("div", { class: "rd-chips" },
    items.map((item) => el("span", { class: "rd-chip" }, item)),
  );
}

function lineList(items, empty = "—") {
  if (!items || !items.length) return el("span", { class: "rd-muted" }, empty);
  return el("ul", { class: "rd-list" }, items.map((item) => el("li", {}, item)));
}

function renderInput(detail) {
  const input = detail.input || {};
  const rows = [
    kv("主题", input.topic || "—"),
    kv("调研对象", input.research_objects && input.research_objects.length
      ? chips(input.research_objects)
      : "—"),
    kv("参考视频", input.reference_videos && input.reference_videos.length
      ? el("ul", { class: "rd-list" }, input.reference_videos.map((url) =>
          el("li", {}, isUrl(url) ? extLink(url, url) : url)))
      : "—"),
  ];
  if (input.research_angle) rows.push(kv("调研角度", input.research_angle));
  if (input.requirements) rows.push(kv("补充要求", input.requirements));
  rows.push(kv("创建时间", input.created_at || "—"));

  return section("01", "in", "调研背景", "发起调研时提供的信息", el("div", { class: "rd-card" }, rows));
}

function renderEmpty(detail) {
  const running = detail.status === "in_progress" || detail.status === "awaiting_human";
  return el("div", { class: "rd-empty" },
    el("p", { class: "rd-empty-title" }, running ? "调研正在进行" : "还没有调研成果"),
    el("p", { class: "rd-meta" }, running
      ? "调研跑完后，报告会自动出现在这里。"
      : "目前只有输入信息。到项目看板推进调研，产出报告后这里会补齐成果。"),
  );
}

function renderBrief(brief) {
  const blocks = [];

  if (brief.research_summary) {
    blocks.push(el("p", { class: "rd-lead" }, brief.research_summary));
  }

  const points = brief.data_points || [];
  if (points.length) {
    blocks.push(block("关键数据", el("div", { class: "rd-items" }, points.map((point) =>
      el("div", { class: "rd-item" },
        el("p", { class: "rd-claim" }, point.claim),
        el("div", { class: "rd-meta" },
          point.credibility ? el("span", { class: "rd-tag" }, CREDIBILITY[point.credibility] || point.credibility) : null,
          point.source_name ? el("span", {}, point.source_name) : null,
          point.source_url ? extLink(point.source_url, siteOf(point.source_url)) : null,
          point.surprise_factor && point.surprise_factor !== "expected"
            ? el("span", { class: "rd-tag soft" }, point.surprise_factor === "counterintuitive" ? "反直觉" : "值得注意")
            : null,
        ),
      ),
    )), points.length));
  }

  const angles = brief.angles_discovered || [];
  if (angles.length) {
    blocks.push(block("候选角度", el("div", { class: "rd-items" }, angles.map((angle) =>
      el("div", { class: "rd-item" },
        el("div", { class: "rd-angle-head" },
          el("strong", { class: "rd-angle-name" }, angle.name || "未命名角度"),
          angle.type ? el("span", { class: "rd-tag" }, ANGLE_TYPE[angle.type] || angle.type) : null,
        ),
        angle.hook ? el("p", { class: "rd-hook" }, angle.hook) : null,
        angle.why_now ? el("p", { class: "rd-meta" }, `为什么现在：${angle.why_now}`) : null,
        angle.grounded_in && angle.grounded_in.length
          ? el("p", { class: "rd-meta" }, `依据：${angle.grounded_in.join("；")}`)
          : null,
      ),
    )), angles.length));
  }

  const landscape = brief.landscape || {};
  const existing = landscape.existing_content || [];
  if (existing.length || (landscape.saturated_angles || []).length || (landscape.underserved_gaps || []).length) {
    blocks.push(block("内容格局", el("div", { class: "rd-grid3" },
      el("div", { class: "rd-subcard" },
        el("h4", {}, "已有内容"),
        existing.length
          ? el("div", { class: "rd-items" }, existing.map((item) =>
              el("div", { class: "rd-item" },
                el("p", { class: "rd-claim" }, item.title || "—"),
                el("div", { class: "rd-meta" },
                  el("span", {}, item.source || ""),
                  item.url ? extLink(item.url, siteOf(item.url)) : null,
                ),
                item.angle ? el("p", { class: "rd-meta" }, `角度：${item.angle}`) : null,
                item.what_it_covers ? el("p", { class: "rd-meta" }, `覆盖：${item.what_it_covers}`) : null,
                item.what_it_misses ? el("p", { class: "rd-meta" }, `未覆盖：${item.what_it_misses}`) : null,
              ),
            ))
          : el("span", { class: "rd-muted" }, "—"),
      ),
      el("div", { class: "rd-subcard" },
        el("h4", {}, "已饱和角度"),
        lineList(landscape.saturated_angles),
      ),
      el("div", { class: "rd-subcard" },
        el("h4", {}, "未覆盖缺口"),
        lineList(landscape.underserved_gaps),
      ),
    )));
  }

  const trending = brief.trending || {};
  const developments = trending.recent_developments || [];
  const discussions = trending.active_discussions || [];
  if (developments.length || discussions.length || trending.timeliness_window) {
    blocks.push(block("趋势与讨论", el("div", { class: "rd-grid2" },
      el("div", { class: "rd-subcard" },
        el("h4", {}, "最近动态"),
        developments.length
          ? el("div", { class: "rd-items" }, developments.map((item) =>
              el("div", { class: "rd-item" },
                el("p", { class: "rd-claim" }, item.headline || "—"),
                el("div", { class: "rd-meta" },
                  el("span", {}, item.date || ""),
                  item.url ? extLink(item.url, siteOf(item.url)) : null,
                ),
                item.relevance ? el("p", { class: "rd-meta" }, item.relevance) : null,
              ),
            ))
          : el("span", { class: "rd-muted" }, "—"),
      ),
      el("div", { class: "rd-subcard" },
        el("h4", {}, "社区讨论"),
        discussions.length
          ? el("div", { class: "rd-items" }, discussions.map((item) =>
              el("div", { class: "rd-item" },
                el("p", { class: "rd-claim" }, item.topic_or_url || "—"),
                el("p", { class: "rd-meta" }, `${item.platform || ""}${item.sentiment ? ` · ${item.sentiment}` : ""}`),
                item.key_quotes && item.key_quotes.length
                  ? el("ul", { class: "rd-list quote" }, item.key_quotes.map((quote) => el("li", {}, `“${quote}”`)))
                  : null,
              ),
            ))
          : el("span", { class: "rd-muted" }, "—"),
      ),
    ), trending.timeliness_window ? `时效：${trending.timeliness_window}` : null));
  }

  const audience = brief.audience_insights || {};
  if (audience.common_questions || audience.misconceptions || audience.knowledge_level || audience.pain_points) {
    blocks.push(block("受众洞察", el("div", { class: "rd-grid2" },
      el("div", { class: "rd-subcard" },
        el("h4", {}, "常见问题"),
        lineList(audience.common_questions),
      ),
      el("div", { class: "rd-subcard" },
        el("h4", {}, "常见误解"),
        audience.misconceptions && audience.misconceptions.length
          ? el("div", { class: "rd-items" }, audience.misconceptions.map((item) =>
              el("div", { class: "rd-item" },
                el("p", { class: "rd-claim" }, `误解：${item.myth}`),
                el("p", { class: "rd-meta" }, `实际：${item.reality}`),
                item.source ? el("p", { class: "rd-meta" }, `来源：${item.source}`) : null,
              ),
            ))
          : el("span", { class: "rd-muted" }, "—"),
      ),
      audience.knowledge_level
        ? el("div", { class: "rd-subcard" },
            el("h4", {}, "认知水平"),
            el("p", { class: "rd-meta" }, audience.knowledge_level))
        : null,
      audience.pain_points && audience.pain_points.length
        ? el("div", { class: "rd-subcard" },
            el("h4", {}, "痛点"),
            lineList(audience.pain_points))
        : null,
    )));
  }

  const experts = brief.expert_voices || [];
  if (experts.length) {
    blocks.push(block("专家观点", el("div", { class: "rd-items" }, experts.map((item) =>
      el("div", { class: "rd-item" },
        el("div", { class: "rd-angle-head" },
          el("strong", { class: "rd-angle-name" }, item.name || "—"),
          item.title_or_affiliation ? el("span", { class: "rd-meta" }, item.title_or_affiliation) : null,
          item.contrarian ? el("span", { class: "rd-tag" }, "反主流") : null,
        ),
        item.position ? el("p", { class: "rd-hook" }, item.position) : null,
        item.source_url ? el("p", { class: "rd-meta" }, extLink(item.source_url, siteOf(item.source_url))) : null,
      ),
    )), experts.length));
  }

  const visuals = brief.visual_references || [];
  if (visuals.length) {
    blocks.push(block("视觉参考", el("div", { class: "rd-items" }, visuals.map((item) =>
      el("div", { class: "rd-item" },
        el("p", { class: "rd-claim" }, item.description || "—"),
        item.what_works ? el("p", { class: "rd-meta" }, `有效之处：${item.what_works}`) : null,
        item.url ? extLink(item.url, siteOf(item.url)) : null,
      ),
    )), visuals.length));
  }

  const sources = brief.sources || [];
  if (sources.length) {
    blocks.push(block("来源清单", el("div", { class: "rd-sources" }, sources.map((item) =>
      el("div", { class: "rd-source-row" },
        el("div", { class: "rd-source-main" },
          el("div", {}, item.url ? extLink(item.url, item.title || item.url) : (item.title || "—")),
          item.used_for ? el("div", { class: "rd-meta" }, item.used_for) : null,
        ),
        item.reliability ? el("span", { class: "rd-tag soft" }, RELIABILITY[item.reliability] || item.reliability) : null,
      ),
    )), sources.length));
  }

  return blocks;
}

function render(detail) {
  document.title = `Backlot — ${detail.title || detail.project_id}`;
  titleEl.textContent = detail.title || detail.project_id;
  const meta = [detail.project_id];
  if (detail.research_date) meta.push(`调研日期 ${detail.research_date}`);
  if (detail.updated_at) meta.push(`更新于 ${fmtAgo(detail.updated_at)}`);
  metaEl.textContent = meta.join(" · ");

  const statusMeta = STATUS[detail.status] || { label: detail.status || "未知", cls: "idle" };
  statusEl.textContent = statusMeta.label;
  statusEl.className = `rs-status ${statusMeta.cls}`;
  boardLink.href = `/p/${encodeURIComponent(detail.project_id)}`;

  const brief = detail.brief;
  const counts = brief
    ? [
        `${(brief.data_points || []).length} 条数据`,
        `${(brief.angles_discovered || []).length} 个角度`,
        `${(brief.sources || []).length} 个来源`,
      ].join(" · ")
    : "";

  const outputBody = el("div", { class: "rd-card" },
    brief ? renderBrief(brief) : renderEmpty(detail),
  );

  app.innerHTML = "";
  app.append(
    renderInput(detail),
    section("02", "out", "调研成果", counts || "等待产出", outputBody),
  );
}

async function refresh() {
  try {
    render(await getJSON(`/api/research/${encodeURIComponent(projectId)}`));
  } catch (err) {
    app.innerHTML = "";
    app.append(el("p", { class: "hint" }, `加载失败：${err.message}`));
  }
}

refresh();
subscribe(`/api/project/${encodeURIComponent(projectId)}/events`, refresh);
