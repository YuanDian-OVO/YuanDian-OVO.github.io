# 原点博客去 AI 风改造

## 方向：纸页与紫墨

把网站当成一本排版讲究的实用工具手册：暖灰纸面、墨色文字、克制的紫色印记。紫色是站点主色，不随主题或页面更改；浅色用可读的深紫，深色换成提亮的紫。层次靠字阶、留白、细边线与纸色深浅，不靠装饰性渐变、发光和漂浮的玻璃卡片（全站水彩背景从右往左融进纸面的那一条渐隐除外）。

这轮继续吸收了视频提到的开源方法：Taste Skill 的版式判断与本地浏览器验收、Impeccable 的保留既有身份与可访问性底线、Emil Kowalski 的即时按压反馈和克制动效、UI UX Pro Max 的配色/字号/触控常识。没有为此给静态 Astro 站新增前端框架或运行时依赖。

## 设计令牌

| 名称 | 浅色 | 深色 | 用途 |
| --- | --- | --- | --- |
| `--bg` | `#f4f2ee` | `#151a2b` | 页面底色 |
| `--paper` | `#fffefb` | `#1c2131` | 面板/卡片 |
| `--paper-2` | `#eeeae6` | `#242a3c` | 次级填充 |
| `--paper-3` | `#e3dedb` | `#2f354a` | 更深一层纸面 |
| `--ink` | `#1c1822` | `#f1edf7` | 正文、标题 |
| `--ink-2` | `#40394a` | `#c9c0d6` | 次级文字 |
| `--ink-3` | `#62596e` | `#aaa1b9` | 说明、元信息 |
| `--ink-4` | `#665d72` | `#938aa2` | 弱提示、占位符 |
| `--line` | `#d9d2de` | `#373e54` | 一般分隔线、边框 |
| `--line-2` | `#b6aebd` | `#565d78` | 强调边框 |
| `--accent` | `#5c46e6` | `#b7a4ff` | 链接、激活态、主 CTA |
| `--accent-2` | `#4933c7` | `#d2c4ff` | 悬停/深强调 |
| `--accent-3` | `#8a6bff` | `#9b82ff` | 仅装饰性紫色（不作正文） |
| `--accent-soft` | `rgba(92,70,230,.10)` | `rgba(183,164,255,.14)` | 选中底、少量提示 |
| `--on-accent` | `#ffffff` | `#1a1229` | 强调底上的文字 |

- 兼容令牌继续保留：`--grad` 指向纯色强调，`--glass` 指向实底，`--glass-blur` 为 `none`，`--shadow*` 为 `none`，圆角为 2–6px。
- 字体：标题与数字用 `"Noto Serif SC","Songti SC","STSong","SimSun",Georgia,serif`；正文用 `"Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,sans-serif`；编号/快捷键/小标签用 `"Source Code Pro","Cascadia Mono",Consolas,monospace`。
- 正文行宽 ≤ 68ch，小字不小于 13–14px；普通文本目标对比度至少 4.5:1。
- 动效：用明确的 `ease-out` 曲线；悬停/颜色 160–200ms。按钮按下立即缩到 0.97 给反馈，不等待入场动画。棋盘落子、按键、温度波形等只表达真实状态；键盘高频操作不加表演动画。`prefers-reduced-motion` 下关掉动画、过渡和按压缩放，`cy-pop` 这类靠动画淡出的节点直接隐藏。
- 零背景噪点、渐变标题、蓝紫渐变按钮、发光阴影、玻璃模糊与卡片悬停上浮。游戏棋盘和玩法画布保留自身的状态配色与动效，外层工具壳跟随站点纸页。
- 全站水彩背景 `public/backgrounds/yuandian-bg-{light,dark}-2560x1440.webp` 固定在页面最底层，浅色是白昼窗边翻书、深色是屋顶观星。右侧保留水彩，向左用纸色渐隐融进页面，不切出矩形色块；深色的墨底从近黑抬到夜蓝黑，右缘的纸纱也更厚，避免左黑右亮、反差过硬。手机把纸纱加厚，`prefers-contrast: more` 时隐藏，任何情况下都不能让正文失去可读性。

## 已完成的改动

1. `src/styles/global.css`：重写浅/深主题令牌与全局布局、头部、首页、目录、工具通用件、页脚、减小动效、游戏外壳；删除旧的渐变、玻璃、发光和循环装饰。
2. `src/layouts/Base.astro`、`src/scripts/site.js`、`tools/verify.js`：默认浅色但尊重已保存主题；主题 `theme-color`、favicon 同步到新纸面底色；移除无意义的 reveal 观察器；沿用搜索、筛选、密度、菜单与年份逻辑。
3. `src/pages/index.astro`、`games/index.astro`、`notes/index.astro`、`oi/index.astro`、`tools/index.astro`：标题、目录、索引与游戏横幅统一为实色纸页；工具清单保留分组、筛选与搜索。
4. 工具页和游戏页外壳：`tools/audio`、`chart-maker`、`color`、`english-classroom`、`geometry`、`gpa-calculator`、`image`、`latex-screenshot`、`pdf-docx`、`video-clip`；`games/carry`、`chuange`、`arena`、`connect-four`、`gate-workshop`、`kenken`、`quoridor`、`tape`、`twentyfour`。按钮、输入、状态、提示浮层改为实底/细线；去交互上浮和装饰光；强调按钮文字改用 `--on-accent`，保证深色模式下仍可读。
5. 游戏页的棋盘/方块/落子/连线/倒计时属于玩法信息，保留必要配色和短促反馈，不把它们误当作装饰。

## 验收

- `npm run build` 生成全部 61 页。
- `node tools/verify.js --port=5180 --shots`：页面与行为、主题、筛选、表单、图片/音频/PDF/几何工具、游戏对局、移动端无溢出、控制台无错误。
- 补查紫色主题下浅/深文字的对比度、键盘 focus 可见性、390/1366 宽度、`prefers-reduced-motion` 下动画实际停止且内容不消失。
- 截图保存在 `tools/shots/`（临时验收产物，不纳入版本控制）。

## 不做

- 不改路由、数据结构、工具/游戏玩法逻辑或文案信息架构。
- 不引入外部字体/CDN、不新增运行时依赖；不删除任何既有功能。
