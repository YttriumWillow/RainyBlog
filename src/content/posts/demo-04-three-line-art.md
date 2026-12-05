---
title: Three.js 线稿渲染小记
date: 2026-11-12
category: 技术
tags: [Three.js, WebGL, 图形学]
description: 只用线条画一个立体书架：粗线、遮挡、拾取，以及怎么退回到 2D。
---

这个博客的主页是一座线稿书架：线条是主角，颜色几乎没有。把它做成立体的，绕不开几个问题。

## 线宽

WebGL 的原生线段 `gl.LINES` 只能画 1 像素宽，在高分屏上细得几乎看不见。Three.js 提供了 `LineSegments2` 和 `LineMaterial`，它在屏幕空间里把线段展开成四边形，线宽以像素为单位：

```js
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';

const material = new LineMaterial({
  color: 0x1c1b19,
  linewidth: 1.4, // 像素
});
material.resolution.set(width, height);
```

窗口尺寸变化时记得更新 `resolution`，否则线宽会跟着画布缩放。

## 遮挡

线稿最容易糊成一团：后面的线透过前面的物体全画出来。解决办法是给每个立方体加一层只写深度、不写颜色的面：

```js
const occluder = new MeshBasicMaterial({ colorWrite: false });
```

面把深度缓冲区占住，后面的线段自然被裁掉，而画面上什么都不画。这样既不需要给面填色，主题切换时也不用同步材质颜色。

## 透视

相机用小视场角，透视很弱，接近轴测图：

$$
d = \frac{H / 2}{\tan(\mathrm{fov} / 2)}
$$

其中 $H$ 是要放进画面的高度，$d$ 是相机到物体的距离。视场角取 $20^\circ \sim 28^\circ$ 时，立体感还在，但平行线不会明显汇聚。

## 拾取

悬停检测用射线和那层“看不见的面”求交，命中的面记录了它属于哪本书。移动端没有悬停，直接点选即可。

## 回退

不是每台设备都有可用的 WebGL。创建渲染器失败、上下文丢失、或者 `prefers-reduced-motion` 打开时，就退回 SVG 画出的正视线稿。两者共用同一份布局数据，所以书的位置、尺寸完全一致，只是少了纵深和转动。
