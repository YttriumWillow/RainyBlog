type Diagram = { root: HTMLElement; source: string; output: HTMLElement };
const diagrams = new Set<Diagram>();
let mermaidModule: ReturnType<typeof importMermaid> | undefined;
let revision = 0;
let diagramId = 0;
let rendering = Promise.resolve();

function importMermaid() { return import('mermaid'); }

const darkMode = () => document.documentElement.dataset.theme === 'dark' ||
  document.documentElement.classList.contains('dark') ||
  (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches);
let dark = darkMode();

async function renderDiagrams(version: number) {
  if (version !== revision || !diagrams.size) return;
  try {
    mermaidModule ??= importMermaid();
    const { default: mermaid } = await mermaidModule;
    if (version !== revision) return;
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: dark ? 'dark' : 'neutral',
      secure: ['securityLevel', 'startOnLoad', 'secure', 'theme', 'themeCSS', 'themeVariables'] });
    for (const item of diagrams) {
      if (version !== revision) return;
      if (!item.root.isConnected) { diagrams.delete(item); continue; }
      try {
        const { svg } = await mermaid.render('rainy-diagram-' + ++diagramId, item.source);
        if (version !== revision) return;
        if (!item.root.isConnected) { diagrams.delete(item); continue; }
        const image = document.createElement('div');
        image.className = 'markdown-diagram__image';
        image.innerHTML = svg;
        item.output.replaceChildren(image);
        item.root.classList.add('markdown-diagram--ready');
      } catch {
        if (version === revision) item.root.classList.remove('markdown-diagram--ready');
      }
    }
  } catch { /* 保留源码供阅读。 */ }
}

function enqueue() {
  const version = ++revision;
  // Mermaid 的初始化是全局状态。切换主题时等上一轮退出，再绘制当前节点。
  rendering = rendering.then(() => renderDiagrams(version));
}

export function enhanceDiagrams(root: HTMLElement) {
  for (const item of diagrams) if (!item.root.isConnected) diagrams.delete(item);
  let added = false;
  for (const block of root.querySelectorAll<HTMLElement>('[data-mermaid]:not([data-ready])')) {
    block.dataset.ready = '';
    const source = block.querySelector('pre code')?.textContent;
    // 禁止图表配置、链接和富文本，避免图表引用网络资源。
    if (!source || /%%\{|^\s*---|[<>]|(?:https?|data|javascript|file):|\b(?:click|href|image|img)\b/i.test(source.replace(/-->/g, '--'))) continue;
    const output = document.createElement('div');
    output.className = 'markdown-diagram__output';
    block.prepend(output);
    block.classList.add('markdown-diagram');
    diagrams.add({ root: block, source, output });
    added = true;
  }
  if (added) enqueue();
}

document.addEventListener('astro:before-swap', () => {
  diagrams.clear();
  revision++;
});
new MutationObserver(() => {
  const next = darkMode();
  if (next === dark) return;
  dark = next;
  if (diagrams.size) enqueue();
}).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
