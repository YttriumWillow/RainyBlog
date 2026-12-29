/**
 * Markdown 渲染选项 —— 全站唯一的一份。
 *
 * 为什么要有这个文件：
 * 改成按需渲染之后，文章正文不再由 Astro 在构建时渲染，而是我们在请求到来时
 * 自己渲染（见 render.ts）。两边如果各写一份插件列表，以后加一个插件只改一处，
 * 另一处就会漏掉，「构建时渲染的页面」和「请求时渲染的页面」就长得不一样了。
 * 所以这里把选项集中起来，astro.config.mjs 和 render.ts 都从这里读。
 *
 * 注意 unified() 的返回值是「处理器」而不是「渲染器」：
 * 真正的渲染器要再调一次 createRenderer() 才拿得到（render.ts 里就是这么做的）。
 */
import { unified, type AstroMarkdownOptions, type ShikiConfig } from '@astrojs/markdown-remark';
import rehypeKatex from 'rehype-katex';
import { remarkWiki } from './wiki';
import remarkMath from 'remark-math';
import type { Nodes as MdNode, Root as MdRoot } from 'mdast';
import type { Element, ElementContent, Root } from 'hast';

const alerts = { note: '备注', tip: '提示', important: '重要', warning: '警告', caution: '小心' };

/** 只识别引用开头的标记，保留强调、列表、公式和嵌套的代码。 */
export function remarkAlerts() {
  function visit(node: MdNode) {
    if (node.type === 'blockquote') {
      const first = node.children[0];
      const marker = first?.type === 'paragraph' ? first.children[0] : undefined;
      if (first?.type === 'paragraph' && marker?.type === 'text') {
        const match = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:\s+|$)/i.exec(marker.value);
        if (match) {
          const kind = match[1].toLowerCase() as keyof typeof alerts;
          marker.value = marker.value.slice(match[0].length);
          if (!marker.value) first.children.shift();
          if (first.children[0]?.type === 'break') first.children.shift();
          if (!first.children.length) node.children.shift();
          node.data = { ...node.data, hProperties: {
            className: ['markdown-alert', 'markdown-alert--' + kind],
          } };
          node.children.unshift({
            type: 'paragraph', data: { hProperties: { className: ['markdown-alert__title'] } },
            children: [{ type: 'text', value: alerts[kind] }],
          });
        }
      }
    }
    if ('children' in node) node.children.forEach(visit);
  }
  return (tree: MdRoot) => visit(tree);
}

const langNames: Record<string, string> = {
  cppcpp: 'C++', cpp: 'C++', cxx: 'C++', 'c++': 'C++', cs: 'C#',
  ts: 'TypeScript', typescript: 'TypeScript', js: 'JavaScript', javascript: 'JavaScript',
  py: 'Python', python: 'Python', bash: 'Bash', shell: 'Shell', sh: 'Shell',
  html: 'HTML', css: 'CSS', json: 'JSON', yaml: 'YAML', sql: 'SQL', plaintext: '纯文本', text: '纯文本', txt: '纯文本',
};

function span(className: string, value: string): Element {
  return { type: 'element', tagName: 'span', properties: { className: [className] },
    children: [{ type: 'text', value }] };
}

function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value;
  return node.type === 'element' ? node.children.map(textOf).join('') : '';
}

/** 保留围栏元信息，供高亮之后的 HTML 转换使用。 */
export function remarkCodeMetadata() {
  return (tree: MdRoot, file: { data: Record<string, unknown> }) => {
    const blocks: { lang: string; meta: string }[] = [];
    const visit = (node: MdNode) => {
      if (node.type === 'code') blocks.push({ lang: node.lang || '', meta: node.meta || '' });
      if ('children' in node) node.children.forEach(visit);
    };
    visit(tree);
    file.data.rainyCodeBlocks = blocks;
  };
}

function highlightedLines(meta: string): Set<number> {
  const result = new Set<number>();
  const match = /(?:^|\s)\{([\d,\s-]+)\}/.exec(meta);
  if (!match) return result;
  for (const part of match[1].split(',')) {
    const range = /^\s*(\d+)(?:\s*-\s*(\d+))?\s*$/.exec(part);
    if (!range) continue;
    const start = Number(range[1]), end = Number(range[2] || range[1]);
    for (let n = start; n <= end && n <= 10000; n++) if (n > 0) result.add(n);
  }
  return result;
}

