import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { emptyForm, parsePostForm, readPostForm, toFormValues } from '../src/lib/admin/form';
import { postSchema } from '../src/lib/content/schema';
import { serializePost } from '../src/lib/content/write';

const fields = { ...emptyForm(), title: '窗前', date: '2026-11-16', category: '随笔' };
const hero = '/gallery/cma-136510.jpg';

describe('文章头图', () => {
  it('保存和重新编辑保留头图取景、单独的书封和其他 frontmatter', () => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...fields, hero, heroFocus: '0' })) {
      if (typeof value === 'string') form.set(name, value);
    }
    const values = readPostForm(form);
    const parsed = parsePostForm(values);
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    const md = serializePost(parsed.data, '正文', { cover: '/art.png', extra: '保留', hero: '/stale.png' });
    const frontmatter = parseYaml(md.split('---')[1]);
    expect(frontmatter).toMatchObject({ hero, heroFocus: 0, cover: '/art.png', extra: '保留' });
    expect(toFormValues(postSchema.parse(frontmatter), '正文')).toMatchObject({ hero, heroFocus: '0' });
  });

  it('移除头图同时移除取景，默认居中不额外写入字段', () => {
    const noImage = parsePostForm({ ...fields, hero: '', heroFocus: '18' });
    const centered = parsePostForm({ ...fields, hero, heroFocus: '50' });
    if (!noImage.ok || !centered.ok) throw new Error('未通过表单验证');
    expect(serializePost(noImage.data, '', { hero, heroFocus: 10 })).not.toMatch(/hero/);
    const next = serializePost(centered.data, '');
    expect(next).toContain(hero);
    expect(next).not.toContain('heroFocus');
  });

  it('允许站内及 HTTPS 图片，拒绝无效协议和越界的取景值', () => {
    for (const src of [hero, '/uploads/123-abcdef.gif', 'https://images.example.org/photo.jpg']) {
      expect(parsePostForm({ ...fields, hero: src }).ok).toBe(true);
    }
    for (const src of ['http://example.org/file', 'data:image/svg+xml,1', '//example.org/a', 'javascript:void(0)']) {
      expect(parsePostForm({ ...fields, hero: src }).ok).toBe(false);
    }
    for (const focus of ['101', '-1', '0.2', 'abc']) {
      expect(parsePostForm({ ...fields, hero, heroFocus: focus }).ok).toBe(false);
    }
  });
});
