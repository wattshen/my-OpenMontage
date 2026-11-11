// Shared Backlot workspace menu.
// FredTalk-style: fixed left rail, one filled active row, mobile drawer.

const path = location.pathname;
const onBoard = path.startsWith("/p/");
const onSettings = path === "/settings";
const onResearch = path === "/research" || path.startsWith("/research/");
const onIdeas = path === "/ideas";
const onTopics = path === "/topics";
const LAST_BOARD_KEY = "backlot.lastBoard";
const lastBoard = localStorage.getItem(LAST_BOARD_KEY);
if (onBoard) localStorage.setItem(LAST_BOARD_KEY, path);
const boardHref = onBoard ? path : lastBoard || "/";

const menu = document.createElement("aside");
menu.className = "bl-menu";
menu.id = "blMenu";
menu.innerHTML = `
  <button class="bl-menu-close" type="button" aria-label="关闭导航">关闭</button>
  <button class="bl-menu-collapse" type="button" aria-label="收起导航">«</button>
  <a class="bl-brand" href="/" aria-label="Backlot 项目库">
    <span class="bl-brand-mark" aria-hidden="true">B</span>
    <span class="bl-brand-copy">
      <strong>Backlot</strong>
      <small>OpenMontage 制作台</small>
    </span>
  </a>
  <nav class="bl-nav" aria-label="主导航">
    <a href="/topics" data-nav="topics">选题工作台</a>
    <a href="/ideas" data-nav="ideas">选题池</a>
    <a href="/research" data-nav="research">调研库</a>
    <a href="/" data-nav="library">项目库</a>
    <a href="${boardHref}" data-nav="project">项目看板</a>
    <a href="/settings" data-nav="settings">设置</a>
  </nav>
  <div class="bl-menu-foot"><span class="bl-menu-dot"></span>本地工作区</div>
`;

const active = onSettings ? "settings" : onTopics ? "topics" : onIdeas ? "ideas" : onResearch ? "research" : onBoard ? "project" : "library";
const activeLink = menu.querySelector(`[data-nav="${active}"]`);
if (activeLink) {
  activeLink.classList.add("is-active");
  activeLink.setAttribute("aria-current", "page");
}

const toggle = document.createElement("button");
toggle.className = "bl-menu-toggle";
toggle.type = "button";
toggle.textContent = "目录";
toggle.setAttribute("aria-label", "切换导航");
toggle.setAttribute("aria-expanded", "false");

const backdrop = document.createElement("button");
backdrop.className = "bl-menu-backdrop";
backdrop.type = "button";
backdrop.setAttribute("aria-label", "关闭导航");

function setOpen(open) {
  menu.classList.toggle("open", open);
  backdrop.classList.toggle("open", open);
  document.body.classList.toggle("menu-open", open);
  toggle.setAttribute("aria-expanded", String(open));
}

const MENU_COLLAPSED_KEY = "backlot.menuCollapsed";
const isDrawer = () => window.matchMedia("(max-width: 820px)").matches;

function setCollapsed(collapsed) {
  document.body.classList.toggle("menu-collapsed", collapsed);
  localStorage.setItem(MENU_COLLAPSED_KEY, collapsed ? "1" : "0");
  toggle.setAttribute("aria-expanded", String(!collapsed));
}

if (localStorage.getItem(MENU_COLLAPSED_KEY) === "1") setCollapsed(true);

toggle.addEventListener("click", () => {
  if (isDrawer()) setOpen(!menu.classList.contains("open"));
  else setCollapsed(false);
});
backdrop.addEventListener("click", () => setOpen(false));
menu.querySelector(".bl-menu-close").addEventListener("click", () => setOpen(false));
menu.querySelector(".bl-menu-collapse").addEventListener("click", () => setCollapsed(true));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setOpen(false);
});

menu.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link) return;
  setOpen(false);
});

document.body.classList.add("has-menu");
document.body.append(menu, backdrop, toggle);

if (!onBoard && !lastBoard) {
  fetch("/api/projects")
    .then((res) => res.json())
    .then((items) => {
      const first = items.find((item) => item.project_id);
      if (first) menu.querySelector('[data-nav="project"]').href = `/p/${encodeURIComponent(first.project_id)}`;
    })
    .catch(() => {});
}
