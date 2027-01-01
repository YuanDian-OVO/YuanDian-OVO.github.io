# 原点 · YUANDIAN

一堆自己用得上、顺手也给你用的小工具。

基本都在浏览器里跑：不登录、不埋点、没有后端数据库。关掉标签页，数据就没了——这是特性，不是缺陷。只有你主动用联网功能时才会往外发东西：C++ 编译器把你的代码发到 wandbox.org 去编译运行，几何助手的「认题」会发一次图片，联机游戏才会连接房间服务——都要你自己点。

- 线上地址：<https://yuandian-ovo.ccwu.cc>
- 托管：GitHub Pages（`YuanDian-OVO/YuanDian-OVO.github.io`）

---

## 技术栈

| 项 | 选择 | 为什么 |
| --- | --- | --- |
| 框架 | Astro 5（`output: 'static'`） | 默认零 JS，只有需要交互的地方才加载脚本 |
| 样式 | 手写 CSS（`src/styles/global.css`） | 一千行够用，不引框架，改动成本低 |
| 图标 | 内联 SVG（`src/components/Icon.astro`） | 不依赖图标字体，不额外发请求 |
| 内容 | Markdown + Astro content collections | 笔记就是 `.md` 文件，加一篇等于加一个文件 |
| 部署 | GitHub Actions → Pages | push 即发布，不碰本地构建产物 |

> 这里说的「零依赖」指**运行时**：页面在浏览器里不加载任何第三方脚本。构建期仍然是正常的 Node + npm。

## 目录结构

```
yuandian-blog/
├─ public/                  # 原样拷贝到 dist/
│  ├─ CNAME                 # 自定义域名，GitHub Pages 靠它固定域名
│  ├─ favicon.svg           # 浅色版（标签栏是浅底时用）
│  ├─ favicon-dark.svg      # 深色版（跟着主题自动换）
│  ├─ favicon.ico           # 16/32/48 多尺寸兜底，老浏览器和快捷方式用
│  ├─ apple-touch-icon.png  # 180×180，iOS 加到主屏
│  ├─ icon-192/512.png      # manifest 图标
│  ├─ manifest.webmanifest  # 可「添加到主屏幕」，不注册 SW
│  ├─ robots.txt            # 指向 sitemap
│  └─ js/geometry.js        # 几何引擎（83KB 纯 JS，无依赖，window.Geo）
├─ templates/site/          # 站内组件模板：骨架、参数、样例与适用边界
├─ src/
│  ├─ components/
│  │  ├─ Icon.astro         # 线性图标集，24×24，走 currentColor
│  │  └─ State.astro        # 统一三态占位块：空 / 错 / 算
│  ├─ content/
│  │  └─ notes/*.md         # 笔记正文（frontmatter: title / date / tag / summary / draft）
│  ├─ data/geometry/
│  │  ├─ samples.js         # 内置样题（DSL + 题干）
│  │  └─ prompt.js          # 识别用的 system prompt（直连模式也要用）
│  ├─ layouts/
│  │  ├─ Base.astro         # HTML 壳：主题预置、header、footer
│  │  ├─ ToolPage.astro     # 工具页外壳：面包屑 + 工作区 + how-to
│  │  ├─ GamePage.astro     # 游戏页外壳：面包屑 + 标题 + how-to
│  │  └─ RulePage.astro     # 规则页外壳：左侧目录 + 右侧正文
│  ├─ pages/
│  │  ├─ index.astro        # 首页
│  │  ├─ about.astro        # 关于
│  │  ├─ 404.astro
│  │  ├─ notes/
│  │  │  ├─ index.astro     # 笔记列表
│  │  │  └─ [slug].astro    # 笔记详情
│  │  ├─ games/
│  │  │  ├─ index.astro     # 游戏厅
│  │  │  ├─ <slug>.astro    # 每个游戏一个文件
│  │  │  └─ <slug>/
│  │  │     ├─ rules.astro  # 该游戏的规则页（可选，外壳 RulePage）
│  │  │     └─ arena.astro  # 该游戏的联机对战页（可选）
│  │  ├─ oi/
│  │  │  └─ index.astro     # OI 分区目录（板块清单见 src/oi/registry.js）
│  │  └─ tools/
│  │     ├─ index.astro     # 工具总览（搜索 + 分类筛选）
│  │     ├─ <slug>.astro    # 每个工具一个文件
│  │     └─ <slug>/guide.astro  # 该工具的用法页（可选，外壳同 RulePage）
│  ├─ scripts/site.js       # 主题切换、移动端菜单、滚动吸顶、卡片密度
│  ├─ lib/mp4-audio.js      # MP4 音轨原样提取（AAC → ADTS 裸流），零依赖
│  ├─ styles/global.css     # 全站样式（CSS 变量 + 深色覆盖）
│  ├─ content.config.ts     # 笔记 collection 的 schema
│  ├─ games/registry.js     # 游戏清单：slug / 名称 / 简介 / 标签 / ready / rules
│  ├─ games/chuange/ # 穿格的四层实现，见下
│  ├─ games/twentyfour/ # 24 点的出题与判定（精确分数），见下
│  ├─ tools/registry.js     # 工具清单：slug / 名称 / 分类 / 简介 / 标签 / ready
│  ├─ oi/registry.js        # OI 分区清单：slug / 名称 / 简介 / 图标 / ready
│  └─ config.js             # 站点信息与导航
├─ worker/                  # 可选的识别中转（Cloudflare Worker）
│  ├─ src/index.js          # /recognize /list-parts，托管 Key + 邀请码 + 额度
│  └─ wrangler.toml
├─ realtime/                # 联机房间服务（Cloudflare Workers + Durable Objects）
│  ├─ src/index.js          # Room 类：进房、提交、判定、广播
│  ├─ test/client.mjs       # 两个 WebSocket 客户端打完整一局
│  └─ README.md             # 协议表 + 部署步骤
├─ tools/
│  ├─ serve.js              # 零依赖静态服务器（预览 dist）
│  └─ verify.js             # headless Edge + CDP 自检与截图
├─ astro.config.mjs
└─ package.json
```

