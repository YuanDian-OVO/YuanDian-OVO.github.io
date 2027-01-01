# 原点 · 对战房间服务

原点游戏的联机房间服务，跑在 Cloudflare Workers 上，房间用 Durable Objects 实现。**免费额度就够用**，不用买服务器。

最早接的是穿格（一个房间两个人，谁先解出同一张随机棋盘谁赢，三局两胜）；下面的协议、部署和 `Room` 细节也都以它为例。同一个 Worker 现在还注册了步步为营、五子棋、暗箱交易、象棋、斗地主，以及将军棋 / 阿瓦隆用的 `PeerSignalRoom`。总览见主站 `README.md` 的「联机对战是怎么做的」。

## 为什么判定在服务端

穿格的判定就是「拿表达式扫 3000 个点，看有没有碰红格、漏绿格」。这个逻辑完全可以放浏览器里跑——单人模式就是这么做的。

但联机不行。判定在客户端，改个 `return true` 就能一直赢。所以：

- 客户端只上传一行**表达式字符串**（最多 120 字符），不上传任何判定结果；
- 服务端用站点自己的 `src/games/chuange/judge.js` 跑判定，把结论发回来；
- 棋盘快照里**不含标准答案 `expr`，也不含种子 `seed`**——`randomSpec(seed)` 是确定性函数，种子一旦泄露，反推答案只需要一行代码。

最后这条踩过坑：最初 `snapshot()` 把 `seed` 一起发出去了，等于把答案间接送给了客户端。

## 房间为什么用 Durable Object

一个房间 = 一个 `Room` 实例，天然串行。两个人同一毫秒提交，也是排队执行，不会出现「都判赢」的竞态，不用自己写锁。

状态存在 `ctx.storage` 里而不是内存，所以：

- 有人掉线重连回来，房间还在；
- Worker 被回收重启，房间还在；
- 人走光就 `deleteAll()`，不留垃圾。

免费计划只能建 **SQLite 版**的 Durable Object，`wrangler.toml` 里的迁移要写 `new_sqlite_classes`：

```toml
[[migrations]]
tag = "v1"
new_sqlite_classes = ["Room"]
```

## 本地开发

```bash
cd realtime
npm install
npm run dev          # http://127.0.0.1:8788
```

`.dev.vars` 里放本地变量（已被 `.gitignore` 排除）。里面有个 `TEST_SECRET`，是给端到端测试读本局种子的后门——**生产环境不要配这个名字**，没配的时候那个分支永远不会成立。

跑测试：

```bash
npm test             # 两个 WebSocket 客户端打完整一局，31 项断言
```

Windows 上如果 `wrangler dev` 起不来，先确认 `TMPDIR` / `TEMP` / `TMP` 都指向一个可写目录（miniflare 要在那儿建临时文件）。

## 部署

```bash
cd realtime
npx wrangler login   # 浏览器里点一下授权
npm run deploy       # 默认印出一个 https://yuandian-arena.<你的子域>.workers.dev
```

### 先把域名改掉：workers.dev 在国内用不了

`workers.dev` 这个域在国内 DNS 解析被污染——会解析到 Facebook、Twitter 的 IP，浏览器直接超时报错。不是慢，是打不开，只有挂梯子的人能联机。

解决办法不是换服务商，**Cloudflare 本身是通的，只是这个域名被墙**。给 Worker 挂一个自己的域名就行。`wrangler.toml` 里已经写好了：

```toml
routes = [
  { pattern = "arena.mathgeo.dpdns.org", custom_domain = true }
]
```

前提：这个域名整个托管在 Cloudflare（NS 指过去、状态是 active），Worker 会自动拿到证书。`mathgeo.dpdns.org` 是之前给几何助手申请的，已经 active，所以直接用它的子域。

**换成自己的域名**：在 Cloudflare 里添好 zone 并等到 active，把 `pattern` 改成你要的域名，重新 `npm run deploy`。第一次也可以直接用 API 绑（wrangler 之外的路子）：

```bash
PUT /client/v4/accounts/{account_id}/workers/domains
{ "zone_id": "...", "hostname": "arena.example.com",
  "service": "yuandian-arena", "environment": "production" }
```

**两个容易踩的地方**：

1. `routes` 必须写在 `[vars]` 表**之前**。TOML 里一旦开了表，后面的裸键就归属那张表——写在 `[vars]` 后面会被当成一个叫 `routes` 的环境变量发进去，wrangler 只警告不报错，绑不上域名。
2. 绑了 `routes` 之后 `workers.dev` 地址默认就**关掉**了（wrangler 会提示）。这是好事，别去开回来。

`yuandian-ovo.ccwu.cc` 现在挂在 DNSHE，不是 Cloudflare 的 zone。要用它的子域，得先把整个域名迁到 Cloudflare —— 那意味着 GitHub Pages 的 A/CNAME 记录也要跟着搬，先别动。

