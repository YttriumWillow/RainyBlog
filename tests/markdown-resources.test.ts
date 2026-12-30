import { describe, expect, it } from 'vitest';
import { markdownFeatures } from '../src/lib/markdown-features';
import { renderMarkdown } from '../src/lib/content/render';

describe('Markdown resource selection', () => {
  it('leaves ordinary Markdown, inline code, links and images free of math and code styles', async () => {
    const { html } = await renderMarkdown('## 章节\n\n正文、`行内代码`、[链接](/) 和 ![图片](/sample.jpg)。');
    expect(markdownFeatures(html)).toEqual({ math: false, code: false });
  });

  it('selects styles for the rendered formula and code features independently', async () => {
    const formula = await renderMarkdown('$x^2 + y^2$');
    const code = await renderMarkdown('\x60\x60\x60js\nconst sample = 1;\n\x60\x60\x60');
    const diagram = await renderMarkdown('\x60\x60\x60mermaid\nflowchart LR\nA --> B\n\x60\x60\x60');
    expect(markdownFeatures(formula.html)).toEqual({ math: true, code: false });
    expect(markdownFeatures(code.html)).toEqual({ math: false, code: true });
    expect(markdownFeatures(diagram.html)).toEqual({ math: false, code: true });
    expect(markdownFeatures(formula.html + code.html)).toEqual({ math: true, code: true });
  });

  it('matches actual class tokens, ignoring escaped samples, comments and quoted attributes', () => {
    const ordinary = [
      '<pre><code>&lt;span class="katex"&gt;example&lt;/span&gt;</code></pre>',
      '<!-- <div class="markdown-code">ignored</div> -->',
      '<script>let example = \'<span class="katex">\';</script>',
      '<div title=\' class="katex" \' class="katex-html markdown-code-group"></div>',
    ].join('\n');
    expect(markdownFeatures(ordinary)).toEqual({ math: false, code: false });
    expect(markdownFeatures('<span title="> 示例" class=\'example katex\'></span>')).toEqual({ math: true, code: false });
    expect(markdownFeatures('<div class="example markdown-code"></div>')).toEqual({ math: false, code: true });
  });
});