## 本地开发

需要 Node 18+（推荐 20/22）。

```bash
npm install
npm run dev          # http://localhost:4321
```

构建与预览产物：

```bash
npm run build        # 输出到 dist/
npm run preview      # 预览 dist
```

如果不想跑 dev server，也可以用自带的静态服务器看构建结果：

```bash
npm run build
npm run serve        # http://127.0.0.1:5180
```

### 本地文件工具

- `/tools/collage/`：横向、纵向或网格拼图，支持排序、间距、背景与 PNG/JPEG 导出。
- `/tools/pdf/`：使用 `pdf-lib` 合并 PDF、提取页码、移动 / 删除 / 旋转页面，可添加页码与水印、裁切页面边距；加密文件不支持。
- `/tools/image/`：转换图片格式，可手动调质量或按目标 KB 自动选择有损编码质量；最低质量仍超标时会提示，不保证任意目标都可达到。
- `/tools/image-privacy/`：查看常见拍摄信息，通过 Canvas 重新编码清理原文件元数据。JPEG 会重新压缩，色彩表现可能变化；可见的个人信息需另行遮挡。`exifr` 在可超时终止的 Worker 中运行。

这些工具均在浏览器本地处理文件，不上传。先运行构建和 `npm run serve`，再执行 `npm run verify:files`，可检查真实导出文件的图片尺寸、元数据、PDF 页序及手机布局。该检查需要 Windows Edge，测试产物写入已忽略的 `tools/shots/file-tools/`。

图片目标体积与 PDF 页面增强验收：先构建，再执行 `node tools/image-pdf-check.mjs`。脚本自带临时静态服务，使用 Windows Edge 实测导出文件、旋转页叠加与手机布局，结果保存在已忽略的 `tools/shots/image-pdf/`。PDF 裁切仅改变可见范围，不删除隐藏内容，不能用于隐私脱敏。

### OI 大样例测试器

`/tools/judge/` 使用可下载的 `public/downloads/yuandian-runner.py` 在本机执行 C++，需要 Python 3 和 G++。运行 `py -3 yuandian-runner.py`（Linux/macOS 使用 `python3`），运行器会打开带每次启动随机生成的连接令牌的工具页。编译器可用 `--compiler 路径` 指定，服务仅监听 `127.0.0.1:27123`，可用 `--port` 改端口，`--no-browser` 禁止自动打开。

