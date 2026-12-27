# 原点 · 站内组件模板

加页面时先来这里挑一个最近的现成做法，不要从空白 `.astro` 开始，也不要把另一页的局部 CSS 一起复制过来。这里不另存一套组件：**实现仍以 `src/components`、`src/layouts` 和 `src/styles/global.css` 为准**；模板只固定已经反复用过的结构、参数、样例和边界。

最后一次与源码对照：2026-12-27。

## 先选入口

| 编号 | 模板 | 什么时候用 | 事实源 | 打开看 |
| --- | --- | --- | --- | --- |
| T01 | 工作页页头 | 工具、游戏、指南等「做一件事」的页面 | `src/components/WorkHeading.astro` | [/tools/base64/](/tools/base64/)、[/games/chuange/](/games/chuange/) |
| T02 | 工具工作区 | 浏览器里输入、计算、复制结果 | `src/layouts/ToolPage.astro` + `.tt-*` | [/tools/base64/](/tools/base64/)、[/tools/json/](/tools/json/) |
| T03 | 游戏舞台 | 有自己局面、回合和状态的小游戏 | `src/layouts/GamePage.astro` + 页面自己的前缀 | [/games/chuange/](/games/chuange/)、[/games/generals/](/games/generals/) |
| T04 | 目录索引 | 工具、游戏、笔记、OI 的清单页 | `src/pages/{tools,games,notes,oi}/index.astro` | [/tools/](/tools/)、[/games/](/games/)、[/notes/](/notes/) |
| T05 | 状态提示 | 整块空态 / 错态 / 加载态；表单的即时回执 | `src/components/State.astro`、`.tt-status` | [/notes/](/notes/)（无笔记时显示空态） |
| T06 | 规则 / 指南页 | 一页长说明，需要随滚动高亮的目录 | `src/layouts/RulePage.astro` | [/games/chuange/rules/](/games/chuange/rules/)、[/tools/geometry/guide/](/tools/geometry/guide/) |
| T07 | 密度切换 | 目录页让用户选「经典 / 紧凑」 | `src/components/DensityToggle.astro` + `site.js` | [/tools/](/tools/)、[/games/](/games/) |

只改一个面板、一个按钮或一行状态时，不需要新建模板：先用对应模板里的类名与组件。

## T01 · 工作页页头

`WorkHeading` 只放面包屑、标题、一句导语和少量页内链接。`ToolPage`、`GamePage` 已经替你用了它；只有不用这两个外壳、但页面仍是「做一件事」时才直接引入。

```astro
---
import WorkHeading from '../components/WorkHeading.astro';
---

<WorkHeading
  title="页面标题"
  description="一两句话说清这一页能做什么。"
  parent={{ href: '/tools/', label: '全部工具' }}
>
  <a href="#usage">使用说明 ↓</a>
</WorkHeading>
```

- 必填：`title`、`description`、`parent`（`{ href, label }`）。默认插槽只放短链接，不放表单或说明段落。
- 标题由组件输出唯一的 `<h1>`；插槽里不要再写标题标签。正文不要在这里堆成第二份说明。
- 窄横屏（`max-height: 540px`）会自动收起面包屑；不要在页面里再写一份。

## T02 · 工具工作区

**直接复制 [`tool-workspace.astro`](tool-workspace.astro)** 到 `src/pages/tools/<slug>.astro`，再注册同一个 slug。文件里的 import 路径已经是复制后的相对路径。

在线看效果：[/tools/template-demo/](/tools/template-demo/)。这是一个不进入工具目录的运行样例，可以直接试输入、转换、清空和复制。

稳定骨架是：`ToolPage` 产出页头和 `#usage` 说明区，页面只交出一个 `.tt` 内部的内容。

