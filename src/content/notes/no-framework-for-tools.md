---
title: 为什么我不用框架写工具页
date: 2025-11-18
tag: 前端
summary: 一个格式化 JSON 的工具，不值得让用户先下载 200KB 的运行时。
---

每次想给一个「就一个小功能」的页面套框架，最后都会变成这样：

```js
// 你只想 format 一下 JSON
import { createApp, defineComponent, computed, ref, onMounted } from 'vue';
```

然后打包出来 87KB gzip。用户点开一个「格式化 JSON」的链接，先等半秒下载框架，才看见输入框。

## 工具页其实很简单

工具页的交互模型几乎是固定的：

1. 一个输入框
2. 一个触发按钮（或者干脆实时触发）
3. 一个输出框

三个 `document.getElementById` 就完了。不需要响应式系统，不需要状态管理，不需要路由。

```js
const input = document.getElementById('in');
const output = document.getElementById('out');

input.addEventListener('input', () => {
  try {
    output.textContent = JSON.stringify(JSON.parse(input.value), null, 2);
  } catch (e) {
    output.textContent = e.message;
  }
});
```

这段代码在任何浏览器里都能跑，十年后也是。

## 那什么时候该用框架

内容多的站、要复用的组件、多人协作、需要 SSR——这些场景框架确实省事。但「一个输入框加一个输出框」不属于这些场景。

我的判断标准很简单：**如果这个页面的 JS 加起来不到 300 行，就别上框架。**
