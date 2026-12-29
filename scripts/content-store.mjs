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
const configs = ['site.json', 'featured.json', 'gallery.json', 'shelf-display.json', 'shelf-layout.json', 'media.json'];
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

async function commitPlan(plan, paths, before, next, verify) {
  const done = [];
  try {
    for (const { name, action } of plan) {
      const file = paths.get(name);
      const current = await readFile(file).catch(error => { if (!absent(error)) throw error; });
      if (current ? !before.get(name)?.equals(current) : before.has(name)) throw new Error('文件已在外部更改 · ' + name);
      if (action === 'remove') await unlink(file);
      else await storeBytes(file, next.get(name));
      done.push(name);
    }
    await verify();
  } catch (error) {
    for (const name of done.reverse()) {
      const file = paths.get(name);
      const current = await readFile(file).catch(e => { if (!absent(e)) throw e; });
      // 检测到站外并发写入时也不能在回退阶段覆盖它。
      if (current ? !next.get(name)?.equals(current) : next.has(name)) continue;
      if (before.has(name)) await storeBytes(file, before.get(name));
      else if (current) await unlink(file);
    }
    throw error;
  }
}

// 媒体库和分类管理只保留受影响文件的撤销记录。与全站恢复包严格分开。
const editDir = store => path.join(store.root, '.rainy-edits');
const editName = name => /^\d{13}-(media|taxonomy|undo)-[0-9a-f-]{36}\.undo$/.test(name);
export async function listEdits(store) {
  const dir = editDir(store);
  if (!await regular(dir, true)) return [];
  return (await readdir(dir)).filter(editName).sort().reverse();
}
export async function readEdit(store, id) {
  if (typeof id !== 'string' || !editName(id)) throw new Error('撤销记录编号错误');
  const dir = editDir(store);
  if (!await regular(dir, true)) throw new Error('没有撤销记录');
  const file = path.join(dir, id);
  const st = await regular(file);
  if (!st || st.size > MAX_BACKUP + 16 * MB) throw new Error('撤销记录无法读取');
  const data = await readFile(file);
  const length = data.readUInt32BE();
  if (length > 16 * MB || length + 4 >= data.length) throw new Error('撤销记录不完整');
  const header = JSON.parse(data.subarray(4, length + 4).toString());
  const bytes = data.subarray(4 + length);
  if (header.format !== 'rainy-edit-v1' || header.id !== id || header.digest !== hash(bytes)
      || !Array.isArray(header.files) || !header.files.length || header.files.length > MAX_FILES) throw new Error('撤销记录校验失败');
  const previous = await decodeBackup(bytes);
  const after = new Map();
  for (const [key, expected] of header.files) {
    if (!validName(key) || after.has(key) || (expected === null ? !previous.has(key) : !/^[a-f0-9]{64}$/.test(expected))) {
      throw new Error('撤销记录的文件列表有误');
    }
    after.set(key, expected);
  }
  if ([...previous.keys()].some(k => !after.has(k))) throw new Error('撤销记录有额外文件');
  return { previous, after };
}

export function reverseEdit(before, edit) {
  const next = new Map(before);
  for (const [name, expected] of edit.after) {
    const data = before.get(name);
    if ((data ? hash(data) : null) !== expected) throw new Error('文件后来又有改动，撤销会覆盖新内容 · ' + name);
    if (edit.previous.has(name)) next.set(name, edit.previous.get(name));
    else next.delete(name);
  }
  return next;
}

export function checkEdit(index, before, next) {
  validateFiles(next);
  const names = new Set([...index.keys()].filter(k => !before.has(k)).map(k => k.normalize('NFC').toLowerCase()));
  if (names.size + next.size > MAX_FILES) throw new Error('文件总数超过上限');
  for (const key of next.keys()) {
    if (names.has(key.normalize('NFC').toLowerCase())) throw new Error('已有同名文件，已暂停 · ' + key);
  }
}

