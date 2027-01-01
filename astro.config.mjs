// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';

export default defineConfig({
  site: 'https://yuandian-ovo.ccwu.cc',
  base: '/',
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [
    sitemap({
      // 404 不进 sitemap；笔记与工具页都要
      filter: (page) => !page.includes('/404'),
      changefreq: 'weekly',
      priority: 0.7,
      lastmod: new Date(),
    }),
  ],
  build: {
    format: 'directory',
  },
  markdown: {
    remarkPlugins: [remarkMath],
    rehypePlugins: [rehypeKatex],
    shikiConfig: {
      // 代码块跟着站点主题走：浅色用 github-light，深色用 github-dark。
      // defaultColor: false 让 Shiki 只输出 CSS 变量，由 [data-theme] 决定用哪套。
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
      defaultColor: false,
      wrap: false,
    },
  },
  vite: {
    // 沙箱里 vite 的 realpath 优化会 spawn 子进程被拒（spawn EPERM），
    // 打开 preserveSymlinks 可以绕开这一步，对本项目没有副作用。
    resolve: {
      preserveSymlinks: true,
    },
    server: {
      host: true,
    },
  },
});
