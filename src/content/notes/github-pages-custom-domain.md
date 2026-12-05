---
title: 把域名指到 GitHub Pages 的完整流程
date: 2025-12-05
tag: 部署
summary: 从拿到一个免费子域，到 HTTPS 生效，中间要注意的四件事。
---

免费子域满天飞，但真正能挂上 GitHub Pages 并且拿到 HTTPS 的不多。这里是完整流程。

## 一、先在仓库里放 CNAME

在 `public/` 下放一个 `CNAME` 文件（构建后会到站点根目录），内容只有一行，不要有域名以外的字：

```
yuandian-ovo.ccwu.cc
```

**没有这个文件**，GitHub Pages 每次部署都会把自定义域名重置掉。

## 二、DNS 加一条 CNAME 记录

在域名面板里给子域加：

| 类型 | 主机记录 | 记录值 |
|---|---|---|
| CNAME | `@` 或子域前缀 | `用户名.github.io` |

注意记录值**不要带协议、不要带路径、末尾不要加点**。

如果面板不支持 CNAME 展平（CNAME flattening），根域用 CNAME 可能被拒，那就改成四条 A 记录：

```
185.199.108.153
185.199.109.153
185.199.110.153
185.199.111.153
```

## 三、等 DNS 生效

用命令行查权威服务器，比查公共 DNS 准：

```bash
nslookup -type=CNAME yuandian-ovo.ccwu.cc a.nic.dnshe.org
```

公共 DNS 有缓存，刚加完记录查不到不代表加错了。

## 四、开 Enforce HTTPS

Pages 设置页勾上 Enforce HTTPS。证书签发通常几分钟，但**最长可能要 24 小时**。
在证书就绪之前，那个勾选框是灰的——这不是出错，等就行。

---

## 常见坑

- **CNAME 文件被 Jekyll 吃掉**：如果用 GitHub 默认的 Jekyll 构建，根目录加个 `.nojekyll` 空文件更稳。用 Actions 部署则不受影响。
- **仓库名不是 `用户名.github.io`**：那站点就在 `用户名.github.io/仓库名/` 下，Astro 的 `site` 和 `base` 都要改。
- **改完域名忘了改 `astro.config.mjs` 的 `site`**：`sitemap` 和 `canonical` 会指错，搜索引擎收录会出问题。