单组模式可直接选择任意命名的输入和答案；勾选「批量测试多组样例」后可多选文件或整个文件夹，按相对路径同名的 `.in` 与 `.out` / `.ans` 配对，按数字自然排序。缺文件、重复答案会在运行前提示，不会静默跳过。批量最多 100 组、输入和答案合计 2 GB，每个文件至多 512 MB。编译一次后各组在独立工作目录依次执行，每组时限分别计算，WA / RE / TLE / OLE 后继续；停止会保留已完成结果，不再启动后续组。网页逐点显示编号、状态、耗时和首处差异，点击色块展开详情，并可下载整批 JSON 报告。测试点参考洛谷配色：AC 绿、WA 红、RE 紫、CE 黄、TLE / OLE 深蓝；待测试和已停止使用灰色。旧运行器仍可单组测试；批量需重新下载、关闭旧窗口并启动新版。

输入和标准输出流式传输、落盘与比较；支持忽略 ASCII 空白的字段比较和逐字节比较。程序运行设有时间与输出上限，可停止；耗时为本机墙钟时间，不代表 OJ 成绩。本机执行不是安全沙箱，仅用于可信代码。源码和样例不发送到本站或在线编译服务。浏览器可能要求允许本地网络访问；不能连接时可在网页手动填终端显示的端口和令牌。

Python 单元及执行测试：`python -m unittest discover -s tests -p test_runner.py`。浏览器协议和布局测试：先构建并启动静态服务，再执行 `node tools/judge-check.mjs` 和 `node tools/judge-batch-check.mjs`。

### OI 自动对拍器

`/tools/stress/` 为独立工具，下载 `public/downloads/yuandian-stress.py` 后运行 `py -3 yuandian-stress.py`（Linux/macOS 使用 `python3`）。需要 Python 3 和 G++，默认仅监听 `127.0.0.1:27124`，不占用大样例测试器端口。支持 `--compiler`、`--port`、`--no-browser`。两个工具的页面与运行器分别提供，原大样例测试器继续使用。

填入生成器、保证正确的标程和待测程序，三份 C++ 程序各编译一次。生成器从 `argv[1]` 读取十进制无符号 32 位随机种子，将输入数据写到标准输出。起始种子为 S，第 i 轮（从 1 开始）使用 `(S + i - 1) % 4294967296`，可用报告中的种子复现单轮。支持 1–10000 轮、每个程序 1–60 秒时限，以及忽略 ASCII 空白或逐字节比较。各程序在独立工作目录中运行，生成数据与每份输出限制为 64 MiB，逐轮清理，不积累全部结果。

遇到答案差异或任何程序编译 / 运行失败时停止，显示出错阶段、轮次、种子、差异和诊断。可下载已保留的输入、标准输出与实际输出，以及不含源码和令牌的 JSON 报告。下载文件在本次运行器进程内暂存，开始下一次对拍或关闭运行器后删除。停止保留已产生的可用文件。

代码只在本机执行，不上传到本站或在线编译服务；仅用于可信代码，运行器不是安全沙箱。Python 测试：`python -m unittest discover -s tests -p test_stress.py`。浏览器检查：构建并启动静态服务后运行 `node tools/stress-check.mjs`。

### 自检

`tools/verify.js` 会启动 headless Edge，逐页断言 DOM、跑一遍工具的核心输入输出，并把截图存到 `tools/shots/`。

```bash
npm run build
npm run serve        # 另开一个终端，http://127.0.0.1:5180
npm run verify       # 只跑断言
npm run shots        # 断言 + 截图
```

输出里最后一段 `=== 失败项 ===` 为「（无）」即通过。Windows 上需要 `msedge.exe` 存在（默认路径 `C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe`）。

游戏相关的检查在 `tools/` 下按需运行：