| 位置 | 用哪些 | 约定 |
| --- | --- | --- |
| 左右两个面板 | `.tt-cols` > 两个 `.tt-panel` | 只有真的「输入 → 结果」才分栏；≤940px 自动单列，不想分栏就直接竖排 `.tt-panel` |
| 面板头 | `.tt-head` > `.tt-label` + `.tt-head-actions` | 标签可以带 `for`；动作放右侧。页面不要自己再画面板边框或标题分隔线 |
| 操作 | `.tt-btn`，主操作加 `.primary`，危险的清空加 `.danger` | 都用 `type="button"`（除非它确实提交表单）。图标用 `Icon.astro`，13px |
| 输入 | `.tt-ta`（可加 `.tall` / `.short`）、`.tt-input`、`.tt-select`、`.tt-field`、`.tt-check` | 代码/JSON 加 `spellcheck="false"`；每种控件都有移动端可点尺寸 |
| 结果 | `.tt-out` 或只读 `.tt-ta`，表格用 `.tt-table` | 用户内容用 `value` / `textContent` 输出，不用 `innerHTML`；`howto` 才是受信任的作者 HTML |
| 操作行 | `.tt-row`，右推用 `.tt-spacer` | 次级选项放这里；不要做一个漂浮在面板外的提交栏 |
| 即时状态 | `.tt-status#…` + `.dot`，完成后加 `.ok`，失败加 `.err` | 一行回执，永远配 `role="status"` / `aria-live="polite"`；这是行内反馈，不是整块 `State` |
| 补充说明 | `.tt-note` 或 `howto` 里的 `#usage` | `howto` 由外壳包成「使用说明」；自己别再加一个同名 `<h2>` |

**边界**

- `.tt-*` 已在 `global.css` 中定义，页面通常不需要 `<style>`。颜色、间距、focus、深色和密度都从站点 token 来；不要在工具里写死白底或黑字。
- 只允许为工具独有且共享样式不能表达的部分补少量局部样式，类名带工具前缀。像色板、几何画布、编译器面板这种有专用控件的页面，先复用 `.tt-btn` 等基础件，再写专用件。
- 不要在页面里再写 `<main>`、`<h1>`、面包屑或整套主题变量；外面已经有 `Base` / `ToolPage`。
- 提交到外部的工具必须明确说明发送什么、何时发送，并且只在用户主动触发后发送。纯本地工具不要说「上传」。
- 验证最小闭环：空输入有提示 → 正常输入成功且状态 `.ok` → 非法输入给出可读的 `.err` → 清空/复制回到正确状态；窄屏 390 与宽屏都不溢出。

## T03 · 游戏舞台

外面沿用站点的纸页页头，里面允许是完整的游戏界面：

在线看效果：[/games/template-demo/](/games/template-demo/)。这是一个不进入游戏目录的井字棋样例，可以直接试落子、判胜、计分和重开一局。

```astro
---
import GamePage from '../../layouts/GamePage.astro';
import { getGame } from '../../games/registry.js';

const game = getGame('slug-name');
---

<GamePage game={game} howto="<p>先讲目标，再讲操作。</p>">
  <div class="mygame-stage" role="group" aria-label="本局棋盘">…</div>
</GamePage>
```

- `GamePage` 的 props：`game`、`howto`、`lede`。页头、`怎么玩`、规则链接与 `credit` 由外壳管理；`howto` 是作者提供的 HTML，不要再包一层 `#usage`。
- 游戏 DOM 用**独占前缀**（例：`chuange` 用 `tf-*`），状态用类名或 `hidden` 正确切换。棋盘有自己的颜色、圆角、动画没问题；不要套 `.tt-*`，也不要反向修改 `global.css` 的 paper 变量来迁就棋盘。
- 需要主题适配就在 `.game-page-shell[data-game="…"]` 下处理，保持键盘可操作、可见焦点和 `prefers-reduced-motion` 降级。只使用页面自己的 scoped `<style>`，不要写全局元素选择器。
- 新游戏先只做一个最小可玩局面，再补规则页。样例：小游戏看 `/games/chuange/`，带全屏的棋盘看 `/games/generals/`。

## T04 · 目录索引

四种现成形态，**别合成同一张卡片**：

| 内容 | 骨架 | 起点文件 |
| --- | --- | --- |
| 工具 | 两栏标题目录，分类在标题上方，只有标题和一句说明 | `src/pages/tools/index.astro` |
| 游戏 | 一列带编号的目录，标题下多一行「怎么玩 / 规则 / 开一局」 | `src/pages/games/index.astro` |
| 笔记 | 按时间排的单列档案行，标题、标签/日期、摘要 | `src/pages/notes/index.astro` |
| OI | 两栏的题目架，状态用克制的小字标记 | `src/pages/oi/index.astro` |

新增目录时，先复制形态最接近的那一页而不是只抄 HTML：**它的 scoped `<style>` 与筛选 `<script>` 是这个页面模板的一部分**。目录数据尽量从对应的 registry 或 content collection 生成，不在模板里另写一份名称。

带搜索的目录（工具 / 游戏）沿用这些稳定约定：

