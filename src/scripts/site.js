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
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#080e1a' : '#f5f8fd');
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

  /* ---------- 年份 ---------- */
  const year = new Date().getFullYear();
  document.querySelectorAll('[data-year]').forEach((el) => {
    const start = parseInt(el.dataset.year, 10) || year;
    el.textContent = start < year ? start + '–' + year : String(year);
  });
})();
