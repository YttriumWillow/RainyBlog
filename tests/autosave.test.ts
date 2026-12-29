import { describe, expect, it } from 'vitest';
import {
  clearSavedToken, FIELD_NAMES, listRecords, parseRecord, recordKey, removeRecord,
  removeSavedParameter, RETENTION_MS, saveRecord, type RecoveryRecord,
} from '../src/lib/admin/autosave';

class MemoryStore {
  private items = new Map<string, string>();
  get length() { return this.items.size; }
  key(i: number) { return [...this.items.keys()][i] ?? null; }
  getItem(key: string) { return this.items.get(key) ?? null; }
  setItem(key: string, value: string) { this.items.set(key, value); }
  removeItem(key: string) { this.items.delete(key); }
}

const now = Date.now();
const token = '12345678-1234-1234-1234-123456789abc';
const other = 'abcdefab-1234-1234-1234-123456789abc';
function record(overrides: Partial<RecoveryRecord> = {}): RecoveryRecord {
  return {
    version: 1, key: 'site:user:post', token, revision: 'rev1', updatedAt: now,
    fields: { title: '标题', body: '正文', hero: '/a.jpg', heroFocus: '0', publishAt: '2026-12-28T10:30' },
    ...overrides,
  };
}

describe('浏览器恢复记录', () => {
  it('只接受允许恢复的字段，保留空值和定时值', () => {
    const raw = JSON.stringify({ ...record(), fields: {
      title: '', date: '2026-12-28', category: '随笔', series: '雨夜', volume: '2', tags: 'a,b', description: '摘要',
      hero: '/a.jpg', heroFocus: '0', body: '正文', publishAt: '2026-12-28T10:30',
      visibility: 'private', fileName: 'new-post',
      revision: 'bad', draft: 'on', id: 'bad', recoveryToken: 'bad', publishMode: 'publish',
    } });
    const parsed = parseRecord(raw, now)!;
    expect(Object.keys(parsed.fields)).toEqual([...FIELD_NAMES]);
    expect(parsed.fields).toMatchObject({ title: '', series: '雨夜', volume: '2', heroFocus: '0', publishAt: '2026-12-28T10:30', visibility: 'private', fileName: 'new-post' });
  });

  it('历史备份不伪造新加的系列与卷号', () => {
    const older = parseRecord(JSON.stringify(record()),now);
    expect(older?.fields).not.toHaveProperty('series');
    expect(older?.fields).not.toHaveProperty('volume');
  });

  it('每个标签独立保存，隔离账号和文章', () => {
    const store = new MemoryStore();
    saveRecord(store, record());
    saveRecord(store, record({ token: other, fields: { body: '另一个标签' } }));
    saveRecord(store, record({ key: 'site:other:post' }));
    expect(listRecords(store, now)).toHaveLength(3);
    expect(recordKey('a:b', 'c')).not.toBe(recordKey('a', 'b:c'));
  });

  it('只清除成功提交的 token，拒绝过时的丢弃操作', () => {
    const store = new MemoryStore();
    const old = record();
    saveRecord(store, old);
    saveRecord(store, record({ updatedAt: now + 1, fields: { body: '新内容' } }));
    expect(removeRecord(store, old)).toBe(false);
    saveRecord(store, record({ token: other }));
    clearSavedToken(store, token);
    expect(listRecords(store).map(r => r.token)).toEqual([other]);
    clearSavedToken(store, 'invalid');
    expect(listRecords(store)).toHaveLength(1);
  });

  it('过期、损坏及伪造键记录会被清理', () => {
    const store = new MemoryStore();
    saveRecord(store, record({ updatedAt: now - RETENTION_MS }));
    store.setItem(recordKey('wrong', other), JSON.stringify(record()));
    store.setItem(recordKey('broken', other), '{');
    expect(listRecords(store, now)).toEqual([]);
    expect(store.length).toBe(0);
    expect(parseRecord(JSON.stringify(record({ updatedAt: now + 61_000 })), now)).toBeNull();
  });

  it('存储不可用时安全退化', () => {
    const store = new MemoryStore();
    store.setItem = () => { throw new Error('quota'); };
    store.key = () => { throw new Error('blocked'); };
    expect(saveRecord(store, record())).toBe(false);
    expect(listRecords(store)).toEqual([]);
  });

  it('仅移除成功参数，保留其他参数和片段', () => {
    const url = new URL(removeSavedParameter('https://example.com/admin/?x=1&saved=abc&x=2#section'));
    expect(url.searchParams.getAll('x')).toEqual(['1', '2']);
    expect(url.searchParams.has('saved')).toBe(false);
    expect(url.hash).toBe('#section');
  });
});
