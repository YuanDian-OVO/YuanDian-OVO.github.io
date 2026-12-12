/* 全站通用交互：主题、移动端菜单、滚动吸顶、入场动画、年份 */

(function () {
  'use strict';

  /* ---------- 主题 ---------- */
  const root = document.documentElement;
  const toggle = document.getElementById('theme-toggle');
  const lightIcon = document.getElementById('theme-icon-light');
  const darkIcon = document.getElementById('theme-icon-dark');

  function paintIcons() {
    const dark = root.dataset.theme === 'dark';
    if (lightIcon) lightIcon.hidden = dark;
    if (darkIcon) darkIcon.hidden = !dark;
    // theme-color 有两条（深/浅各一条，靠 media 区分），这里按用户选的
    // 主题统一刷一遍：用户手切过的主题比系统偏好优先，地址栏颜色得跟上。
    const metaColor = dark ? '#070a11' : '#f7f8fc';
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
      m.setAttribute('content', metaColor);
    });
    // 图标跟着主题走，否则深色标签栏里那枚深蓝图标会糊成一块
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

  navToggle?.addEventListener('click', () => {
    const open = nav.classList.toggle('open');
    navToggle.setAttribute('aria-expanded', String(open));
    navToggle.setAttribute('aria-label', open ? '关闭菜单' : '打开菜单');
  });

  nav?.addEventListener('click', (e) => {
    if (e.target.closest('a')) {
      nav.classList.remove('open');
      navToggle?.setAttribute('aria-expanded', 'false');
    }
  });

  /* ---------- 滚动吸顶 ---------- */
  const header = document.getElementById('header');
  let lastY = window.scrollY;
  function onScroll() {
    const y = window.scrollY;
    if (y > 8) header?.classList.add('is-stuck');
    else header?.classList.remove('is-stuck');
    lastY = y;
  }
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  /* ---------- 入场动画 ---------- */
  const reveals = document.querySelectorAll('.reveal');
  if (reveals.length) {
    if (
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      !('IntersectionObserver' in window)
    ) {
      reveals.forEach((el) => el.classList.add('in'));
    } else {
      const io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) {
              entry.target.classList.add('in');
              io.unobserve(entry.target);
            }
          });
        },
        // 阈值放低 + 提前触发，避免长页面或高缩放下元素卡在不可见状态
        { rootMargin: '200px 0px 0px 0px', threshold: 0 }
      );
      reveals.forEach((el, i) => {
        el.style.transitionDelay = Math.min(i * 45, 320) + 'ms';
        io.observe(el);
      });
      // 兜底：3 秒后还没出现的直接显示，宁可不动也不能空着
      setTimeout(() => {
        reveals.forEach((el) => {
          if (!el.classList.contains('in')) {
            el.style.transitionDelay = '0ms';
            el.classList.add('in');
          }
        });
      }, 3000);
    }
  }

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