/** 调用方已在内容锁内读取工作集，提交时逐文件再比对。 */
export async function commitEdit(store, before, next, kind) {
  if (!['media','taxonomy','undo'].includes(kind)) throw new Error('未知的操作类型');
  return withContentLock(store.root, async () => {
    const plan = changes(before, next);
    if (!plan.length) return { count: 0, backup: null };
    checkEdit(await storeIndex(store), before, next);
    const paths = new Map();
    const previous = new Map();
    const files = [];
    for (const {name} of plan) {
      paths.set(name, await resolveEntry(store, name));
      if (before.has(name)) previous.set(name, before.get(name));
      files.push([name, next.has(name) ? hash(next.get(name)) : null]);
    }
    const dir = editDir(store);
    await regular(dir, true);
    const backup = Date.now() + '-' + kind + '-' + randomUUID() + '.undo';
    const bytes = await encodeBackup(previous);
    const header = Buffer.from(JSON.stringify({format:'rainy-edit-v1', id:backup, files, digest:hash(bytes)}));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(header.length);
    await storeBytes(path.join(dir, backup), Buffer.concat([length,header,bytes]));
    await commitPlan(plan, paths, before, next, async () => {
      for (const [key, expected] of files) {
        const data = await readFile(paths.get(key)).catch(e => { if (!absent(e)) throw e; });
        if ((data ? hash(data) : null) !== expected) throw new Error('写入后校验失败 · ' + key);
      }
    });
    return { count: plan.length, backup };
  });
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
      /^\.history\/media-trash\/\d+-[0-9a-f]{6}\.(png|jpe?g|gif|webp|avif)$/.test(name) ||
      /^\.history\/snapshots\/[a-z0-9][a-z0-9_-]*\/[a-zA-Z0-9_-]+\.md$/.test(name) ||
      /^\.history\/trash\/[a-z0-9][a-z0-9_-]*--[a-zA-Z0-9_-]+\.md$/.test(name) ||
      /^\.history\/config-snapshots\/(gallery|shelf-display|settings)\/\d{13}-[a-f0-9-]{36}\.json$/.test(name)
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

/** 只列元数据。浏览媒体和修改分类无需把所有历史原图放进内存。 */
export async function storeIndex(store, history = true, descend = (_name) => true) {
  const files = new Map();
  const seen = new Set();
  async function collect(name, file) {
    if (!validName(name, history)) {
      if (/^posts\/(?:[^/]+\/)*[^./][^/]*\.md$/.test(name)) {
        throw new Error('文章路径无法跨平台备份，请先改名 · ' + name);
      }
      return;
    }
    const st = await regular(file);
    if (!st) return;
    if (files.size >= MAX_FILES) throw new Error('文件数量超过在线打包上限');
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error('存在跨平台重名文件，请先改名 · ' + name);
    seen.add(key);
    files.set(name, stamp(st));
  }
  async function walk(group, dir) {
    if (!await regular(dir, true)) return;
    for (const item of await readdir(dir, { withFileTypes: true })) {
      const name = group + '/' + item.name;
      const file = path.join(dir, item.name);
      if (item.isSymbolicLink()) throw new Error('内容目录含符号链接，已暂停 · ' + name);
      if (item.isDirectory()) {
        if (!descend(name)) continue;
        if ((group === 'posts' || group.startsWith('posts/')) && validName(name + '/article.md')) await walk(name, file);
        if (/^(uploads\/previews|\.history\/(snapshots|trash|media-trash|config-snapshots)|\.history\/snapshots\/[a-z0-9_-]+|\.history\/config-snapshots\/(gallery|shelf-display|settings))$/.test(name)) await walk(name, file);
      } else await collect(name, file);
    }
  }
  await regular(store.root, true);
  for (const group of groups) if (history || group !== '.history') await walk(group, store.locations[group]);
  for (const name of configs) await collect(name, store.locations[name]);
  return files;
}

function stamp(st) {
  return { size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: st.ino };
}

// 与 readEntry 共用路径和符号链接检查。缩略图缓存命中时也要确认原件仍然存在。
export async function entryStamp(store, name) {
  const st = await regular(await resolveEntry(store, name));
  return st && st.size <= MAX_BACKUP ? stamp(st) : null;
}

export async function readEntry(store, name) {
  const file = await resolveEntry(store, name);
  const st = await regular(file);
  if (!st || st.size > MAX_BACKUP) throw new Error('文件不存在或超出单次操作上限 · ' + name);
  return readFile(file);
}

export async function readSelection(store, index, include = (_name) => true, parallel = false) {
  const files = emptyFiles();
  const selected = [];
  let total = 0;
  for (const [name, info] of index) {
    if (!include(name)) continue;
    total += info.size;
    if (total > MAX_BACKUP) throw new Error('本次操作超过 48 MiB 上限，请分批处理或使用服务器文件备份。');
    selected.push(name);
  }
  const batch = parallel ? 12 : 1;
  for (let start = 0; start < selected.length; start += batch) {
    const names = selected.slice(start, start + batch);
    const data = await Promise.all(names.map(name => readEntry(store, name)));
    names.forEach((name,i) => files.set(name, data[i]));
  }
  validateFiles(files);
  return files;
}

export async function readStore(store, history = true) {
  return readSelection(store, await storeIndex(store, history));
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
    await commitPlan(plan, paths, before, next, async () => {
      if (fingerprint(await readStore(store, history)) !== fingerprint(next)) throw new Error('写入后校验失败');
    });
    return { count: plan.length, backup };
  });
}
