// Shared Backlot workspace menu.
// FredTalk-style: fixed left rail, one filled active row, mobile drawer.

const path = location.pathname;
const onBoard = path.startsWith("/p/");
const boardPath = onBoard ? path.split("/").slice(0, 3).join("/") : null;
const onSettings = path === "/settings";
const onIdeas = path === "/ideas";
const onTopics = path === "/topics";
const LAST_BOARD_KEY = "backlot.lastBoard";
const lastBoard = localStorage.getItem(LAST_BOARD_KEY);
if (onBoard && !path.endsWith("/todo")) localStorage.setItem(LAST_BOARD_KEY, path);
const boardHref = boardPath || lastBoard || "/";

const menu = document.createElement("aside");
menu.className = "bl-menu";
menu.id = "blMenu";
menu.innerHTML = `
  <button class="bl-menu-close" type="button" aria-label="关闭导航">关闭</button>
  <nav class="bl-nav" aria-label="主导航">
    <a href="/topics" data-nav="topics">采集器</a>
    <a href="/ideas" data-nav="ideas">参考库</a>
    <a href="/" data-nav="library">项目库</a>
    <a href="${boardHref}" data-nav="project">项目看板</a>
    <a href="/settings" data-nav="settings">设置</a>
  </nav>
  <div class="bl-menu-foot"><span class="bl-menu-dot"></span>本地工作区</div>
`;

const topbar = document.createElement("header");
topbar.className = "bl-topbar";
topbar.innerHTML = `
  <div class="bl-topbar-brand">
    <button class="bl-brand-mark" type="button" aria-label="收起导航" aria-expanded="true">O</button>
    <a class="bl-brand-copy" href="/" aria-label="OpenMontage 项目库">
        <strong>OpenMontage</strong>
        <small>AI 制作台</small>
    </a>
  </div>
  <div class="bl-topbar-page" id="blTopbarPage"></div>
`;

// Page headers live in the top bar so brand, title and actions share one strip.
const topbarPage = topbar.querySelector("#blTopbarPage");

function mountSlate() {
  if (window.matchMedia("(max-width: 820px)").matches) return;
  const mounted = topbarPage.querySelector(".slate");
  const slate = document.querySelector(".wrap > .slate") || mounted;
  if (!slate) return;
  if (slate !== mounted) {
    mounted?.remove();
    topbarPage.append(slate);
  }
  const themeBtn = [...slate.children].find((node) => node.classList.contains("theme-toggle"));
  if (themeBtn && slate.lastElementChild !== themeBtn) slate.append(themeBtn);
}

function watchSlate() {
  mountSlate();
  new MutationObserver(mountSlate).observe(document.body, { childList: true, subtree: true });
}

const active = onSettings ? "settings" : onTopics ? "topics" : onIdeas ? "ideas" : onBoard ? "project" : "library";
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
const brandMark = topbar.querySelector(".bl-brand-mark");

function setCollapsed(collapsed) {
  document.body.classList.toggle("menu-collapsed", collapsed);
  localStorage.setItem(MENU_COLLAPSED_KEY, collapsed ? "1" : "0");
  toggle.setAttribute("aria-expanded", String(!collapsed));
  brandMark.setAttribute("aria-expanded", String(!collapsed));
  brandMark.setAttribute("aria-label", collapsed ? "展开导航" : "收起导航");
}

if (localStorage.getItem(MENU_COLLAPSED_KEY) === "1") setCollapsed(true);

toggle.addEventListener("click", () => {
  if (isDrawer()) setOpen(!menu.classList.contains("open"));
  else setCollapsed(false);
});
backdrop.addEventListener("click", () => setOpen(false));
menu.querySelector(".bl-menu-close").addEventListener("click", () => setOpen(false));
brandMark.addEventListener("click", () => {
  if (isDrawer()) return setOpen(!menu.classList.contains("open"));
  setCollapsed(!document.body.classList.contains("menu-collapsed"));
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") setOpen(false);
});

menu.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link) return;
  setOpen(false);
});

document.body.classList.add("has-menu");
document.body.prepend(topbar);
document.body.append(menu, backdrop, toggle);
watchSlate();

if (!onBoard && !lastBoard) {
  fetch("/api/projects")
    .then((res) => res.json())
    .then((items) => {
      const first = items.find((item) => item.project_id);
      if (first) menu.querySelector('[data-nav="project"]').href = `/p/${encodeURIComponent(first.project_id)}`;
    })
    .catch(() => {});
}
