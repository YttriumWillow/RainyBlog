---
title: 用 Astro 搭一个静态博客
date: 2026-11-20
category: 技术
tags: [Astro, 博客, 前端]
description: 静态博客的好处是省心，代价是发布链路要自己接好。
---

这个博客最后选了 Astro。原因不复杂：文章是 Markdown，站点是静态 HTML，中间不需要数据库，也不需要一台常驻的应用服务器。

## 静态站的好与坏

好处很直接：

- 访问快，nginx 直接发文件，没有服务端渲染的开销；
- 便宜，一台 2 核 4G 的小机器足够；
- 安全，没有后台就没有可攻击的入口（除了写作后台那一小块）。

代价是发布链路要自己接。文章写完之后，得有人把它编译成 HTML 再放到服务器上。这个“有人”通常是 CI。

## 内容管线

Astro 的内容集合负责校验 frontmatter，Markdown 管线负责渲染。我额外接了两个插件：<kbd>remark-math</kbd> 负责识别 <code>$...$</code> 和 <code>$$...$$</code>，<kbd>rehype-katex</kbd> 负责把它们画成公式。原始 HTML 标签不需要额外配置，默认就支持。

```js
import { unified } from '@astrojs/markdown-remark';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';

export default defineConfig({
  markdown: {
    processor: unified({
      remarkPlugins: [remarkMath],
      rehypePlugins: [rehypeKatex],
    }),
  },
});
```

<div class="callout">
  <strong>注意：</strong>Astro 7 默认换成了 Sätteri 处理器，它不跑 remark/rehype 插件。要用公式插件，得显式切回 <code>unified</code>。
</div>

## 写作时能用到的 HTML 标签

Markdown 覆盖不到的地方，可以直接写 HTML：

<details>
  <summary>点开看看折叠内容</summary>

  这里是一段默认收起的补充说明，适合放剧透、答案或者长脚注。

</details>

<figure>
  <blockquote>
    好的工具应该让人忘记它的存在。
  </blockquote>
  <figcaption>一句我很喜欢的话</figcaption>
</figure>

键盘按键用 <kbd>Ctrl</kbd> + <kbd>K</kbd> 表示，重点可以用 <mark>高亮</mark> 标出来。

| 方案 | 发布方式 | 维护成本 |
| --- | --- | --- |
| 静态站 | 推送后自动构建 | 低 |
| 动态站 | 后台点发布 | 中 |

## 部署

构建产物是一个 `dist` 目录，rsync 到服务器的 nginx 根目录就行。HTTPS 用 certbot 签一张 Let's Encrypt 证书，三个月续一次，写进定时任务。

整个流程里最需要想清楚的是“我不在电脑前的时候怎么发文章”。我的答案是加一个网页后台，浏览器登录就能写，手机上也能用。