- 规则引擎 / AI（纯 Node）：`node tools/xiangqi-engine-test.mjs`、`node tools/xiangqi-ai-test.mjs`、`node tools/doudizhu-engine-test.mjs`、`node tools/doudizhu-ai-test.mjs`。
- 浏览器 UI 自检（先 `npm run build` 并让 `npm run serve` 在 5180 端口运行，Windows Edge）：`node tools/xiangqi-ui-check.mjs`、`node tools/doudizhu-ui-check.mjs`。游戏厅筛选和磁带选关用 `node tools/games-filter-ui-check.mjs --port=5180`，前置相同。
- 联机端到端：静态服务在 5180、`realtime/` 的 `npm run dev` 在 8788 之后，运行 `node tools/xiangqi-online-e2e.mjs`、`node tools/doudizhu-online-e2e.mjs`。

## 站点基建

这几样东西是给浏览器和搜索引擎看的，平时不用碰，但少了会掉「不像个正经站」的分。

| 文件 | 作用 | 改动时机 |
| --- | --- | --- |
| `public/favicon.svg` / `favicon-dark.svg` | 标签栏图标，深色主题自动换亮蓝那版 | 换品牌色时 |
| `public/favicon.ico` | 16/32/48 多尺寸，老浏览器和桌面快捷方式用 | 同上 |
| `public/apple-touch-icon.png` | 180×180，iOS「添加到主屏幕」 | 同上 |
| `public/icon-192.png` / `icon-512.png` | manifest 图标 | 同上 |
| `public/manifest.webmanifest` | 可安装为 PWA（**不注册 service worker**，没有缓存问题） | 改站名 / 主题色时 |
| `public/backgrounds/yuandian-bg-light-2560x1440.webp` / `yuandian-bg-dark-2560x1440.webp` | 全站水彩背景：白昼窗边翻书 / 夜晚屋顶观星，跟着主题换 | 换画时保持 16:9、2560×1440 和 500KB 上下 |
| `public/robots.txt` | 指向 sitemap | 一般不碰 |
| `sitemap-index.xml` | 由 `@astrojs/sitemap` 构建时生成，自动收录所有页面、排除 404 | 不需要手动改 |

图标的源图是同一张「原」字蓝渐变方块，用 PIL 从字体渲染，尺寸和圆角保持一致。

水彩背景的源图在 `artwork/yuandian-backgrounds/`，站点用的是压缩后的 WebP。样式在 `src/styles/global.css`：`--site-backdrop` / `--site-backdrop-veil` 在浅色和 `[data-theme="dark"]` 下各有一份，由 `body::before` 固定铺在图下。画面右缘最清楚，往左用一条纸色渐变一路融进页面，没有矩形底色块；宽屏会让右缘露出得更清楚，手机则把纸纱加厚到 88%。深色把墨底抬成夜蓝黑，右缘再加厚纸纱，让左右亮度不跳。`prefers-contrast: more` 时退回纯纸色。没有背景图也不影响文字阅读。

主题切换时 `src/scripts/site.js` 里的 `paintIcons()` 会同时改三样东西：`<meta name="theme-color">`、明暗图标，以及 `document.documentElement.dataset.theme`。加页面时如果要写死颜色，记得这三处是唯一事实来源。

### 状态提示

空列表、出错、加载中，统一用 `src/components/State.astro`：

```astro
---
import State from '../components/State.astro';
---

<State kind="error" title="这份 JSON 读不了" hint="第 3 行少了一个逗号。" />
```

- `kind`：`empty`（什么都没找到）/ `error`（警示色边框 + 感叹号，`role="alert"`）/ `loading`（静态细线框）
- `title` 和 `hint` 都是可选的，`<slot>` 里可以再塞一个「下一步」链接
- `compact` 用于工具面板内部，留白更小

表单里的即时状态（「等待输入」「已复制」）继续用 `.tt-status` 那一行小字，别用 `State`——那个是整块占位，不是行内反馈。

## 怎么加东西

先看 [`templates/site/README.md`](templates/site/README.md)：里面有现成页面的稳定骨架、参数、可对照的线上样例和不该套用的场景。不要从空白页面开始，也不要复制另一页的局部 CSS。组件的源码和全站样式仍是唯一事实源，模板只负责指明入口。

### 加一个工具

1. 在 `src/tools/registry.js` 里加一条：

   ```js
   {
     slug: 'slug-name',          // 也用作路由 /tools/slug-name/
     title: '中文名',
     en: 'ENGLISH NAME',
     icon: 'hash',               // 见 Icon.astro；图标不是卡片插图，只是轻量识别
     category: 'text',            // 见 CATEGORIES
     desc: '一句话说清它干什么。',
     tags: ['标签', '标签'],
     featured: false,             // 是否进首页「常打开的」
     ready: true,                 // false 会在总览里显示虚线的 SOON 卡
   }
   ```

