import { randomUUID } from 'node:crypto';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './content/files';
import { historyRootDir } from './content/paths';

export type ConfigHistoryKind = 'shelf-display' | 'gallery' | 'settings';
export type ConfigSnapshot = { id: string; createdAt: string; reason: 'save' | 'restore'; value: unknown };
const idPattern = /^\d{13}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function directory(kind: ConfigHistoryKind) {
  return path.join(historyRootDir(), 'config-snapshots', kind);
}

/** 保留磁盘配置中尚未被当前版本识别的字段。 */
export async function readConfigValue(filePath: string, fallback: unknown): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
    throw error;
  }
}

export async function saveConfigSnapshot(kind: ConfigHistoryKind, value: unknown, reason: ConfigSnapshot['reason']) {
  const createdAt = new Date().toISOString();
  const id = Date.now() + '-' + randomUUID();
  const snapshot: ConfigSnapshot = { id, createdAt, reason, value };
  const dir = directory(kind);
  await mkdir(dir, { recursive: true });
  await atomicWrite(path.join(dir, id + '.json'), JSON.stringify(snapshot, null, 2) + '\n');
  return snapshot;
}

export async function readConfigSnapshot(kind: ConfigHistoryKind, id: string): Promise<ConfigSnapshot> {
  if (!idPattern.test(id)) throw new Error('无效的历史版本编号。');
  const snapshot = JSON.parse(await readFile(path.join(directory(kind), id + '.json'), 'utf8')) as ConfigSnapshot;
  if (snapshot.id !== id || !Object.hasOwn(snapshot, 'value') ||
    !['save', 'restore'].includes(snapshot.reason) || !Number.isFinite(Date.parse(snapshot.createdAt))) {
    throw new Error('历史版本格式不合法。');
  }
  return snapshot;
}

export async function listConfigSnapshots(kind: ConfigHistoryKind) {
  let files: string[];
  try {
    files = await readdir(directory(kind));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const entries = await Promise.all(files.filter(f => f.endsWith('.json') && idPattern.test(f.slice(0, -5)))
    .map(async f => {
      const { id, createdAt, reason } = await readConfigSnapshot(kind, f.slice(0, -5));
      return { id, createdAt, reason };
    }));
  return entries.sort((a, b) => b.id.localeCompare(a.id));
}