### 填进页面

把地址填进 `/games/chuange/arena/` 的「房间服务地址」输入框就行。

如果想让所有人都默认用你的服务，改 `src/pages/games/chuange/arena.astro` 里的：

```js
const DEFAULT_SERVER = 'https://arena.mathgeo.dpdns.org';
```

改了之后访客就不用自己填了。

## 消息协议

客户端 ↔ 服务端全部是 JSON，字段 `t` 是类型。

**客户端 → 服务端**

| `t` | 字段 | 说明 |
| --- | --- | --- |
| `ping` | — | 心跳，20 秒一次 |
| `name` | `name` | 改昵称，最多 16 字 |
| `submit` | `expr` | 提交表达式，最多 120 字 |
| `next` | — | 本局结束后的「下一局」，两人都点才开 |
| `rematch` | — | 整场结束后「再来一场」 |

**服务端 → 客户端**

| `t` | 说明 |
| --- | --- |
| `welcome` | 进房成功，带 `you.seat`（1 或 2）和房间码 |
| `state` | 房间全量快照，任何变化都会广播 |
| `verdict` | 一次提交的判定结果 |
| `error` | 操作被拒（房间满、已经解出过等） |
| `pong` | 心跳回执 |

`verdict.reason` 的取值：`ok` / `red` / `miss` / `syntax`。盘外与无定义的点不参与判定，只作为 `outsideCount` / `undefinedCount` 两个计数带回来，方便前端补一句「这些位置跳过了」。

## HTTP 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/health` | `{ok, service, protocol}` |
| `POST` | `/new` | 建房，返回 `{ok, code}` |
| `GET` | `/room/:code` | 房间快照（人不看棋盘，只看几个人、打到第几局） |
| `WS` | `/room/:code` | 进房 |

## 将军棋 · 房主直连试验版

主站入口：<https://yuandian-ovo.ccwu.cc/games/generals/>；独立试玩页：<https://arena.mathgeo.dpdns.org/generals>（早期试验版本，当前维护入口是主站）。这是「房主电脑当服务器，访客通过 WebRTC 直连房主」的**可玩 PC 试验版**，不是正式联网后端。

1. 房主用电脑浏览器打开试玩页，填写指挥官名并点「创建房间」，把邀请链接和 6 位房间码发给朋友。
2. 朋友在另一台电脑的浏览器里打开链接，填名加入房间；至少 2 人在座后由房主开始。
3. 对局里点选我方领地、再点相邻目标格，指令会进入队列，房主每 200ms 结算一拍。支持领地/城市增长、出兵相邻限制、主城陷落后的领地接管、胜负结算、房主重开、对局中聊天与中途加入观战。也可以全程用键盘操作，键位提示显示在棋盘下方。
4. 新加入者在当前对局只能观战，下一局会自动上场；对局中有人掉线会被移出本局，剩余玩家继续。

桌面操作按原版恢复：左键先点一格、再点相邻格出兵，按住 `Shift` 点击只选不出兵；`方向键` 或 `WASD` 直接出兵，`Shift` + 方向键 / WASD 只移动光标；`Q` 或 `空格` 跳回我方主城，`Esc` 取消选择（聊天输入框里则回到棋盘）。右键标记格子 10 秒（仅自己可见）；`Ctrl` + 滚轮缩放地图，放大后可按住拖动。`Z` 撤回队列里的最后一步，`Shift+Z` 清空未执行的队列，`T` 把焦点移到聊天输入框。在输入框里打字不会触发棋盘快捷键；来客的键盘指令同样发送给房主浏览器权威结算。

主站当前维护的规则引擎、棋盘绘制和客户端逻辑在 `../src/games/generals/`。房主浏览器持有完整棋盘，客户端只收到按各自视野裁过的 `view(pid)`；排队、撤回、清空都经房主校验后才执行。房主节拍由 Web Worker 独立计时，切去别的标签页不会降速；关闭或刷新房主页面仍会结束房间。独立试玩页模板、原始 CSS 和构建脚本仍保留在 `labs/generals/`（早期试验版本）；`npm run generals:build` 把它打包进 `src/generals-lab.html`，不要直接改生成文件。主站页面为 `../src/pages/games/generals.astro`，游戏厅入口由主站 `../src/games/registry.js` 注册，规则页在 `../src/pages/games/generals/rules.astro`。

`/peer/lab` 是更早的链路仪表页：两端连接后由房主每 200ms 发一帧 480 格模拟棋盘（约 4.8KB），页面展示帧率、RTT、抖动、丢帧和实际选中的 ICE 路径。它保留作网络诊断，不承载游戏规则。

### 目前的边界

