// @ts-check
import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://yuandian-ovo.ccwu.cc',
  base: '/',
  output: 'static',
  trailingSlash: 'ignore',
  build: {
    format: 'directory',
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
