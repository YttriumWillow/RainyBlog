# NewBlog

一座线稿书架式的个人博客：每篇文章是书架上的一本书，分门别类放在不同的格子里。

- **站点**：Astro 静态站，Markdown 写作，支持 LaTeX 公式和原始 HTML 标签
- **主页**：Three.js 画的立体线稿书架，占满标题栏以外的整屏；固定倾斜视角，可拖动平移、松手自动对准格子、点击把书抽出来；书架墙首尾相接，可以无限宽；WebGL 不可用时回退到静态 2D 线稿
- **写作后台**：`/admin/`，Sveltia CMS，手机或电脑的浏览器登录 GitHub 就能写文章、传图、发布
- **部署**：GitHub Actions 构建后通过 SSH 推到自己的服务器，nginx 提供静态文件

## 本地运行

需要 Node 22.23 以上。

```bash
npm install
npm run dev        # http://localhost:4321
npm run build      # 产物在 dist/，并生成搜索索引
npm run preview    # 预览构建结果
npm run check      # 类型检查
```

## 目录

```
src/
  content/posts/     文章（Markdown + frontmatter）
  data/site.ts       站名、导航、作者、社交链接
  data/shelf.ts      书架布局与外观：格子排布、书、小物件、视角
  data/shelf-layout.json  书架管理界面写下的编排（哪本书在哪一格、什么顺序、多大、怎么摆）
  data/cms.ts        写作后台连接的仓库
  lib/shelf/         书架模型：布局算法、2D（SVG）、3D（Three.js）、小物件
  lib/shelf/editor.ts  书架管理界面的交互
  pages/             页面：主页、文章、归档、分类、标签、搜索、RSS、后台配置
  styles/            设计系统：颜色、字体、线条、组件
deploy/
  nginx.conf         nginx 配置
  auth/              写作后台的 OAuth 中转服务
.github/workflows/deploy.yml   自动部署
```

## 写文章

在 `src/content/posts/` 新建 `.md` 文件（或直接在后台写）：