- 只配了 STUN，没有 TURN。同一 Wi-Fi 或普通家庭网络较容易直连；受限网络协商失败或直连中断时，双方会请求切到 Worker WSS 中继，无需预设 TURN 凭据。本机或同机多浏览器的通过结果不代表跨公网穿透率。
- 房主浏览器是唯一权威：它负责全部规则与状态广播，客户端不篡改规则，但也没有防房主作弊的独立验证。`peer-room.js` 不保存棋盘、成绩或账号；访客回退到 Worker 中继时，游戏状态、操作和聊天会经过 Worker，Worker 可读取这些 JSON 消息。
- 只有短命房间，没有断线续玩：刷新房主页面需要重建房；对局中访客掉线会被移出当前局，不保留原座位。房间创建 3 小时后到期。
- 目前只面向桌面 Chromium / Edge 等支持 WebRTC DataChannel 的电脑浏览器，手机没有适配。实机回归覆盖 2 位对战玩家和 1 位中途观战者；引擎上限为 16 位玩家和 16 位观战者，尚未做满员实机验收。
- `/generals` 与 `/peer/lab` 的响应带 `noindex`，不进搜索索引。

### 接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/generals` | 将军棋独立试验版页面（HTML 打进 Worker） |
| `GET` | `/peer/lab` | 直连链路仪表页 |
| `GET` | `/peer/health` | `{ok, service: "yuandian-peer", protocol: 1}` |
| `POST` | `/peer/new` | 建房，返回 `{ok, code, hostKey, ttlHours}` |
| `WS` | `/peer/room/:code/ws?role=host&key=...` | 房主信令连接 |
| `WS` | `/peer/room/:code/ws?role=guest` | 访客信令连接 |

`PeerSignalRoom` 是 `wrangler.toml` 里独立的 Durable Object binding（`PEER_ROOMS`），迁移标签 `v4-peer`，不占原有棋类房间。它保存短命房间码和房主密钥、转发 SDP / ICE；正常情况游戏数据走 DataChannel，直连失败时只为对应访客转发不超过 96 KiB 的数据帧。

### 测试

```bash
npm run test:generals                         # 规则引擎单测（纯 Node，无需浏览器）
npm run test:generals:browser                 # Windows + Edge：三浏览器走线上信令，完整开一局
npm run generals:build                        # 改页面后重新生成 src/generals-lab.html
npm run test:peer                             # 对本地 dev；也可加网址，例如 https://arena.mathgeo.dpdns.org
npm run test:peer:browser                     # 两个独立 Edge 进程走线上信令并建立真实 DataChannel
```

`test/generals-e2e.mjs` 默认验线上主站 `/games/generals/`，结果、截图和逐屏布局报告写到 `test/shots/`（已被 git 忽略）。它使用三个独立 Edge 进程：建房/入座、聊天双向送达、真实画布出兵、第三人中途观战、房主结束并重开、局中掉线、键盘/鼠标操作、缩放和布局检查；还会由访客发起中继请求并验证房主与访客切换后聊天仍双向送达。它会把房主标签页切到后台，验证节拍和状态仍保持约 5 拍/秒。可用 `GENERALS_URL` 改测其他地址，用 `GENERALS_WIDTH` / `GENERALS_HEIGHT` 改视口。最近一次本地 1440×1100 全流程通过，三浏览器控制台无错误。

本地中继回归：启动主站静态服务 `5180` 和 `cd realtime && npm run dev`（Worker 默认 `8788`）后运行：

```bash
GENERALS_URL='http://127.0.0.1:5180/games/generals/?signal=http%3A%2F%2F127.0.0.1%3A8788' npm run test:generals:browser
```

主站页面延续原版桌面门槛：可用宽度小于 1100px 时提示使用电脑；当前没有手机对局模式。

`test/peer-signal.mjs` 检查建房、错误密钥、重复房主、SDP 定向转发、多访客上下线。`test/peer-webrtc-browser.mjs` 是 Windows 专用，需要 Microsoft Edge，覆盖桌面宽度布局、真实帧数、RTT/抖动、丢帧和路径报告。同机实测：5 fps、4.78KB/帧、无丢帧，ICE 选中 UDP 本机候选直连；它不代表公网可达率。

## 自己改的时候注意

- 房间码去掉了 `0 O 1 I L`，因为口头念和手抄都容易错；
- `MAX_PLAYERS` 写死 2，改成 3 以上要一起改前端计分板；
- 一次提交最多判 3000 个点，CPU 时间在免费额度内很宽裕，但别加更重的判定；
- 跨域白名单在 `wrangler.toml` 的 `ALLOWED_ORIGIN`，逗号分隔，改完要重新 deploy。

## 想搬到自己的服务器

这份代码不是 Cloudflare 专属逻辑，`Room` 里做的就是「收消息、改状态、广播」。换成 Node 的 `ws` 大约要动两处：`ctx.acceptWebSocket` 换成 `ws.on('connection')`，`ctx.storage` 换成你自己选的持久化。判定引擎（`judge.js` / `levels.js` / `expr.js`）一行都不用改，它们是纯函数。
