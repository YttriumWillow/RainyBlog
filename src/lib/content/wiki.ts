import type { Nodes, Root, PhrasingContent, Text } from 'mdast';

export interface LinkTarget { id: string; title: string }
const fold = (s: string) => s.trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
export const wikiCatalog = Symbol('rainy.wiki');
export function linkCatalog(targets: LinkTarget[]) {
  const ids = new Map<string, LinkTarget>();
  const titles = new Map<string, LinkTarget | null>();
  for (const target of targets) {
    ids.set(target.id, target);
    const name = fold(target.title);
    titles.set(name, titles.has(name) ? null : target);
  }
  return {
    lookup(key: string) { return ids.get(key.trim()) ?? titles.get(fold(key)); },
    byId(id: string) { return ids.get(id); },
  };
}
export type LinkCatalog = ReturnType<typeof linkCatalog>;

type Wiki = { key: string; alias: string; line: number };
type Match = Wiki & { index: number; length: number };
function matches(node: Text, source: string): Match[] {
  const start = node.position?.start;
  const raw = source.slice(start?.offset, node.position?.end.offset);
  const pattern = /\[\[([^\[\]\n|]{1,240})(?:\|([^\[\]\n]{1,240}))?\]\]/g;
  const found: Match[] = [];
  let skip = 0;
  for (const match of node.value.matchAll(pattern)) {
    const rawIndex = raw.indexOf('[[', skip);
    // Markdown 的转义在语法树中已被移除，用原文区分 \[[ 和真正的引用。
    if (rawIndex < 0) continue;
    skip = rawIndex + 2;
    let backslashes = 0;
    while (raw[rawIndex - backslashes - 1] === '\\') backslashes++;
    const key = match[1].trim();
    if (backslashes % 2 || !key) continue;
    found.push({key,alias:match[2]?.trim() ?? '',index:match.index,length:match[0].length,
      line:(start?.line ?? 1) + (raw.slice(0,rawIndex).match(/\n/g)?.length ?? 0)});
  }
  return found;
}

/** 只在行内文本里解析。代码、公式、已有链接、链接说明与原始 HTML 保持原样。 */
export function visitWiki(tree: Root, source: string, visit: (item: Wiki) => PhrasingContent | undefined) {
  function walk(node: Nodes) {
    if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return;
    const children = node.children as Nodes[];
    let htmlDepth = 0;
    for (let i=0; i<children.length; i++) {
      const child = children[i];
      if (child.type === 'html') {
        if (/^<(a|pre|code|script|style|textarea)\b/i.test(child.value)) htmlDepth++;
        if (/^<\/(a|pre|code|script|style|textarea)>/i.test(child.value)) htmlDepth = Math.max(0,htmlDepth-1);
        continue;
      }
      if (htmlDepth) continue;
      if (child.type !== 'text') { walk(child); continue; }
      if (!child.value.includes('[[')) continue;
      const parts: PhrasingContent[] = [];
      let from = 0;
      for (const item of matches(child,source)) {
        const result = visit(item);
        if (!result) continue;
        if (from < item.index) parts.push({type:'text',value:child.value.slice(from,item.index)});
        parts.push(result);
        from = item.index + item.length;
      }
      if (parts.length) {
        if (from < child.value.length) parts.push({type:'text', value:child.value.slice(from)});
        children.splice(i,1,...parts);
        i += parts.length - 1;
      }
    }
  }
  walk(tree);
}

export function remarkWiki() {
  return (tree: Root, file: { value: unknown; data: Record<string, unknown> }) => {
    const meta = file.data.astro as { frontmatter?: { [wikiCatalog]?: LinkCatalog } } | undefined;
    const catalog = meta?.frontmatter?.[wikiCatalog];
    if (!catalog) return;
    visitWiki(tree, String(file.value), item => {
      const target = catalog.lookup(item.key);
      const children: Text[] = [{ type:'text', value:item.alias || target?.title || item.key }];
      if (!target) return {
        type:'emphasis', data:{hName:'span',hProperties:{className:['wiki-pending']}}, children,
      };
      return { type:'link', url:'/posts/'+encodeURIComponent(target.id)+'/', children,
        data:{hProperties:{className:['wiki-link']}} };
    });
  };
}
