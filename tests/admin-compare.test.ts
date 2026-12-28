import { describe, expect, it } from 'vitest';
import { compareText, selectVersions } from '../src/lib/admin/compare';

describe('版本逐行对比', () => {
  it('可以在首份快照之前对比独立改稿，不把失效改稿链接悄悄换成正式版', () => {
    expect(selectVersions([], true)).toEqual({from:'live',to:'work',valid:true});
    expect(selectVersions(['prev'], true)).toEqual({from:'live',to:'work',valid:true});
    expect(selectVersions(['prev'], false)).toEqual({from:'prev',to:'live',valid:true});
    expect(selectVersions(['prev'], true,'prev')).toEqual({from:'prev',to:'live',valid:true});
    expect(selectVersions(['prev'], true,'work','prev')).toEqual({from:'work',to:'prev',valid:true});
    expect(selectVersions([], false,'live','work').valid).toBe(false);
    expect(selectVersions([], true,'unknown','work').valid).toBe(false);
  });
  it('保留内容并分别计算原行和新行', () => {
    const result = compareText('标题\n旧行\n结尾\n', '标题\n新行\n结尾\n');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.added).toBe(1);
    expect(result.removed).toBe(1);
    expect(result.lines).toEqual([
      { kind: 'same', text: '标题', oldNumber: 1, newNumber: 1 },
      { kind: 'removed', text: '旧行', oldNumber: 2 },
      { kind: 'added', text: '新行', newNumber: 2 },
      { kind: 'same', text: '结尾', oldNumber: 3, newNumber: 3 },
    ]);
  });

  it('处理空文本、换行和需要转义的原文', () => {
    expect(compareText('', '')).toMatchObject({ ok: true, added: 0, removed: 0, lines: [] });
    expect(compareText('a\r\nb', 'a\nb')).toMatchObject({ ok: true, added: 0, removed: 0 });
    const result = compareText('', '<script>alert(1)</script>');
    expect(result).toMatchObject({ ok: true, lines: [{ kind: 'added', text: '<script>alert(1)</script>', newNumber: 1 }] });
  });

  it('限制输入大小和变更数量', () => {
    expect(compareText('x'.repeat(512001), '').ok).toBe(false);
    expect(compareText('x\n'.repeat(6001), '').ok).toBe(false);
    expect(compareText('a\n'.repeat(1100), 'b\n'.repeat(1100)).ok).toBe(false);
  });
});
