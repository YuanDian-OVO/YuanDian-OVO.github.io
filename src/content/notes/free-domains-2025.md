---
title: 免费子域能活多久
date: 2025-10-30
tag: 域名
summary: 用了三年免费子域，换了两次。记一下哪些还活着，哪些已经没了。
---

Freenom 倒下之后，免费域名这块基本重新洗牌了。下面是 2025 年底还活着的几家。

## 还活着的

| 提供商 | 后缀 | 审核 | 备注 |
|---|---|---|---|
| is-a.dev | `.is-a.dev` | GitHub PR | 最稳，CNAME 可以接 Cloudflare |
| DNSHE | `.ccwu.cc` / `.us.kg` / `.dpdns.org` | 自助开通 | 能改 NS，到期时间很长 |
| js.org | `.js.org` | GitHub PR | 只给 JS 开源项目 |
| EU.org | `.eu.org` | 人工，很慢 | 免费且长期，但等了三个月 |

## 已经没了的

- **Freenom**：`.tk` / `.ml` / `.ga` / `.cf`，2023 年停止新注册，2024 年大量回收。
- **各种 `xxx.ml` 转售**：基本都是 Freenom 的二手货，跟着一起没了。

## 一条经验

免费子域的价值不在「免费」，在「能改 NS」。能改 NS 就能挂到 Cloudflare，
就等价于有一个正经域名的能力。不能改 NS 的，哪天提供商把你的 CNAME 清掉，你就只能干瞪眼。

所以选的时候先看这一条：**面板里有没有「Nameservers」这一栏。**
