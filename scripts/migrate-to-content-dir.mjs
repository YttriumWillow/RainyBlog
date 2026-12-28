#!/usr/bin/env node
// 安全迁移脚本：把仓库内现有的文章、图片与站点配置复制到目标 CONTENT_DIR。
//
// 默认不会覆盖目标目录里已存在的文件（加 --force 才覆盖），也不会删除仓库里的原文件。
// 用法：
//   node scripts/migrate-to-content-dir.mjs [目标目录] [--dry-run] [--force]
//   （不传目标目录时读取 .env / 环境变量里的 CONTENT_DIR）
import { existsSync, realpathSync } from 'node:fs';
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv, OPTIONAL_CONFIG_FILES, resolveLocalDir } from './publish.mjs';

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const DEFAULT_SITE_JSON = {
  title: 'Rainy Blog',
  tagline: '',
  description: '技术、读书、随笔与生活，都放在同一座书架上。',
  author: '',
  links: { github: '' },
  nav: [
    { label: '书架', href: '/' },
    { label: '画廊', href: '/gallery/' },
    { label: '归档', href: '/archive/' },
    { label: '关于', href: '/about/' },
  ],
};

function parseArgs(argv = []) {
  const opts = { target: '', dryRun: false, force: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '-n') opts.dryRun = true;
    else if (arg === '--force' || arg === '-f') opts.force = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg === '--target') opts.target = argv[++i] ?? '';
    else if (arg.startsWith('--target=')) opts.target = arg.slice('--target='.length);
    else if (arg.startsWith('-')) throw new Error(`未知参数：${arg}`);
    else if (!opts.target) opts.target = arg;
    else throw new Error(`多余的参数：${arg}`);
  }
  return opts;
}

async function copyDirectoryEntries(srcDir, destDir, { dryRun, force, filter }) {
  const stats = { copied: [], skipped: [] };
  if (!existsSync(srcDir)) return stats;

  if (!dryRun) await mkdir(destDir, { recursive: true });
  const entries = (await readdir(srcDir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (filter && !filter(entry.name)) continue;
    const src = path.join(srcDir, entry.name);
    const dest = path.join(destDir, entry.name);
    if (existsSync(dest) && !force) {
      stats.skipped.push(entry.name);
      continue;
    }
    if (!dryRun) await copyFile(src, dest);
    stats.copied.push(entry.name);
  }
  return stats;
}

export async function migrateToContentDir({
  repoRoot = DEFAULT_REPO_ROOT,
  target = '',
  env = process.env,
  dryRun = false,
  force = false,
} = {}) {
  const merged = loadEnv(repoRoot, env);
  const rawTarget = target?.trim() || merged.CONTENT_DIR?.trim();
  if (!rawTarget) {
    throw new Error('请通过参数指定目标目录，或在 .env 中设置 CONTENT_DIR');
  }
  const destRoot = resolveLocalDir(rawTarget, repoRoot);

  const srcPosts = path.join(repoRoot, 'src', 'content', 'posts');
  const srcUploads = path.join(repoRoot, 'uploads');
  const srcSiteJson = path.join(repoRoot, 'src', 'data', 'site.json');

  const destPosts = path.join(destRoot, 'posts');
  const destUploads = path.join(destRoot, 'uploads');
  const destSiteJson = path.join(destRoot, 'site.json');

  if (!dryRun) await mkdir(destRoot, { recursive: true });

  const posts = await copyDirectoryEntries(srcPosts, destPosts, {
    dryRun,
    force,
    filter: (name) => name.endsWith('.md'),
  });
  const uploads = await copyDirectoryEntries(srcUploads, destUploads, {
    dryRun,
    force,
    filter: (name) => !name.startsWith('.'),
  });
  const previews = await copyDirectoryEntries(path.join(srcUploads, 'previews'), path.join(destUploads, 'previews'), {
    dryRun, force, filter: name => name.endsWith('.webp') && !name.startsWith('.'),
  });
  const configs = await copyDirectoryEntries(path.dirname(srcSiteJson), destRoot, {
    dryRun, force, filter: name => OPTIONAL_CONFIG_FILES.includes(name),
  });

  let siteAction = 'skipped';
  if (!existsSync(destSiteJson) || force) {
    if (existsSync(srcSiteJson)) {
      if (!dryRun) await copyFile(srcSiteJson, destSiteJson);
      siteAction = 'copied';
    } else {
      if (!dryRun) await writeFile(destSiteJson, JSON.stringify(DEFAULT_SITE_JSON, null, 2) + '\n', 'utf8');
      siteAction = 'initialized';
    }
  }

  return { destRoot, posts, uploads, previews, configs, siteAction };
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
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(`用法：node scripts/migrate-to-content-dir.mjs [目标目录] [--dry-run] [--force]

把仓库里的 posts/、uploads/、site.json、画廊和书架配置安全复制到外部 CONTENT_DIR。
默认跳过目标目录已存在的文件；加 --force 才覆盖。`);
      return;
    }
    const res = await migrateToContentDir({
      target: opts.target,
      dryRun: opts.dryRun,
      force: opts.force,
    });
    const prefix = opts.dryRun ? '[dry-run] ' : '';
    console.log(`${prefix}目标目录：${res.destRoot}`);
    console.log(`  posts/: 复制 ${res.posts.copied.length} 个，跳过 ${res.posts.skipped.length} 个`);
    console.log(`  uploads/: 复制 ${res.uploads.copied.length} 个，跳过 ${res.uploads.skipped.length} 个`);
    console.log(`  图片预览复制 ${res.previews.copied.length} 张，跳过 ${res.previews.skipped.length} 张`);
    console.log(`  画廊与书架配置复制 ${res.configs.copied.length} 份，跳过 ${res.configs.skipped.length} 份`);
    console.log(`  site.json: ${res.siteAction}`);
  })().catch((err) => {
    console.error(`迁移失败：${err?.message ?? err}`);
    process.exitCode = 1;
  });
}
