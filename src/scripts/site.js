/* 全站通用交互：主题、移动端菜单、滚动吸顶、卡片密度、年份 */

(function () {
  'use strict';

  /* ---------- 主题 ---------- */
  const root = document.documentElement;
  const toggle = document.getElementById('theme-toggle');
  const lightIcon = document.getElementById('theme-icon-light');
  const darkIcon = document.getElementById('theme-icon-dark');

  function paintIcons() {
    const dark = root.dataset.theme === 'dark';
    toggle?.setAttribute('aria-pressed', String(dark));
    if (lightIcon) lightIcon.hidden = dark;
    if (darkIcon) darkIcon.hidden = !dark;
    // theme-color 有两条（深/浅各一条，靠 media 区分），这里按用户选的
    // 主题统一刷一遍：用户手切过的主题比系统偏好优先，地址栏颜色得跟上。
    const metaColor = dark ? '#0d0b12' : '#f4f2ee';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.setAttribute('content', metaColor);
    });
    // 标签页的坐标图标与站点标志同步。
    const fav = document.querySelector('[data-yd-favicon]');
    if (fav) {
      const want = dark ? '/favicon-dark.svg' : '/favicon.svg';
      if (fav.getAttribute('href') !== want) fav.setAttribute('href', want);
    }
  }
  paintIcons();

  toggle?.addEventListener('click', () => {
    root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem('yd-theme', root.dataset.theme);
    } catch (e) {}
    paintIcons();
  });

  /* ---------- 移动端菜单 ---------- */
  const nav = document.getElementById('nav');
  const navToggle = document.getElementById('nav-toggle');
  const header = document.getElementById('header');

  function setMenu(open) {
    nav.classList.toggle('open', open);
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  }
  navToggle?.addEventListener('click', (e) => {
    const open = !nav.classList.contains('open');
    setMenu(open);
    if (open && e.detail === 0) nav.querySelector('a')?.focus();
  });
  document.addEventListener('click', (e) => {
    if (nav.classList.contains('open') && !navToggle.contains(e.target)) setMenu(false);
  });
  header.addEventListener('focusout', (e) => {
    if (nav.classList.contains('open') && !header.contains(e.relatedTarget)) setMenu(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      setMenu(false);
      navToggle.focus();
    }
  });
  matchMedia('(max-width: 720px)').addEventListener('change', () => setMenu(false));

  /* ---------- 滚动吸顶 ---------- */
  function onScroll() {
    header.classList.toggle('is-stuck', window.scrollY > 8);
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- 卡片密度 ---------- */
  // 跟主题一样：状态挂在 <html> 上，CSS 负责长相，这里只负责改属性和存下来。
  // 顺手监听 storage，两个标签页开着一个工具列表时切密度会跟着走。
  const DENSITY_KEY = 'yd-density';
  function readDensity() {
    try {
      return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfy';
    } catch (e) {
      return 'comfy';
    }
  }
  function paintDensity() {
    const now = root.dataset.density === 'compact' ? 'compact' : 'comfy';
    document.querySelectorAll('[data-density-set]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.densitySet === now));
    });
  }
  function setDensity(v) {
    if (v === 'compact') root.dataset.density = 'compact';
    else delete root.dataset.density;
    try {
      localStorage.setItem(DENSITY_KEY, v);
    } catch (e) {}
    paintDensity();
  }
  paintDensity();
  document.querySelectorAll('[data-density-toggle]').forEach((box) => {
    box.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-density-set]');
      if (!btn) return;
      setDensity(btn.dataset.densitySet);
    });
  });
  window.addEventListener('storage', (e) => {
    if (e.key !== DENSITY_KEY) return;
    if (readDensity() === 'compact') root.dataset.density = 'compact';
    else delete root.dataset.density;
    paintDensity();
  });

  /* ---------- 年份 ---------- */
  const year = new Date().getFullYear();
  document.querySelectorAll('[data-year]').forEach((el) => {
    const start = parseInt(el.dataset.year, 10) || year;
    el.textContent = start < year ? start + '–' + year : String(year);
  });
})();