/** 在高亮之后包裹原始 pre。长代码在服务器渲染时就收起，复制按钮独立于 summary。 */
export function rehypeCodeBlocks() {
  let index = 0;
  function walk(parent: Root | Element) {
    parent.children.forEach((node, i) => {
      if (node.type !== 'element') return;
      if (node.tagName !== 'pre') return walk(node);
      const code = node.children.find((child): child is Element => child.type === 'element' && child.tagName === 'code');
      if (!code) return;
      const lang = String(node.properties.dataLanguage || 'text').toLowerCase();
      const entry = blocks[index++];
      const meta = entry?.meta || '';
      const actualLang = entry?.lang.toLowerCase() || lang;
      const language = Object.hasOwn(langNames, lang) ? langNames[lang] : lang;
      const lines = textOf(code).replace(/\n$/, '').split('\n').length;
      const summary: Element = {
        type: 'element', tagName: 'summary', properties: { className: ['markdown-code__bar'] },
        children: [span('markdown-code__language', language), span('markdown-code__count', lines + ' 行')],
      };
      const details: Element = {
        type: 'element', tagName: 'details',
        properties: lines > 24 ? { 'data-code-long': 'true' } : { open: true },
        children: [summary, node],
      };
      const copy: Element = {
        type: 'element', tagName: 'button',
        properties: { type: 'button', className: ['markdown-code__copy'], 'data-copy-code': '', 'aria-label': '复制代码' },
        children: [{ type: 'text', value: '复制' }],
      };
      const wrap: Element = {
        type: 'element', tagName: 'button',
        properties: { type: 'button', 'data-wrap-code': '', 'aria-label': '自动换行', 'aria-pressed': 'false' },
        children: [{ type: 'text', value: '换行' }],
      };
      const actions: Element = {
        type: 'element', tagName: 'div', properties: { className: ['markdown-code__actions'] },
        children: [wrap, copy],
      };
      parent.children[i] = {
        type: 'element', tagName: 'div', properties: {
          className: ['markdown-code'],
          ...(highlightedLines(meta).size ? { 'data-highlight-lines': [...highlightedLines(meta)].join(',') } : {}),
          ...(actualLang === 'diff' ? { 'data-code-diff': '' } : {}),
          ...( /(?:^|\s)group=([\w-]+)/.exec(meta) ? {
            'data-code-group': /(?:^|\s)group=([\w-]+)/.exec(meta)![1],
            'data-code-title': /(?:^|\s)title="([^"]+)"/.exec(meta)?.[1] || language,
          } : {}),
          ...(actualLang === 'mermaid' ? { 'data-mermaid': '' } : {}),
        }, children: [details, actions],
      };
    });
    // 仅合并连续且显式声明相同分组的代码块。
    for (let i = 0; i < parent.children.length; i++) {
      const first = parent.children[i];
      if (first.type !== 'element' || !first.properties['data-code-group']) continue;
      const group = first.properties['data-code-group'];
      const members: Element[] = [first];
      let end = i + 1;
      while (end < parent.children.length) {
        let next = end;
        while (parent.children[next]?.type === 'text' && /^\s*$/.test((parent.children[next] as { value: string }).value)) next++;
        const candidate = parent.children[next];
        if (candidate?.type !== 'element' || candidate.properties['data-code-group'] !== group) break;
        members.push(candidate);
        end = next + 1;
      }
      if (members.length > 1) {
        parent.children.splice(i, end - i, {
          type: 'element', tagName: 'div', properties: { className: ['markdown-code-group'], 'data-code-tabs': '' }, children: members,
        });
      }
    }
  }
  let blocks: { lang: string; meta: string }[] = [];
  return (tree: Root, file: { data: Record<string, unknown> }) => {
    blocks = (file.data.rainyCodeBlocks || []) as typeof blocks;
    index = 0;
    walk(tree);
  };
}

/**
 * Astro 7 默认用 Sätteri 处理器，它不跑 remark/rehype 插件。
 * 公式和原始 HTML 都需要插件，所以显式切回 unified 处理器。
 * unified 默认已带 remark-gfm 与 rehype-raw，这里补充数学公式和阅读控件。
 */
export const markdownProcessor = unified({
  remarkPlugins: [remarkMath, remarkWiki, remarkAlerts, remarkCodeMetadata],
  rehypePlugins: [rehypeKatex, rehypeCodeBlocks],
});

/**
 * 代码高亮：浅色 / 深色两套主题，颜色走 CSS 变量。
 * 注意 shikiConfig 要放在 markdown 顶层，unified() 不接收这个选项。
 *
 * 补齐运行时需要的选项。旧文章中的 cppcpp 与 cxx 都按 C++ 高亮。
 */
export const shikiConfig = {
  langs: [],
  theme: 'github-dark',
  themes: { light: 'github-light', dark: 'github-dark' },
  wrap: false,
  transformers: [{
    name: 'rainy-paper-contrast',
    preprocess(_code, options) {
      // 两套主题原本共用注释灰。按书页底色分开设定，浅色也压深红、橙色关键字。
      options.colorReplacements = {
        'github-light': { '#6a737d': '#5C6870', '#e36209': '#AB4511', '#d73a49': '#B6303C' },
        'github-dark': { '#6a737d': '#9CA6AE' },
      };
    },
  }],
  langAlias: { cppcpp: 'cpp', cxx: 'cpp' },
} satisfies ShikiConfig;

/**
 * 运行时渲染时交给 createRenderer() 的「共享选项」。
 *
 * 对应 Astro 内部的那次调用：
 *   markdown.processor.createRenderer({ image, syntaxHighlight, shikiConfig, gfm, smartypants })
 * 四个值都取自 Astro 解析后的 config.markdown（Astro 的默认值就是
 * markdownConfigDefaults），所以这里照抄，保证两边输出逐字节一致。
 *
 * image 没传：它只影响「收集文章里的图片路径」，而现在的文章没有本地图片；
 * 真要传，就是 astro.config 里 image 那一段。
 */
// satisfies：让 TypeScript 按 AstroMarkdownOptions 校验这个对象，
// 同时保留字面量类型（否则 'shiki' 会被推断成 string，类型检查就过不了）
export const runtimeMarkdownOptions = {
  syntaxHighlight: { type: 'shiki', excludeLangs: ['math'] },
  shikiConfig,
  gfm: true,
  smartypants: true,
} satisfies AstroMarkdownOptions;
