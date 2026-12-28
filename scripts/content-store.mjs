/**
 * Portable content store shared by the authenticated admin, local CLI and SSH peer.
 * No archive pathname is used as an absolute path. Only known data files can be read/written.
 */
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { withContentLock } from './content-lock.mjs';

const pack = promisify(gzip);
const unpack = promisify(gunzip);
const MB = 1024 * 1024;
export const MAX_BACKUP = 48 * MB;
const MAX_FILES = 25000;
const configs = ['site.json', 'featured.json', 'gallery.json', 'shelf-display.json', 'shelf-layout.json'];
const groups = ['posts', 'working', 'uploads', 'artwork', '.history'];
const hash = data => createHash('sha256').update(data).digest('hex');
const absent = error => error.code === 'ENOENT';
export const isBackupName = name => /^\d{13}-[0-9a-f-]{36}\.rainy\.gz$/.test(name);
export const emptyFiles = () => new Map();

export function storePaths(root, internal = false) {
  root = path.resolve(root);
  const locations = Object.fromEntries([...groups, ...configs].map(key => [key, path.join(root, key)]));
  if (internal) {
    locations.posts = path.join(root, 'src/content/posts');
    locations.artwork = path.join(root, 'public/gallery');
    for (const file of configs) locations[file] = path.join(root, 'src/data', file);
  }
  return { root, locations };
}

