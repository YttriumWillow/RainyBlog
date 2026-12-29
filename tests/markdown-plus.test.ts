import { describe, expect, it } from 'vitest';
import { renderMarkdown } from '../src/lib/content/render';

describe('Markdown plus', () => {
  it('renders GFM tasks and footnotes', async () => {
    const { html } = await renderMarkdown('- [x] done\n- [ ] pending\n\nText[^a]\n\n[^a]: Footnote');
    expect(html).toContain('task-list-item');
    expect(html).toContain('data-footnote-ref');
  });
  it('marks selected lines and diff annotations', async () => {
    const { html } = await renderMarkdown('\x60\x60\x60ts {1,3-4}\nconst a = 1;\nconst b = 2; // [!code ++]\nconst c = 3;\n\x60\x60\x60');
    expect(html).toContain('data-highlight-lines="1,3,4"');
    const diff = await renderMarkdown('\x60\x60\x60diff\n-old\n+new\n\x60\x60\x60');
    expect(diff.html).toContain('data-code-diff');
  });
  it('groups only adjacent blocks with matching explicit metadata', async () => {
    const { html } = await renderMarkdown('\x60\x60\x60js group=demo title="JS"\na()\n\x60\x60\x60\n\n\x60\x60\x60ts group=demo title="TS"\nb()\n\x60\x60\x60');
    expect(html).toContain('data-code-tabs');
    expect(html).toContain('data-code-title="TS"');
    const plain = await renderMarkdown('\x60\x60\x60js\na()\n\x60\x60\x60\n\n\x60\x60\x60ts\nb()\n\x60\x60\x60');
    expect(plain.html).not.toContain('data-code-tabs');
  });
  it('keeps mermaid source for fallback', async () => {
    const { html } = await renderMarkdown('\x60\x60\x60mermaid\ngraph TD\n A --> B\n\x60\x60\x60');
    expect(html).toContain('data-mermaid');
    expect(html).toContain('data-language="mermaid"');
    expect(html).toContain('graph');
  });
});

