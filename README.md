# Rainy Blog

一个以书架为首页的个人博客。每篇文章都是一本书，按分类自动摆放。使用 Astro 服务端渲染、Three.js 和 Markdown。支持数学公式、代码折叠、提示块、图片画廊与独立写作后台。

**v0.2.0** 加入浏览器恢复、独立改稿、定时发布、版本对比、画廊与陈列历史、整站内容备份、双向同步和全文搜索分页。

仓库仅含引擎、字体、测试和工具。新站从空书架开始。正式内容建议存放在单独的 `CONTENT_DIR` 中，更新应用时继续使用原内容目录。

## 快速开始

使用 Node.js 22.23.4 或更高的兼容版本。先安装依赖，复制 `.env.example` 到 `.env`，再创建目录。初始化不会覆盖任何文章。

```sh
npm ci
cp .env.example .env
npm run init:content
npm run dev
```

在 PowerShell 中用 `Copy-Item .env.example .env` 复制配置。默认本机站点为 [localhost:4321](http://localhost:4321/)。如只想体验，将 `npm run dev` 改为 `npm run preview:rainy`，在 [临时预览](http://127.0.0.1:4392/) 中浏览示例。该模式关闭后台，退出后临时内容不保留。

写作前在 `.env` 设置 `ADMIN_USER`、`ADMIN_PASSWORD_HASH` 和随机的 `SESSION_SECRET`（至少 32 个字符）。用 `node scripts/hash-password.mjs "<密码>"` 生成密码哈希，注意避免在共享终端历史中留下密码。可用 `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"` 生成会话密钥。打开 [写作后台](http://localhost:4321/admin/) 新建文章。

生产环境构建前设置正式 `SITE_URL`，运行时向服务进程传入同一站点地址、`CONTENT_DIR`、登录配置和 `COOKIE_SECURE=1`。运行 `npm run build` 和 `npm run start`，通过反向代理将 HTTPS 请求交给 Node。只读站点可以设置 `ADMIN_ENABLED=0`。服务进程需要对内容目录有读写权限。不要把内容目录、备份目录或 `.env` 映射为静态资源。

## 写作与发布

可以用后台或直接在 `CONTENT_DIR/posts/` 编辑 Markdown。文章文件名就是文章 ID，建议使用小写英文字母、数字、下划线和连字符，保留 `new` 给新建页面。为便于在 Linux 和 Windows 之间同步，请避开 `con`、`aux` 等设备名和仅有大小写差异的重名文件。以下示例使用独立头图和书封。

```markdown
---
title: 一场雨
date: 2026-12-04
category: 随笔
tags: [生活, 阅读]
description: 雨天的几段笔记
draft: true
visibility: public
hero: /images/rain.jpg
heroFocus: 35
cover: /images/book.jpg
---

正文。行内公式 `$a^2+b^2=c^2$`，块级公式用 `$$ ... $$`。
```

- **浏览器备份**在输入停止约半秒后保存到当前浏览器，保留 7 天，恢复前点击「查看差异」，可在本机核对字段和正文。若当前表单已有改动，恢复前会另存一份。关闭浏览器存储会停用这项功能。共享设备上请手动丢弃不需要的备份。
- **存为草稿**在已发布文章上创建独立改稿，正式版继续可读。点击「下架」才会主动撤回原文。编辑页可以撤销改稿或预约，撤销前自动保存快照。
- **定时发布**使用北京时间（UTC+8）。后台可精确到分钟，也可在文件中指定 `publishAt: 2027-04-12T08:30:00+08:00`。单独填写未来日期会在当天零点生效。`draft: true` 始终优先。到时后的首次读取自动应用预约改稿，无需定时进程。外部改动与预约冲突时保留正式版，在后台核对后手动合并。
- **可见性**可选 `public`（公开）、`unlisted`（任何知道链接的人可读，不列入书架、搜索、归档、订阅或站点地图）、`private`（仅后台）。上传图片仍可通过原始链接访问。
- **编辑冲突**会保留提交内容并展示服务器版本。比较并确认后再保存。每篇保留 30 份 Markdown 快照。正式文件、独立改稿和快照可任选两份逐行对比。发生冲突时，也可以直接核对服务器版本与本次输入。画廊和书架分别有历史记录，恢复前保留当前配置。
- **全文搜索**按标题、分类、标签、摘要和正文匹配，支持代码关键词，每页 30 篇。可分享搜索页链接。

## 阅读排版

后台的文章头图可从画廊选图、上传或填写站内路径及 HTTPS 地址。抽书时，头图位于简介上方。阅读时，头图位于标题和摘要后方。手写 Markdown 时 `heroFocus` 为 0 到 100，默认居中。

代码块展示语言和行数。超过 24 行默认折叠，复制时始终取得整段源码。引用首行写 `> [!IMPORTANT]`，下一行继续用 `>` 写正文。另支持 `NOTE`、`TIP`、`WARNING` 和 `CAUTION`。

文章开头的「分享」优先使用系统面板，浏览器不支持时复制链接。登录后会显示「编辑」。标题和书脊使用思源宋体，正文使用思源黑体，代码依次尝试 Cascadia、Fira Code 和 JetBrains Mono。字体来自 [Adobe 思源宋体](https://github.com/adobe-fonts/source-han-serif)、[Adobe 思源黑体](https://github.com/adobe-fonts/source-han-sans) 和 [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono)。许可证位于 `public/fonts/`。如需重新分包，安装 `fonttools[woff]`，将 `SourceHanSerifCN-VF.ttf` 和 `SourceHanSansCN-VF.ttf` 放到同一目录，运行 `python scripts/subset-fonts.py <字体目录>`。

## 使用书架

发布后，每篇文章按 `category` 自动上架。同一分类每格最多五本，六本会均分成两格。新分类有第一篇公开文章时出现，最后一篇移走或改为草稿后消失。目录与书架共用文章 ID，改分类会保留单本装帧。

| 操作 | 方法 |
| --- | --- |
| 按方位换格 | 拖动画面、触屏滑动或按 ↑ ↓ ← →。边缘处停止，末层只有一格时从上方两列都能进入 |
| 依次浏览 | 用滚轮或触控板滚动，沿 S 形路线逐格浏览 |
| 找书 | 点右上角输入框或按 `/` 浏览本分类书目。可以组合输入标题、分类和标签 |
| 取书和放回 | 点书脊或按 Tab 选书，按 Enter 阅读。点空白处或按 Esc 放回 |
| 返回原位 | 取书后复制定位链接，或在文章页点「回到书架」 |
| 直接看新文章 | 点右下角「最近更新」 |

左下角开关可切换立体和正视，两种模式共用整面书架。点书、搜索结果、格子序号和分类时，镜头沿直线移向目标。点「最近更新」直接到达书架下方。系统偏好减少动态效果时会跳过镜头动画并默认使用正视图，设备不支持 WebGL 时也会自动切到正视。禁用脚本时，每本书仍是可直接访问的文章链接。

书架、画廊、归档、关于和文章之间支持动态切页。切出书架会释放三维场景，浏览器后退可以恢复原来的书格和归档筛选。搜索、登录和后台表单保留整页导航。

### 管理陈列

1. 登录 `/shelf-admin/`，也可以从文章列表点「调书架」直接选中一本书。
2. 用分类旁的箭头调整分类顺序。每个分类可选最新在前、按标题、长文在前，之后新文自动按规则插入。拖动目录或书脊会改为手动排序，新文章接在已有顺序后面。手机可用前移和后移。
3. 选择书脊调整摆放、尺寸和纸色。每格可自动布置、指定摆件和左右位置，或明确留空。点「立体预览」可在保存前检查效果。
4. 用撤销、重做或恢复默认调整预览，点「保存陈列」或按 Ctrl / Cmd + S 后首页下一次请求生效。调整陈列不会重写 Markdown。

陈列默认写入 `CONTENT_DIR/shelf-display.json`，未配置内容目录时写入 `src/data/shelf-display.json`。旧编排优先读 `CONTENT_DIR/shelf-layout.json`，缺省时读 `src/data/shelf-layout.json`。单本设置优先级从高到低为后台陈列、文章 `book` 字段、旧编排和自动生成值。可通过 `BLOG_SHELF_DISPLAY` 和 `BLOG_SHELF_LAYOUT` 分别指定文件路径。发布脚本只同步内容目录下的同名文件，缺少文件时会保留远端已有设置。

同向倾斜的书沿长边依次靠紧。整组优先借用隔板或足够高的直立书，缺少支点时才在外侧加镂空倒 T 形书立。相向倾斜的两组共用一个书立。

## 精选画廊与书封

1. 在 `/admin/gallery/` 拖入图片、批量选择本地文件，或从「已上传」中复用已有图片。支持 JPG、PNG、WebP、GIF 和 AVIF，单张最多 8 MB、6400 万像素。
2. 在「本批分类」填入新分类或选已有分类，上传后也可单独改每张图片的分类、标题和说明。勾选「精选」，用前移、后移或置顶调整顺序。点「保存画廊」或按 Ctrl / Cmd + S 后，`/gallery/` 展示勾选项，首页「最近更新」下方展示前三幅。点缩略图查看大图，按 ← → 或在手机上滑动切换，Esc 关闭。
3. 进入 `/shelf-admin/` 点书脊，手机上可点「装帧」。用「选择封面」从画廊、已上传文件或本机选图，也可填写以 `/` 开头的本站路径或 HTTPS 图片地址。拖动封面预览调整取景，或选「完整留白」保留全图。选择「原图」「淡彩」或「墨印」后可以切换预览底色，保存的风格会自动适配明暗主题。点「用作封面」，最后保存陈列。
4. 单本封面可独立恢复默认。手写 Markdown 时也可在文章顶层 frontmatter 填写 `cover: /images/cover.jpg`。后台选图优先于该字段，图片不可用时自动回到山水线稿。

上传立即写入 `uploads/`，画廊列表保存在 `gallery.json`，书封记录在 `shelf-display.json`。未设 `CONTENT_DIR` 时两份配置位于 `src/data/`。上传原图可通过直接链接访问，取消精选或移出画廊只改变展示，已使用该图的封面和文章会保留。单独上传的书封不会自动加入画廊。带自定义导航的 `site.json` 可按需加入 `/gallery/` 链接。

画廊按分类自动拼图。旧图片归入「未分类」。可选的[克利夫兰艺术博物馆开放馆藏](https://www.clevelandart.org/open-access)使用 CC0 图片，来源记录在 `src/lib/gallery-credits.json`，实际图片由内容目录提供。

## 备份、恢复和迁移

打开 `/admin/data/` 下载 `.rainy.gz`，也可在终端操作。

```sh
npm run backup -- my-site.rainy.gz
npm run backup -- --restore my-site.rainy.gz
npm run backup -- --restore my-site.rainy.gz --apply
```

恢复默认合并同名文件，保留其他内容。需要精确回到目标状态时先用 `--replace` 预览移除项，确认后再加 `--apply`。写入前会生成回退点，已保存的回退点可从后台下载。只导入可信来源，备份包含私密正文、历史版本和回收站，未经加密。请另存一份到独立存储。

| 内容目录中的路径 | 用途 |
| --- | --- |
| `posts/`、`working/` | 正式 Markdown、新文草稿和已发布文章的工作副本 |
| `uploads/`、`uploads/previews/`、`artwork/` | 原图、预览和可选馆藏 |
| `site.json`、`featured.json` | 可选站点和精选配置 |
| `gallery.json`、`shelf-display.json`、`shelf-layout.json` | 画廊、陈列和旧书架编排 |
| `.history/` | 快照与回收站，纳入完整备份，不参与日常同步 |
| `.rainy-backups/`、`.rainy-sync/` | 本机回退点和同步基准，不再递归打包 |

在线打包与同步最多处理 48 MiB 原始内容、25,000 个文件。更大的站点请停写后单独备份整个内容目录。环境变量、账号密钥、引擎、浏览器备份不在内容包中，迁移时需要独立配置。旧版站点未设置 `CONTENT_DIR` 时，可先导出备份，再切换目录并导入。

## 两端同步与代码更新

两端都要安装 v0.2 及以上版本的应用和 Node，分别运行 `npm run init:content`。本机配置 `CONTENT_DIR`、`DEPLOY_HOST`、`DEPLOY_APP_DIR` 和 `DEPLOY_CONTENT_DIR`，后两项为服务器上的独立绝对路径。SSH 用户应与服务用户一致，并已信任服务器主机密钥。可选 `DEPLOY_USER`、`DEPLOY_PORT` 和 `DEPLOY_SERVICE`。

```sh
npm run sync
npm run sync -- --apply
npm run sync -- --cloud posts/notes.md --local gallery.json --apply
```

第一行核对本地和云端文件，只显示变化。第二行应用无冲突的双向变化。第三行示例保留云端的 `posts/notes.md` 和本地的 `gallery.json`，用于解决这两个路径的冲突。首次遇到同名不同内容、双方均修改、单侧删除时，默认停止。选择已经删除的一端将同步删除，先检查预览。每次实际写入前自动备份，两端核对一致后才更新同步基准。

- `npm run publish` 在本地快照后进行同样的双向同步。
- `npm run publish -- --dry-run` 只列本地发布计划。需要实际比对两端时使用 `npm run sync`。
- `npm run publish -- --code` 上传构建产物和包清单并重启已有的 systemd 服务。适合两端依赖一致的小更新。首次安装、依赖或同步脚本升级时应部署完整代码并在服务器重新执行 `npm ci` 和构建。
- `npm run publish -- --all` 先构建，再同步内容、更新构建产物并重启。内容发生冲突会停止。环境配置和凭据始终独立存放。

`npm test` 运行单元与集成测试。`npm run check` 检查类型。颜色和字体变量位于 `src/styles/global.css`，站点默认配置位于 `src/data/site.ts`，书架算法位于 `src/lib/archive-wall/`。