export function validName(name, history = true) {
  if (typeof name !== 'string' || name.length > 320 || /[\\:\x00-\x1f<>?"*|]/.test(name)) return false;
  if (name.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/.test(part) ||
    /^(con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) return false;
  if (name.split('/').some(part => ['node_modules','keys','session-archive'].includes(part.toLowerCase()))) return false;
  return configs.includes(name) ||
    /^posts\/(?:[^./][^/]*\/)*[^./][^/]*\.md$/.test(name) ||
    /^working\/[a-z0-9][a-z0-9_-]*\.json$/.test(name) ||
    /^uploads\/[^./][^/]*\.(png|jpe?g|gif|webp|avif)$/i.test(name) ||
    /^uploads\/previews\/\d+-[0-9a-f]{6}\.(png|jpe?g|gif|webp|avif)\.webp$/.test(name) ||
    /^artwork\/cma-\d+\.jpg$/.test(name) ||
    (history && (
      /^\.history\/snapshots\/[a-z0-9][a-z0-9_-]*\/[a-zA-Z0-9_-]+\.md$/.test(name) ||
      /^\.history\/trash\/[a-z0-9][a-z0-9_-]*--[a-zA-Z0-9_-]+\.md$/.test(name) ||
      /^\.history\/config-snapshots\/(gallery|shelf-display)\/\d{13}-[a-f0-9-]{36}\.json$/.test(name)
    ));
}

// Linux 可以同时保存一些在 Windows 上会互相覆盖的名字。打包或合并时先拒绝，
// 确保传输之前就发现问题，避免到另一端写入一半时才报错。
export function validateFiles(files, history = true) {
  const seen = new Set();
  let total = 0;
  if (files.size > MAX_FILES) throw new Error('文件数量超过在线打包上限');
  for (const [name, bytes] of files) {
    if (!validName(name, history)) throw new Error('不支持的内容路径 · ' + name);
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error('存在跨平台重名文件，请先改名 · ' + name);
    seen.add(key);
    total += bytes.length;
    if (total > MAX_BACKUP) throw new Error('内容超过在线打包上限，请使用服务器文件备份。');
  }
}

async function regular(file, directory = false) {
  const st = await lstat(file).catch(error => { if (!absent(error)) throw error; });
  if (!st) return null;
  if (st.isSymbolicLink() || !(directory ? st.isDirectory() : st.isFile())) {
    throw new Error('备份只允许普通文件和目录，已跳过操作 · ' + path.basename(file));
  }
  return st;
}

async function resolveEntry(store, name) {
  if (!validName(name)) throw new Error('备份包含不允许的路径');
  const [group, ...parts] = name.split('/');
  let file = store.locations[group];
  if (!file) throw new Error('内容位置未配置');
  for (const part of parts) {
    await regular(file, true);
    file = path.join(file, part);
  }
  await regular(file);
  return file;
}

export async function readStore(store, history = true) {
  const files = emptyFiles();
  let total = 0;
  async function collect(name, file) {
    if (!validName(name, history)) {
      if (/^posts\/(?:[^/]+\/)*[^./][^/]*\.md$/.test(name)) {
        throw new Error('文章路径无法跨平台备份，请先改名 · ' + name);
      }
      return;
    }
    const st = await regular(file);
    if (!st) return;
    total += st.size;
    if (total > MAX_BACKUP || files.size >= MAX_FILES) throw new Error('内容超过在线打包上限，请使用服务器文件备份。');
    files.set(name, await readFile(file));
  }
  async function walk(group, dir) {
    if (!await regular(dir, true)) return;
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const name = group + '/' + item.name;
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) throw new Error('内容目录含符号链接，已暂停 · ' + name);
      if (item.isDirectory()) {
        if ((group === 'posts' || group.startsWith('posts/')) && validName(name + '/article.md')) await walk(name, file);
        if (/^(uploads\/previews|\.history\/(snapshots|trash|config-snapshots)|\.history\/snapshots\/[a-z0-9_-]+|\.history\/config-snapshots\/(gallery|shelf-display))$/.test(name)) await walk(name, file);
      } else await collect(name, file);
    }
  }
  await regular(store.root, true);
  for (const group of groups) if (history || group !== '.history') await walk(group, store.locations[group]);
  for (const name of configs) await collect(name, store.locations[name]);
  validateFiles(files, history);
  return files;
}

export function manifest(files) {
  return Object.fromEntries([...files.keys()].sort().map(name => [name, hash(files.get(name))]));
}
export const fingerprint = files => hash(JSON.stringify(manifest(files)));

export async function encodeBackup(files) {
  validateFiles(files);
  const hashes = manifest(files);
  const entries = Object.keys(hashes).map(name => [name, hashes[name], files.get(name).toString('base64')]);
  const encoded = await pack(JSON.stringify({
    format:'rainy-content-v1', createdAt:new Date().toISOString(), entries,
  }), {level: 4});
  if (encoded.length > MAX_BACKUP) throw new Error('备份包太大，请使用服务器文件备份。');
  return encoded;
}

export async function decodeBackup(bytes, history = true) {
  if (!bytes.length || bytes.length > MAX_BACKUP) throw new Error('备份包为空或超过 48 MiB');
  let parsed;
  try { parsed = JSON.parse((await unpack(bytes, {maxOutputLength: 80 * MB})).toString('utf8')); }
  catch { throw new Error('无法读取备份包，请选择本站导出的 .rainy.gz 文件'); }
  if (parsed?.format !== 'rainy-content-v1' || !Array.isArray(parsed.entries) || parsed.entries.length > MAX_FILES) {
    throw new Error('不是支持的 Rainy Blog 备份格式');
  }
  const files = emptyFiles();
  const seen = new Set();
  let total = 0;
  for (const entry of parsed.entries) {
    if (!Array.isArray(entry) || entry.length !== 3) throw new Error('备份记录不完整');
    const [name, expected, content] = entry;
    if (!validName(name, history) || seen.has(name.normalize('NFC').toLowerCase()) || typeof content !== 'string') {
      throw new Error('备份包含未知、重复或不安全的路径');
    }
    seen.add(name.normalize('NFC').toLowerCase());
    const bytes = Buffer.from(content, 'base64');
    total += bytes.length;
    if (total > MAX_BACKUP || bytes.toString('base64') !== content || hash(bytes) !== expected) {
      throw new Error('备份内容校验失败 · ' + name);
    }
    files.set(name, bytes);
  }
  return files;
}

export function changes(current, next) {
  const before = manifest(current), after = manifest(next);
  const names = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return names.filter(key => before[key] !== after[key]).map(name => ({
    name, action: !before[name] ? 'add' : !after[name] ? 'remove' : 'update',
  }));
}

async function storeBytes(file, bytes) {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = path.join(path.dirname(file), '.' + randomUUID() + '.tmp');
  try {
    await writeFile(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    await rename(tmp, file);
  } catch (error) { await unlink(tmp).catch(() => {}); throw error; }
}

const backupDir = store => path.join(store.root, '.rainy-backups');
export async function listBackups(store) {
  const dir = backupDir(store);
  if (!await regular(dir, true)) return [];
  const names = (await readdir(dir)).filter(isBackupName).sort().reverse();
  return Promise.all(names.map(async name => ({
    name, size: (await regular(path.join(dir, name)))?.size ?? 0,
  })));
}
export async function readBackup(store, name) {
  if (!isBackupName(name)) throw new Error('备份编号无效');
  const dir = backupDir(store);
  await regular(dir, true);
  const file = path.join(dir, name);
  const st = await regular(file);
  if (!st || st.size > MAX_BACKUP) throw new Error('无法读取此备份');
  return readFile(file);
}
export async function checkpoint(store, files) {
  const dir = backupDir(store);
  await regular(dir, true);
  const name = Date.now() + '-' + randomUUID() + '.rainy.gz';
  await storeBytes(path.join(dir, name), await encodeBackup(files));
  return name;
}

/** 比对预览时的版本、写前创建回退点，任何一步出错都反向恢复已变更文件。 */
export async function applyStore(store, next, expected, history = true) {
  return withContentLock(store.root, async () => {
    const before = await readStore(store, history);
    if (fingerprint(before) !== expected) throw new Error('内容已在别处变更，请重新预览后再试。');
    const plan = changes(before, next);
    if (!plan.length) return { count: 0, backup: null };
    const paths = new Map();
    validateFiles(next, history);
    for (const {name} of plan) paths.set(name, await resolveEntry(store, name));
    const backup = await checkpoint(store, history ? before : await readStore(store));
    const done = [];
    try {
      for (const {name, action} of plan) {
        const file = paths.get(name);
        const current = await readFile(file).catch(error => { if (!absent(error)) throw error; });
        if (current ? !before.get(name)?.equals(current) : before.has(name)) throw new Error('文件已在外部更改 · ' + name);
        if (action === 'remove') await unlink(file);
        else await storeBytes(file, next.get(name));
        done.push(name);
      }
      if (fingerprint(await readStore(store, history)) !== fingerprint(next)) throw new Error('写入后校验失败');
    } catch (error) {
      for (const name of done.reverse()) {
        const file = paths.get(name);
        if (before.has(name)) await storeBytes(file, before.get(name));
        else await unlink(file);
      }
      throw error;
    }
    return { count: plan.length, backup };
  });
}
