import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/lib/content/render';

describe('Markdown extensions', () => {
  it('renders GFM alert blockquotes while retaining nested markdown', async () => {
    const { html } = await renderMarkdown('> [!IMPORTANT]\n> Keep **bold** and `code`.\n>\n> - nested');
    expect(html).toContain('markdown-alert--important');
    expect(html).toContain('>重要</p>');
    expect(html).not.toContain('[!IMPORTANT]');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toContain('<code>code</code>');
    expect(html).toContain('<ul>');
  });

  it('adds accessible code controls, language labels, and long block marker', async () => {
    const source = `\`\`\`cppcpp\n${Array.from({ length: 26 }, (_, i) => `int value${i} = ${i};`).join('\n')}\n\`\`\``;
    const { html } = await renderMarkdown(source);
    expect(html).toContain('<details');
    expect(html).toContain('data-code-long="true"');
    expect(html).toContain('data-copy-code');
    expect(html).toContain('data-wrap-code');
    expect(html).toContain('>C++</span>');
    expect(html).toContain('>26 行</span>');
    expect(html).not.toContain('<details open');
    expect(html).toContain('class="astro-code');
    expect(html).toMatch(/<span style="color:#[A-Fa-f0-9]+;--shiki-dark:#[A-Fa-f0-9]+">int<\/span>/);
  });

  it('retains regular quotes and literal markers and opens short blocks with syntax coloring', async () => {
    const { html } = await renderMarkdown('> ordinary [!TIP]\n\n> [!custom]\n\n```js\nconst x = 1;\n```');
    expect(html).not.toContain('markdown-alert');
    expect(html).toContain('[!custom]');
    expect(html).toContain('<details open>');
    expect(html).toContain('>JavaScript</span>');
    expect(html).toMatch(/--shiki-dark:#[A-Fa-f0-9]+">const<\/span>/);
  });

  it('uses distinct, readable comment colors on light and dark paper', async () => {
    const { html } = await renderMarkdown('```cpp\n// comment\nint n = 0;\n```');
    expect(html).toContain('color:#5C6870;--shiki-dark:#9CA6AE">// comment');
    expect(html).toContain('color:#B6303C;--shiki-dark:#F97583">int');
  });

  it.each(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION'])('renders %s with no empty paragraphs', async (kind) => {
    const { html } = await renderMarkdown('> [!' + kind + ']\n>\n> **text**');
    expect(html).toContain('markdown-alert--' + kind.toLowerCase());
    expect(html).not.toContain('<p></p>');
    expect(html).toContain('<strong>text</strong>');
  });
});