2. 把 [`templates/site/tool-workspace.astro`](templates/site/tool-workspace.astro) 复制为 `src/pages/tools/slug-name.astro`，替换 `slug-name`、说明文字和末尾那段演示转换。它已经用了 `ToolPage`、`WorkHeading` 生成的面包屑/页头和 `.tt-*` 工作区，不需要再写一份页头或样式。

3. 需要特殊排版时，只用 `global.css` 里已有的类名（`.tt`、`.tt-cols`、`.tt-panel`、`.tt-ta`、`.tt-out`、`.tt-row`、`.tt-note`、`.tt-status`…）。样式全站统一，别在页面里另外造一套。

### 加一个游戏

和加工具一样的流程，只是换成 `src/games/registry.js` 和 `src/pages/games/<slug>.astro`，外壳用 `GamePage`：

```astro
---
import GamePage from '../../layouts/GamePage.astro';
import { getGame } from '../../games/registry.js';

const game = getGame('slug-name');
---

<GamePage game={game} howto="怎么玩，一两句话。">
  <!-- 游戏本体。canvas / DOM 都行，逻辑写在页面末尾的 <script> 里 -->
</GamePage>
```

游戏一律纯前端，进度存 localStorage；不要引后端。

**如果玩法不是自己想的，在注册表里加一个 `credit` 字段**，游戏页页脚和游戏厅页脚会自动渲染出来：

```js
{
  slug: 'some-game',
  title: '某个游戏',
  // ...
  credit: {
    who: '原作者或团队',
    work: '原作标题',
    url: 'https://原始出处',
    note: '一句话说清楚哪些是自己的、哪些不是。',
  },
}
```

这不是客套。玩法规则本身不受著作权保护，但**游戏名受《反不正当竞争法》保护**——名字撞了、社区还认识原作，很难用「致敬」解释过去。所以规矩是：**名字自己起，代码自己写，来路写清楚。** 站内的「穿格」就是这么处理的，见 `/games/chuange/rules/#origin`。

### 加一个 OI 板块

OI 分区的四张卡由 `src/oi/registry.js` 决定。要让某一块能点开：

1. 把它在 `OI_SECTIONS` 里的 `ready` 改成 `true`
2. 新建 `src/pages/oi/<slug>.astro`，外壳照样用 `Base`，面包屑写「首页 / OI / 板块名」

```astro
---
import Base from '../../layouts/Base.astro';
import { getSection } from '../../oi/registry.js';

const section = getSection('slug-name');
---

<Base title={section.title} path={`/oi/${section.slug}/`}>
  <section class="page-head">
    <div class="wrap">
      <div class="crumb"><a href="/">首页</a><span>/</span><a href="/oi/">OI</a></div>
      <h1>{section.title}</h1>
    </div>
  </section>
  <!-- 正文 -->
</Base>
```

`ready: false` 的板块渲染成虚线占位卡，`href` 是空的，不会产生死链。

### 加一页规则

游戏规则复杂到需要单独讲的时候，新建 `src/pages/games/<slug>/rules.astro`，外壳用 `RulePage`。正文按小节拆成数组传进去，左边目录是自动生成的，滚动时跟着高亮：

```astro
---
import RulePage from '../../../layouts/RulePage.astro';

const sections = [
  { id: 'goal', title: '目标是什么', html: `<p>……</p>` },
  { id: 'score', title: '分数怎么算', html: `<table>……</table>` },
];
---

<RulePage
  title="穿格的规则"
  lede="三行讲清楚怎么玩。"
  path="/games/chuange/rules/"
  crumb={[{ href: '/games/', label: '游戏' }, { href: '/games/chuange/', label: '穿格' }]}
  sections={sections}
  back={{ href: '/games/chuange/', label: '回到游戏' }}
/>
```

两个坑：

