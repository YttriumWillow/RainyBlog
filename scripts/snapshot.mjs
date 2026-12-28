#!/usr/bin/env node
// 增量快照脚本（node scripts/snapshot.mjs）。
//
// 扫描文章目录里的每篇 Markdown 文章：
// 若还没有快照，或正文/frontmatter 自最新一份快照以来发生了变化，
// 就往 .history/snapshots/<slug>/<timestamp>--<reason>.md 写一份快照，
// 每篇文章最多保留最近 30 份。
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { mkdir, open, readdir, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, resolveLocalDir } from './publish.mjs';

const MAX_SNAPSHOTS_PER_POST = 30;
const NAME_RE = /^[a-z0-9][a-z0-9-_]*$/;
const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sanitizeReason(reason) {
  const cleaned = String(reason ?? 'snapshot')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'snapshot';
}

function formatTimestamp(date = new Date()) {
  return date.toISOString().replace(/[:.]/g, '-');
}

async function atomicWrite(filePath, content) {
  const dir = path.dirname(filePath);
  await mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`);
  const handle = await open(tmp, 'w');
  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(tmp, filePath);
}

export function parseSnapshotArgs(argv = []) {
  const opts = { dryRun: false, reason: 'snapshot', help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '-n') {
      opts.dryRun = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--reason') {
      opts.reason = argv[++i] ?? 'snapshot';
    } else if (arg.startsWith('--reason=')) {
      opts.reason = arg.slice('--reason='.length);
    } else {
      throw new Error(`未知参数：${arg}（用 --help 查看用法）`);
    }
  }
  return opts;
}

export function resolveSnapshotPaths({ repoRoot = DEFAULT_REPO_ROOT, env = process.env } = {}) {
  const merged = loadEnv(repoRoot, env);
  const rawContent = merged.CONTENT_DIR?.trim();
  const rawPosts = merged.BLOG_POSTS_DIR?.trim();
  const contentDir = rawContent ? resolveLocalDir(rawContent, repoRoot) : null;

  const postsDir = rawPosts
    ? resolveLocalDir(rawPosts, repoRoot)
    : contentDir
      ? path.join(contentDir, 'posts')
      : path.join(repoRoot, 'src', 'content', 'posts');

  const historyDir = contentDir
    ? path.join(contentDir, '.history', 'snapshots')
    : rawPosts
      ? path.join(postsDir, '.history', 'snapshots')
      : path.join(repoRoot, '.history', 'snapshots');

  return { postsDir, historyDir };
}

export async function runSnapshot({
  repoRoot = DEFAULT_REPO_ROOT,
  env = process.env,
  dryRun = false,
  reason = 'snapshot',
} = {}) {
  const { postsDir, historyDir } = resolveSnapshotPaths({ repoRoot, env });
  if (!existsSync(postsDir)) {
    return { postsDir, historyDir, total: 0, created: [], unchanged: 0, skipped: [] };
  }

  const entries = (await readdir(postsDir)).filter((n) => n.endsWith('.md') && !n.startsWith('_')).sort();
  const created = [];
  const skipped = [];
  let unchanged = 0;
  const safeReason = sanitizeReason(reason);

  for (const fileName of entries) {
    const slug = fileName.slice(0, -'.md'.length);
    if (!NAME_RE.test(slug)) {
      skipped.push(fileName);
      continue;
    }

    const postContent = await readFile(path.join(postsDir, fileName), 'utf8');
    const slugDir = path.join(historyDir, slug);
    let existing = [];
    if (existsSync(slugDir)) {
      existing = (await readdir(slugDir))
        .filter((n) => n.endsWith('.md') && !n.startsWith('.'))
        .sort();
    }

    if (existing.length > 0) {
      const latestContent = await readFile(path.join(slugDir, existing[existing.length - 1]), 'utf8');
      if (sha256(latestContent) === sha256(postContent)) {
        unchanged++;
        continue;
      }
    }

    const baseTs = formatTimestamp();
    let snapName = `${baseTs}--${safeReason}.md`;
    if (existsSync(path.join(slugDir, snapName))) {
      for (let i = 1; i <= 99; i++) {
        const candidate = `${baseTs}-${String(i).padStart(2, '0')}--${safeReason}.md`;
        if (!existsSync(path.join(slugDir, candidate))) {
          snapName = candidate;
          break;
        }
      }
    }

    if (!dryRun) {
      await mkdir(slugDir, { recursive: true });
      await atomicWrite(path.join(slugDir, snapName), postContent);
      const updated = (await readdir(slugDir))
        .filter((n) => n.endsWith('.md') && !n.startsWith('.'))
        .sort();
      if (updated.length > MAX_SNAPSHOTS_PER_POST) {
        const excess = updated.slice(0, updated.length - MAX_SNAPSHOTS_PER_POST);
        await Promise.all(excess.map((n) => unlink(path.join(slugDir, n)).catch(() => undefined)));
      }
    }
    created.push({ slug, snapshot: snapName });
  }

  return {
    postsDir,
    historyDir,
    total: entries.length,
    created,
    unchanged,
    skipped,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  (async () => {
    const opts = parseSnapshotArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(`用法：node scripts/snapshot.mjs [--dry-run] [--reason <原因>]

为所有自上次快照后发生改动的文章创建本地还原点（保存在 .history/snapshots/）。`);
      return;
    }
    const result = await runSnapshot({ dryRun: opts.dryRun, reason: opts.reason });
    const prefix = opts.dryRun ? '[dry-run] ' : '';
    console.log(
      `${prefix}扫描 ${result.total} 篇文章：新建快照 ${result.created.length} 份，未变化 ${result.unchanged} 篇` +
        (result.skipped.length ? `，跳过非法文件名 ${result.skipped.length} 篇` : ''),
    );
    for (const item of result.created) {
      console.log(`  + ${item.slug} -> ${item.snapshot}`);
    }
  })().catch((err) => {
    console.error(`快照失败：${err?.message ?? err}`);
    process.exitCode = 1;
  });
}