```markdown
---
title: 标题
date: 2026-12-04
category: 技术
tags: [标签一, 标签二]
description: 一句话摘要，显示在书架的信息卡和列表里。
draft: false
---

正文。
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `title` | 是 | 标题，也是书脊上的字 |
| `date` | 是 | `YYYY-MM-DD` |
| `category` | 是 | 分类，对应书架上的一格；没有对应格子的分类归到"其他" |
| `tags` | 否 | 标签 |
| `description` | 否 | 摘要 |
| `draft` | 否 | `true` 时不发布 |
| `book` | 否 | 手动指定书的样子：`{ height: 0~1, thickness: 0.4~4, flat: true, lean: true }`，见下文"自定义书架" |

正文里可以写：

- 行内公式 `$a^2 + b^2 = c^2$`，块级公式用 `$$ ... $$`（KaTeX 渲染）
- 原始 HTML 标签：`figure` / `figcaption`、`details` / `summary`、`kbd`、`mark`、`div.callout`、表格等
- 代码块（Shiki 高亮，浅色和深色两套配色）

## 书架

书架的布局在 `src/data/shelf.ts`：

- 每一行有若干格子，每格放一个分类；右侧通高的一格留给盆栽
- **格子的宽度由文章数量决定**（在 `min` ~ `max` 之间），所以书架会随文章数量一起长大
- 隔板和竖隔板自动生成；某格文章太多时先压缩书的厚度，再放不下就只显示一部分（完整列表在分类页）
- 留白处会自动放小物件（书堆、地球仪、座钟、杯子等），同一种不会重复
- 内容区两侧各接一串空架子（`emptyBay`），整面墙首尾相接：平移到头会回到另一头，所以书架是无限宽的；接缝处不放竖隔板、横隔板连成一整块，看不出边界

想加一个分类：在某一行加一个格子 `{ id, category, min, max }`，文章的 `category` 写这个名字即可。

主页的浏览方式：

- 书架占满标题栏以外的整屏；首页不显示页脚，链接（RSS、写作后台）和 3D / 2D 切换叠在书架底部
- 3D 视角固定为从左前方俯视的倾斜角（`tilt`），不能自由旋转；`viewHeight` 决定书放大多少
- 拖动平移；右下角的方向按钮（鼠标靠近才出现，触屏常驻）或键盘方向键逐格移动，`Home` 回到书架中央
- **自动定位**：拖动时聚焦跟着画面中心走（只换颜色，不改缩放）；一松手就对准最近的格子并放大，其余格子虚化。点一本书也会自动定位到它所在的格子
- 点格子的空处或它的分类标签，同样会定位到那一格；已经停在这一格时再点标签，才进入分类页
- **滚轮缩放**：上下滚动改变放大倍数，拉远可以看书架总览（虚化随之取消），`Home` 复位
- 点击一本书把它抽出来，同时周围的书起一阵波浪；再点一次或点"阅读全文"进入文章

## 书架管理界面

地址是 `/shelf-admin/`（首页底栏和页脚都有链接）。不用碰任何参数，直接在图上摆：

- **点一本书**：右侧出现它的属性——所在格子、高度、厚度、摆法（直立 / 斜靠 / 平放）、书脊装饰线。拖滑块时图上实时预览
- **拖到另一本书上**：两本书交换位置（同一格内换顺序，或跨格对调）
- **拖到格子的空处**：把这本书搬到那一格的最后
- **"书架结构"页签**：重新设计书架本身——加行、删行、改行高；加格、删格、设每一格绑定的分类（或改成固定摆件）、宽度范围、哪一格兜底；右侧通高格的宽度和摆件；斜隔板；留白处和空架子上摆的小物件；两侧空架子的宽度和格数
- **保存到 GitHub**：把编排写进 `src/data/shelf-layout.json` 并提交，随后自动部署。保存需要 GitHub 令牌（和写作后台用的是同一个：Fine-grained token，只勾这个仓库，Contents 设为 Read and write），填一次就会记住在这台设备的浏览器里
- **还原**：放弃未保存的改动

新文章不用做任何事：它会按分类自动出现在对应的格子里（排在已编排的书之后），然后可以在这个界面里拖到别处。

界面上看到的就是主页上的书架——两边跑的是同一份布局代码，所以所见即所得。

`src/data/shelf-layout.json` 里的 `structure` 会盖掉 `src/data/shelf.ts` 里对应的默认值；想回到默认，把 `structure` 那一段删掉即可。分类名改了以后，写作后台的分类下拉框也会跟着变（它是从格子上的分类读出来的）。
- 3D / 2D 是同一个场景的两种视角，切换时相机从倾斜平滑转正；右下角可以手动切换，选择会记住，也可用 `?view=2d` / `?view=3d` 强制指定
- 无 WebGL、WebGL 上下文丢失、帧率过低时回退到静态 2D 线稿；不加载 JS 时页面也是完整的 2D 线稿，每本书都是真实的链接

## 自定义书架

书架的一切都在 `src/data/shelf.ts`，文件里每一项都有注释；改完 `npm run dev` 就能看到效果。

### 格子排布

- `rows`：书架有几行、每行有哪些格子。每格写 `category`（放哪个分类）或 `decor`（固定摆件），以及宽度范围 `min` / `max`
- 格子宽度由文章数量决定，夹在 `min` ~ `max` 之间；各行会自动补齐成等宽
- `niche`：右侧通高的一格；`slants`：斜隔板（`{ row, after, w }`）；`emptyBay`：内容区两侧留几格空架子，留得越多书架墙越宽
- 没有对应格子的分类会归到 `fallback: true` 的那一格

### 书

- 全局外观在 `book`：最薄 / 最厚、每多少字加厚 1 个单位、书高范围，以及斜靠 / 平放成摞 / 书脊装饰线的概率
- 单本书的摆放建议在书架管理界面里调（见上文），它写的是 `src/data/shelf-layout.json`；也可以在文章 frontmatter 里写 `book`，但编排文件里的优先
- 单本书可以在文章 frontmatter 里写（写作后台里"书架上的样子"那个折叠栏也是它）：

  ```yaml
  book:
    height: 0.8     # 书高占格子净高的比例，0 ~ 1
    thickness: 3    # 书脊厚度，0.4 ~ 4
    flat: true      # 平放
    lean: true      # 斜靠
  ```

  只有写成 `true` 才会强制平放 / 斜靠；不写就按 `book` 里的概率随机摆。同一本书两个都写时以 `flat` 为准。

### 装饰物

- 固定摆件：给某一格写 `decor: 'lamp'`，或改 `niche.decor`（右侧通高格）
- `decor.fillers`：内容格子里书摆完之后，留白处会摆的小物件 —— 种类、占多宽、整座书架上最多出现几个
- `decor.idle`：两侧空架子上随机摆的小物件 —— 种类、每个空格子摆一件的概率（设成 `0` 就是纯空架子）
- 现有种类：`plant`（高盆栽）、`lamp`（台灯）、`frame`（画框）、`stack`（一摞书）、`smallplant`（小盆栽）、`clock`（座钟）、`cup`（马克杯）、`globe`（地球仪）、`bookend`（书立）
- 想要新的物件：在 `src/lib/shelf/decor.ts` 里照着现有的写一个函数，返回若干"零件"（`box` 立方体、`frustum` 圆台、`plane` 平面、`lines` 折线、`radial` 贴在圆柱侧面的线），登记到文件末尾的 `builders`，再把名字加进 `src/lib/shelf/types.ts` 的 `DecorKind` 就能用了

## 写作后台

后台地址是 `/admin/`。它直接读写仓库里的 Markdown 文件，保存即提交到 `main`，随后自动部署。

本地开发时用 `npm run dev`，然后打开 `http://localhost:4321/admin/`（`astro.config.mjs` 里有一个只在开发时生效的中间件把 `/admin/` 指向 `public/admin/index.html`；不带斜杠的 `/admin` 开发服务器会 404，写成 `/admin/index.html` 也可以）。