- `sections[].html` 是 `set:html` 插进去的，**不带 Astro 作用域类**。所以 `.rule-html` 的子元素样式只能写进 `global.css`，写在这个文件的 `<style>` 里不生效。
- 内容里的 `<table>`、`<figure>`、`<svg>` 都已经在 `global.css` 的 `.rule-html` 下铺过样式，直接写就行。

要让游戏厅卡片上出现「规则」入口，在 `src/games/registry.js` 的对应条目里加上 `rules: '/games/<slug>/rules/'`。

工具页同理：`src/pages/tools/<slug>/guide.astro` 是用法页，`.astro` 和同名目录可以并存（Astro 会分别生成 `/<slug>/` 和 `/<slug>/guide/`）。现在只有几何助手有，入口是工具页右上角的「使用说明」链接。

面包屑最后一节默认写「规则」，工具页那种场景传 `crumbLabel="用法"`。

### 穿格的代码分层

`src/games/chuange/` 里是纯逻辑，不碰 DOM，可以单独 import 到 Node 里跑测试：

| 文件 | 作用 |
| --- | --- |
| `expr.js` | 表达式词法 / 递归下降解析，输出 `(x) => y`。不用 `eval`。 |
| `levels.js` | 棋盘常量、关卡表、按 seed 生成网格，无尽模式的题型池。 |
| `judge.js` | 3000 点采样判定（只判盘内那段，盘外与无定义的点跳过）、分数公式、中文诊断句。 |
| `storage.js` | 存档读写、字段收敛、可移植 JSON 的导出与校验。 |

页面文件只负责画面、键盘和事件绑定。改规则改前三层，改界面改最后这层。

### 24 点的出题与判定

`src/games/twentyfour/solve.js` 一个文件搞定，同样是纯函数、能单独 `import` 到 Node 里跑：

| 导出 | 作用 |
| --- | --- |
| `frac` / `fAdd` / `fSub` / `fMul` / `fDiv` / `fEq` | 分子分母两个整数的精确分数，加减乘除都约分。判定全程不碰浮点。 |
| `makePuzzle(mode, rand)` | 构造式出题：先随机拼一棵算式树，算出 24 就把叶子当牌面。保证有解，六张牌也不卡。 |
| `tokenize` / `evaluate` | 算式词法 + 递归下降求值，认全角符号、`A/J/Q/K`、一元负号；挑战及以上模式还能读 `√` 和 `²`（`√` 只认完全平方数，`-3²` 按 `-(3²)` 算）。 |
| `checkCards` / `judge` | 校验「每张牌各用一次」并给出中文诊断；失败原因按「写错 → 牌没用全 → 中间出分数 → 结果不是 24」排序。 |
| `scoreFor` | 基础分按用时递减（110 起、每秒 2 分、最低 20），提示减半，连胜每题 +10 最多 +50。 |

出题走构造而不是穷举，是因为四张牌靠暴力搜还能跑，六张牌的括号组合上千万，穷举出题会卡住主线程。

### 加一篇笔记

在 `src/content/notes/` 下新建 `.md`：

```markdown
---
title: 标题
date: 2025-12-05
tag: 随手记
summary: 一句话摘要，可选。
draft: false
---

正文……
```

`date` 会被 coerce 成日期对象；`draft: true` 的不会出现在构建里。

### 改站点信息

`src/config.js` 里的 `SITE`（站名、域名、作者、邮箱、GitHub）和 `NAV`（导航）。

## 部署

仓库里已经有 `.github/workflows/deploy.yml`：push 到 `main` 后自动 install → build → 上传 → 发布到 Pages。

首次部署需要做一次设置：

1. **GitHub 仓库**：Settings → Pages → Build and deployment → Source 选 **GitHub Actions**（不是 “Deploy from a branch”）。
2. **自定义域名**：同一个页面 Custom domain 填 `yuandian-ovo.ccwu.cc`，等检查通过后勾上 **Enforce HTTPS**。仓库里的 `public/CNAME` 会在每次构建时把这个域名再写回产物，两者保持一致即可。
3. **DNS**：在 DNSHE 面板给 `yuandian-ovo.ccwu.cc` 加记录，二选一：
   - 推荐：`CNAME` → `yuandian-ovo.github.io`（GitHub 换 IP 时自动跟随）
   - 或 4 条 `A` 记录 → `185.199.108.153` / `185.199.109.153` / `185.199.110.153` / `185.199.111.153`

