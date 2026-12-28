/**
 * 把 Markdown 正文渲染成 HTML（请求时执行）。
 *
 * 复用 Astro 自己的渲染管线：同一个处理器（markdown.ts），
 * 再用它创建一次渲染器。之后每次请求只是调一次 render()。
 *
 * 渲染器做成模块级单例：它第一次创建时要加载 Shiki 和两套主题，
 * 比较慢；进程活着的期间只需要创建一次。服务启动后可以调 warmupRenderer()
 * 提前建好，免得第一个访客等。
 */
import { pathToFileURL } from 'node:url';
import type { MarkdownHeading, MarkdownRenderer } from '@astrojs/markdown-remark';
import { markdownProcessor, runtimeMarkdownOptions } from './markdown';
import type { Post } from './posts';

export interface RenderedPost {
  html: string;
  /** 目录（目录组件用）：depth / slug / text */
  headings: MarkdownHeading[];
}

let renderer: Promise<MarkdownRenderer> | null = null;

function getRenderer(): Promise<MarkdownRenderer> {
  // ??= ：只有第一次才会真的去创建；创建失败时把 renderer 清掉，下次还能重试
  renderer ??= markdownProcessor.createRenderer(runtimeMarkdownOptions).catch((error) => {
    renderer = null;
    throw error;
  });
  return renderer;
}

/** 渲染缓存：键里带 mtime 和大小，文件一改自然失效 */
const cache = new Map<string, RenderedPost>();
const MAX_CACHED = 200;

/** 渲染一段 Markdown（后台预览也走这里，保证和文章页一模一样） */
export async function renderMarkdown(
  body: string,
  options: { fileURL?: URL; frontmatter?: Record<string, unknown> } = {},
): Promise<RenderedPost> {
  const { code, metadata } = await (await getRenderer()).render(body, options);
  return { html: code, headings: metadata.headings };
}

export async function renderPost(post: Post): Promise<RenderedPost> {
  const key = `${post.id}:${post.sourceHash ?? post.mtimeMs}:${post.size}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const rendered = await renderMarkdown(post.body, {
    fileURL: pathToFileURL(post.filePath),
    frontmatter: post.data as unknown as Record<string, unknown>,
  });
  cache.set(key, rendered);
  // Map 按插入顺序迭代，所以第一个键就是最久没更新的那条：超出上限就淘汰它
  if (cache.size > MAX_CACHED) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  return rendered;
}

/** 提前把渲染器建好（进程启动后调用一次） */
export async function warmupRenderer(): Promise<void> {
  await getRenderer();
}
