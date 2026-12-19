/**
 * 把将军棋实验版打成一个可以塞进 Worker 的 HTML。
 *
 *   node realtime/labs/generals/build.mjs
 *
 * - app.js：esbuild 打包成 IIFE
 * - styles.css / index.template.html：直接内联
 * - 产物：realtime/src/generals-lab.html（Worker 用 Text 规则 import）
 */
import { build } from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, '../../src/generals-lab.html');

const [template, css, bundled] = await Promise.all([
  readFile(resolve(here, 'index.template.html'), 'utf8'),
  readFile(resolve(here, 'styles.css'), 'utf8'),
  build({
    entryPoints: [resolve(here, 'app.js')],
    bundle: true,
    write: false,
    format: 'iife',
    target: ['es2020'],
    minify: true,
    legalComments: 'none',
    charset: 'utf8',
  }),
]);

const js = bundled.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
if (!template.includes('/*__STYLES__*/') || !template.includes('/*__SCRIPT__*/')) {
  throw new Error('模板缺少内联占位符');
}
const html = template.replace('/*__STYLES__*/', () => css).replace('/*__SCRIPT__*/', () => js);
if (!html.includes('id="boardCanvas"') || html.length < 20_000) throw new Error('产物似乎不完整');

await mkdir(dirname(out), { recursive: true });
await writeFile(out, html, 'utf8');
console.log(`generals lab -> ${out} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