如果用的是 `用户名.github.io` 这种用户站点仓库，产物会发布在根路径，`astro.config.mjs` 里的 `base` 保持 `'/'`。

## 几何助手的识别（可选）

内置的四道样题完全在本地跑，不需要任何配置。只有「拍张照识别题目」要把图片发给模型，有两条路：

**A. 直连 DeepSeek（最省事，一人一份 Key）**
在页面的「识别设置」里把模式切到「直连」，填自己的 `sk-` Key，存在这台机器的 `localStorage` 里，只用来调 `api.deepseek.com`。
缺点：Key 在浏览器里，只适合你自己用，别把这个站公开给一群人。

**B. 用 `worker/` 里的中转（适合分享给别人）**
把 Key 放在服务端，顺便加邀请码和每日额度：

```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put DEEPSEEK_API_KEY     # 填 sk- 开头的 Key
npx wrangler secret put INVITE_CODES         # 可选，如 "math2026"，留空则不限
npm run deploy                                # 得到 https://yuandian-geo.<账号>.workers.dev
```

部署完把那个地址填进页面「识别设置 → 中转地址」，再填邀请码即可。
想开每日额度就 `npx wrangler kv namespace create QUOTA`，把返回的 id 填进 `wrangler.toml` 的 `[[kv_namespaces]]`。
允许的前端来源在 `wrangler.toml` 的 `ALLOWED_ORIGIN` 里，换域名记得同步改。

## 视频转音频是怎么做的

没有后端、没有 ffmpeg.wasm，全靠浏览器自己的能力，`src/pages/tools/audio.astro` 一个页面搞定：

| 输出 | 做法 | 适用 |
| --- | --- | --- |
| `.aac`（原样提取） | 解析 MP4 盒结构，把 AAC 采样帧从 `mdat` 里剪出来，套 7 字节 ADTS 头 | 源是 AAC 时零损失、几毫秒完成 |
| `.opus` | `AudioEncoder`（WebCodecs）编 48kHz，再手写 Ogg 页封装 | 同体积音质最好，Chrome/Firefox/Edge |
| `.m4a` | `AudioEncoder` 编 AAC，手写 MP4/moov/样本表封装 | 苹果设备原生支持，Chromium 内核 |
| `.wav` | 解码后的 PCM 直接写 RIFF 头 | 到处都能放，文件很大 |

- 解码统一走 `AudioContext.decodeAudioData`，MP4 / MOV / WebM / MKV 都能进。
- 重采样用 `OfflineAudioContext`，之后才喂给 `AudioEncoder`。
- 格式可用性开机就探测（`AudioEncoder.isConfigSupported`），不支持的直接禁用并写明原因。
- `src/lib/mp4-audio.js` 是独立的、可被 Node 和浏览器同时 import 的纯函数模块，用 `node` 单独跑也能验。

## 联机对战是怎么做的

联机模式现在覆盖穿格、步步为营、五子棋、暗箱交易、将军棋、阿瓦隆、象棋、斗地主，默认都连 `https://arena.mathgeo.dpdns.org`。静态页照旧托管在 GitHub Pages，房间服务单独放在 Cloudflare Workers 上，代码在 `realtime/`。

| 做法 | 游戏 | 房间服务做什么 |
| --- | --- | --- |
| 服务端判定 | 穿格、步步为营、五子棋、象棋、斗地主 | 各自的 Durable Object 保存房间状态、校验操作并广播，规则复用 `src/games/` 下的纯函数引擎；象棋的棋钟也由房间服务计时，斗地主空了的位置由电脑补上。 |
| 服务端主持 | 暗箱交易 | `TradeRoom` 按 `src/games/dark-market/logic.js` 的规则处理房间与交易。 |
| 房主直连 | 将军棋、阿瓦隆 | `PeerSignalRoom` 只转发 WebRTC 信令；棋盘和牌局在房主浏览器里，数据经 DataChannel 分发，直连失败时才按访客切到 Worker WSS 中继。房主权威的边界见 `realtime/README.md`。 |

以最早做的穿格为例：对战模式（`/games/chuange/arena/`）里，两个人拿到同一张随机棋盘，谁先解出来谁赢，三局两胜。

