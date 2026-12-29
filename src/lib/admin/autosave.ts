/** 浏览器本地恢复记录。每个打开的表单独立保存，避免标签页互相覆盖。 */
export const FIELD_NAMES = ['title', 'date', 'category', 'series', 'volume', 'tags', 'description', 'hero', 'heroFocus', 'body', 'publishAt', 'visibility', 'fileName'] as const;
export type RecoveryFields = Partial<Record<(typeof FIELD_NAMES)[number], string>>;
export interface RecoveryRecord {
  version: 1;
  key: string;
  token: string;
  revision: string;
  updatedAt: number;
  fields: RecoveryFields;
}
export const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = 'rainy-blog:recovery:v1:';
type Store = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>;

export function recordKey(key: string, token: string): string {
  return PREFIX + encodeURIComponent(key) + ':' + encodeURIComponent(token);
}

export function parseRecord(raw: string | null, now = Date.now()): RecoveryRecord | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw);
    if (!r || r.version !== 1 || typeof r.key !== 'string' || !r.key ||
        typeof r.token !== 'string' || !r.token || typeof r.revision !== 'string' ||
        !Number.isFinite(r.updatedAt) || r.updatedAt > now + 60_000 ||
        now - r.updatedAt >= RETENTION_MS || !r.fields || typeof r.fields !== 'object') return null;
    const fields: RecoveryFields = {};
    for (const name of FIELD_NAMES) {
      if (typeof r.fields[name] === 'string') fields[name] = r.fields[name];
    }
    return { version: 1, key: r.key, token: r.token, revision: r.revision, updatedAt: r.updatedAt, fields };
  } catch { return null; }
}

/** 读取时清理过期记录，所有存储操作均允许失败。 */
export function listRecords(store: Store, now = Date.now()): RecoveryRecord[] {
  const records: RecoveryRecord[] = [];
  try {
    const keys: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const key = store.key(i);
      if (key?.startsWith(PREFIX)) keys.push(key);
    }
    for (const key of keys) {
      const record = parseRecord(store.getItem(key), now);
      if (!record || recordKey(record.key, record.token) !== key) {
        store.removeItem(key);
      } else records.push(record);
    }
  } catch { /* 存储不可用时退化为普通表单 */ }
  return records.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function saveRecord(store: Store, record: RecoveryRecord): boolean {
  try {
    store.setItem(recordKey(record.key, record.token), JSON.stringify(record));
    return true;
  } catch { return false; }
}

/** 只有记录仍是用户看到的版本时才删除。 */
export function removeRecord(store: Store, record: RecoveryRecord): boolean {
  try {
    const key = recordKey(record.key, record.token);
    const current = parseRecord(store.getItem(key));
    if (!current || JSON.stringify(current) !== JSON.stringify(record)) return false;
    store.removeItem(key);
    return true;
  } catch { return false; }
}

/** 成功跳转携带随机 token，清理该次提交所属的记录。 */
export function clearSavedToken(store: Store, token: string): void {
  if (!token || !/^[a-zA-Z0-9_-]{16,128}$/.test(token)) return;
  for (const record of listRecords(store)) {
    if (record.token === token) removeRecord(store, record);
  }
}

export function removeSavedParameter(href: string): string {
  const url = new URL(href);
  url.searchParams.delete('saved');
  return url.href;
}