- 输入框 `type="search"`，有可读的 `aria-label`，设置 `autocomplete="off"`、`spellcheck="false"`；按 `/` 聚焦时，若焦点已在 `INPUT` / `TEXTAREA` / `SELECT` 就不抢键。
- 分类是 `button`，用 `aria-pressed` 表示选中；筛选同时满足当前分类和搜索词；搜索在预计算的小写 `data-search` 上匹配，不每次查 DOM。
- 结果计数是 `aria-live="polite"` 的一行；无结果时用 `hidden` 显隐空态，不用改 `display` 或清空节点。判断可见性量矩形，不量属性。
- 卡片保留可搜索的 `data-*`（标签、slug、标题、描述）。未就绪的条目不装成可点击链接；有说明、不能用的状态比假卡片清楚。
- 紧凑模式只收紧留白和行距，不改变列数、信息层级或可读字号。每页在 `:global(html[data-density='compact'])` 下为自己的独有类补规则（参考两页现有写法）。
- 保留完整操作的键盘顺序、可见焦点、390px 下的单列和无横向溢出。

这是**页面模板**，不是参数化组件。等出现第三个相同形态，再把重复部分抽成组件；不要为了「复用」让工具目录、游戏厅、笔记档案长成一样。

## T05 · 状态提示

**整块**的空、错、加载用 `State.astro`：

```astro
---
import State from '../components/State.astro';
---

<State kind="error" title="这份 JSON 读不了" hint="第 3 行少了一个逗号。">
  <a href="#input">回到输入框</a>
</State>
```

- props：`kind="empty" | "error" | "loading"`（默认 `empty`）、可选 `title`、`hint`、`compact`；插槽只放下一步链接或短提示。
- `error` 使用警示色边框与 `role="alert"`；其余是 `role="status"`。加载态是**静态**的，呼吸动画已移除，不要凭旧截图补回来。
- 服务端就能决定的状态直接用组件；要靠 JS 反复显隐时，保留一个同构节点并切 `hidden`（`tools/index.astro` 的空态是例子），不要发明另一套 `.empty` 样式。
- 表单里的「等待输入」「已复制」「转换失败」是行内回执，用 T02 的 `.tt-status` 与 `.dot`，不要塞整块 `State`。失败同时给出原因，不只换红点；状态文字也要更新。

## T06 · 规则 / 指南页

长说明才用 `RulePage`，短说明写进 T02 / T03 的 `howto` 即可。参数与现有示例都在[根 README 的「加一页规则」](../../README.md#加一页规则)；核心是 `title`、`lede`、`path`、`crumb`、`sections`（`{ id, title, html }`）、`back`、`aside`、`crumbLabel`。

- 每个 `section.id` 唯一，供左侧自动目录和滚动高亮使用；`html` 是作者写的受信任字符串，写内联 SVG 可以，别把用户输入拼进去。
- 游戏规则页让 `path` 以 `/games/<slug>/rules/` 开头，`RulePage` 会据此套上该游戏的规则变量；别在正文里另造一套目录或面包屑。
- 背景色块、表格横向滚动、窄屏单列由 `.rule-html` 统一处理；正文直接写语义标签。最小的改法是往现有 `sections` 数组加一节，不是新写整个页面。

## T07 · 密度切换

```astro
---
import DensityToggle from '../components/DensityToggle.astro';
---

<DensityToggle />
```

- 放在目录工具栏里（搜索框同排或下一排随布局）。`compact` prop 只决定初始 `aria-pressed`；`site.js` 会读 `localStorage` 的 `yd-density` 并同步所有 `[data-density-set]`，不用页面再写点击逻辑。
- 新目录要自己补紧凑样式，统一挂在 `html[data-density='compact']` 下；不能靠缩字号到 13px 以下或藏掉描述制造「紧凑」。

## 交付前的最小验证

1. `npm run build`：静态编译通过，路由与 `getTool` / `getGame` 的 slug 对得上。
2. `npm run serve` 另开终端，再跑 `npm run verify`：实际浏览器里查对应路由；新交互至少手动走一遍键盘和 390px 窄屏。截图与行为检查不要互相代替。
3. 把新页面或新变体加入上面的样例表；如果它暴露了模板没想到的边界，改写模板与源码的差异，不留第二份「大家都知道但没写」的规范。

改源码组件时按上表检查其样例页。若模板文字与实现不一致，以能构建、能运行的源码为准并立即更新这里。
