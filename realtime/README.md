# 原点 · 对战房间服务

穿格的联机对战后端。一个房间两个人，谁先解出同一张随机棋盘谁赢，三局两胜。

跑在 Cloudflare Workers 上，房间用 Durable Objects 实现。**免费额度就够用**，不用买服务器。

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

## 自己改的时候注意

- 房间码去掉了 `0 O 1 I L`，因为口头念和手抄都容易错；
- `MAX_PLAYERS` 写死 2，改成 3 以上要一起改前端计分板；
- 一次提交最多判 3000 个点，CPU 时间在免费额度内很宽裕，但别加更重的判定；
- 跨域白名单在 `wrangler.toml` 的 `ALLOWED_ORIGIN`，逗号分隔，改完要重新 deploy。

## 想搬到自己的服务器

这份代码不是 Cloudflare 专属逻辑，`Room` 里做的就是「收消息、改状态、广播」。换成 Node 的 `ws` 大约要动两处：`ctx.acceptWebSocket` 换成 `ws.on('connection')`，`ctx.storage` 换成你自己选的持久化。判定引擎（`judge.js` / `levels.js` / `expr.js`）一行都不用改，它们是纯函数。