仓库名已经填在 `src/data/cms.ts`（`YttriumWillow/RainyBlog`），换仓库时改这里。登录有两种方式，任选其一。

### 方式一：访问令牌（最省事）

1. GitHub → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token
2. Repository access 选这个博客仓库；Permissions 里把 **Contents** 设为 Read and write
3. 打开 `/admin/`，点"使用访问令牌登录"，粘贴令牌

令牌保存在浏览器里，换设备需要重新粘贴一次。

### 方式二：GitHub 登录（需要多跑一个服务）

1. GitHub → Settings → Developer settings → OAuth Apps → New OAuth App
   - Homepage URL：`https://你的域名`
   - Authorization callback URL：`https://你的域名/callback`
2. 把 `deploy/auth/server.mjs` 放到服务器的 `/opt/blog-auth/`，`deploy/auth/blog-auth.service` 放到 `/etc/systemd/system/`
3. 写 `/etc/blog-auth.env`（权限 600）：

   ```
   GITHUB_CLIENT_ID=...
   GITHUB_CLIENT_SECRET=...
   SITE_ORIGIN=https://你的域名
   ```

4. 启动：`sudo systemctl daemon-reload && sudo systemctl enable --now blog-auth`

这个服务只监听本机 3001 端口，由 nginx 把 `/auth` 和 `/callback` 转发过去（见 `deploy/nginx.conf`）。

## 部署

1. 服务器（Ubuntu）安装 nginx；目录 `sudo mkdir -p /var/www/blog/releases`，并让部署用户可写
2. 把 `deploy/nginx.conf` 放到 `/etc/nginx/sites-available/blog.conf`，把 `blog.example.com` 换成你的域名，软链到 `sites-enabled/`，`sudo nginx -t && sudo systemctl reload nginx`
3. HTTPS：`sudo apt install certbot python3-certbot-nginx && sudo certbot --nginx -d 你的域名`
4. GitHub 仓库 → Settings → Secrets and variables → Actions：
   - Secrets：`DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_PORT`、`DEPLOY_KEY`（一对新生成的 SSH 私钥，公钥加到服务器部署用户的 `~/.ssh/authorized_keys`）
   - Variables：`SITE_URL`（例如 `https://你的域名`）
5. 推送到 `main`（或在 Actions 页面手动运行"部署"），约一分钟后上线

每次部署会生成 `/var/www/blog/releases/<commit>`，再把 `/var/www/blog/current` 软链过去，只保留最近 5 个版本，回滚时把软链指回旧版本即可。

## 自定义

- 颜色、字体、圆角等在 `src/styles/global.css` 顶部的变量里；深色模式是同一组变量的反相
- 站名、导航、作者在 `src/data/site.ts`
- 关于页是 `src/pages/about.astro`
- `src/content/posts/demo-*.md` 是示例文章，可以直接删掉