为什么穿格的判定不能放在纯前端：判定逻辑（拿表达式扫 3000 个点，看有没有碰红格）如果跑在浏览器里，改一行 `return true` 就永远赢。所以判定放在服务端，客户端只上传一行表达式字符串。

**判定引擎直接复用站点的 `src/games/chuange/judge.js`**——它是纯函数、不碰 DOM，服务端 Node 环境直接 import 就能跑。这是之前把穿格拆成四层的意外收获，写服务端时一行判定代码都没重写。

房间用 Durable Objects：一个房间一个实例，天生串行，不用自己写锁；状态存在 `storage` 里，掉线重连和 Worker 回收都不会丢；人走光就 `deleteAll()`。

```bash
cd realtime
npm install
npm run dev          # 本地 http://127.0.0.1:8788
npm test             # 穿格房间：两个 WebSocket 客户端打完整一局
npx wrangler login
npm run deploy       # 默认印出 https://yuandian-arena.<子域>.workers.dev
```

> **别用 `workers.dev`。** 那个域名在国内解析被污染（会指到 Facebook、Twitter 的 IP），浏览器直接超时，等于只有挂梯子的人能联机。站内这份服务因此挂在自己的域名下：`wrangler.toml` 里写了
> ```toml
> routes = [{ pattern = "arena.mathgeo.dpdns.org", custom_domain = true }]
> ```
> 前提是这个域名整个托管在 Cloudflare（NS 指过去、状态是 active）。`mathgeo.dpdns.org` 是之前给几何助手申请的那个；`yuandian-ovo.ccwu.cc` 目前挂在 DNSHE，要换成它下面的子域得先把整个域名迁进 Cloudflare。
>
> 两个坑：`routes` 必须写在 `[vars]` 之前，不然 TOML 会把它当成一个叫 `routes` 的环境变量；另外 `workers.dev` 是**按域名**被封的，不是 IP，所以挂自定义域名就通了，不用换服务商。

自己部署房间服务后，可以用各游戏页的房间服务地址输入框（将军棋、阿瓦隆用 `signal` 查询参数）改地址。想让所有访客默认连新地址，要一起改各游戏脚本里的 `DEFAULT_ARENA` / `DEFAULT_SERVER` / `DEFAULT_SIGNAL`，只改 `arena.astro` 不够。

细节（协议表、为什么 token 不能发给客户端、怎么搬到自己的服务器）都在 [`realtime/README.md`](realtime/README.md)。

## 一些约定

- **数据不出浏览器**：工具的计算全在前端。任何需要上传文件的工具都不接受——那不是这个站要做的事。
  （唯一例外是几何助手的识别：只有你主动点「识别这张图」时才发一次图片，而且要先自己配地址和 Key。）
- **不留痕迹**：不写 cookie，不接统计，不引第三方脚本。
- **主题**：跟随系统，手动切换后存 `localStorage` 的 `yd-theme`，刷新前就会应用，不闪白。
- **动效**：`prefers-reduced-motion: reduce` 时关掉过渡和动画；全站不靠入场动画展示内容，页面加载后信息就应可读。新增动效也要有静态的起止状态。
- **隐藏元素只用 `hidden` 属性**：`global.css` 里有一条 `[hidden]{display:none!important}` 兜底，因为组件类名普遍写了 `display:flex`，会顶掉浏览器默认的 `[hidden]`。判断有没有生效要用 `getBoundingClientRect().height > 0`，看属性值是看不出来的。
- **自检断言要量几何，不要量属性**：`tools/verify.js` 里的可见性检查一律量矩形高度。上一版就是查 `!el.hidden`，属性对、页面错，测试照样全绿，放过了整站筛选失效的 bug。

## 许可

代码随便用；文章归作者。

**游戏玩法的出处单列一条**：`穿格` 的核心机制（网格 + 必穿格 + 禁区 + 输入 `y=f(x)` 采样判定）来自 B 站 **Shaihai工作室** 的《函数棋 Function Chess》，2026 年 5 月公开。本站这版是重新实现的，名字（穿格）、代码、12 道关卡都是自己的，没有复制原作任何代码、图片或文案。出处写在 `/games/chuange/rules/#origin`，注册表里是 `credit` 字段。
