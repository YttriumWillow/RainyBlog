#!/usr/bin/env node
// 本地 → 服务器一键发布脚本（node scripts/publish.mjs）。
//
// 内容走基于共同版本的 SSH 双向同步，代码单独使用 rsync 或 tar；不镜像删除内容。
// 用法：
//   npm run publish                 # 同步内容（默认 --content）
//   npm run publish -- --dry-run    # 只看计划，不改本地也不改服务器
//   npm run publish -- --code       # 本地构建后上传 dist/ 与 package*.json，并重启服务
//   npm run publish -- --all        # 内容 + 代码
//   npm run publish -- --help
//
// 配置（.env 或环境变量，环境变量优先）：
//   CONTENT_DIR          本地内容目录（如 F:\BlogContent）
//   DEPLOY_HOST          部署服务器（必须填写）
//   DEPLOY_USER          可选 SSH 用户名；不填则交给 ~/.ssh/config 决定
//   DEPLOY_PORT          可选 SSH 端口
//   DEPLOY_CONTENT_DIR   服务器上的内容目录；不填则通过只读 SSH 探测
//   DEPLOY_APP_DIR       服务器上的应用目录（默认 /var/www/blog-src，可被探测覆盖）
//   DEPLOY_SERVICE       systemd 服务名（默认 blog，可被探测覆盖）
//   DEPLOY_SERVICE_USER  可选：服务运行用户，探测到后发布完顺手修正文件属主
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { lstat, readdir, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_HOST = 'blog.example.com';
export const DEFAULT_APP_DIR = '/var/www/blog-src';
export const DEFAULT_SERVICE = 'blog';

/** 内容同步允许的顶层条目（白名单）。.history/ 从来不在其中 */
export const OPTIONAL_CONFIG_FILES = ['shelf-layout.json', 'shelf-display.json', 'gallery.json', 'media.json'];
export const CONTENT_ENTRIES = ['posts', 'uploads', 'working', 'artwork', 'site.json', 'featured.json', ...OPTIONAL_CONFIG_FILES];
/** 代码发布包含的条目 */
export const CODE_ENTRIES = ['dist', 'package.json', 'package-lock.json'];
/** 严格排除的路径段：.history/ 永不上传 */
export const DEFAULT_EXCLUDES = ['.history/', '.git/', 'node_modules/', '.env'];

const EXCLUDED_SEGMENTS = new Set(['.history', '.git', 'node_modules', '.env']);
const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/** 把参数包成 shell 里安全的单个词（用于展示和远端脚本里的路径/用户名） */
export function shellQuote(value) {
  const text = String(value);
  if (text !== '' && /^[A-Za-z0-9_@%+=:,./-]+$/.test(text)) return text;
  return "'" + text.replace(/'/g, "'\\''") + "'";
}

function commandDisplay(argv) {
  return argv.map(shellQuote).join(' ');
}

function indentCommand(display) {
  return display
    .split('\n')
    .map((line, index) => (index === 0 ? `    $ ${line}` : `      ${line}`))
    .join('\n');
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function unique(values) {
  return [...new Set(values)];
}

// ---------------------------------------------------------------------------
// 参数解析
// ---------------------------------------------------------------------------

export function parseArgs(argv = []) {
  const opts = {
    mode: 'content',
    dryRun: false,
    transport: 'auto',
    noProbe: false,
    help: false,
  };
  let explicitMode = null;

  const setMode = (mode) => {
    if (explicitMode && explicitMode !== mode) {
      throw new Error('--content、--code、--all 只能选一个');
    }
    explicitMode = mode;
    opts.mode = mode;
  };

  const setTransport = (value) => {
    if (!value || value.startsWith('-')) {
      throw new Error('--transport 需要一个参数：auto、rsync 或 tar');
    }
    if (!['auto', 'rsync', 'tar'].includes(value)) {
      throw new Error(`不支持的传输方式：${value}（可选 auto、rsync、tar）`);
    }
    opts.transport = value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run' || arg === '-n') {
      opts.dryRun = true;
    } else if (arg === '--content') {
      setMode('content');
    } else if (arg === '--code') {
      setMode('code');
    } else if (arg === '--all') {
      setMode('all');
    } else if (arg === '--no-probe') {
      opts.noProbe = true;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--transport') {
      setTransport(argv[++i]);
    } else if (arg.startsWith('--transport=')) {
      setTransport(arg.slice('--transport='.length));
    } else {
      throw new Error(`未知参数：${arg}（用 --help 查看用法）`);
    }
  }
  return opts;
}

export function formatHelp() {
  return `用法：node scripts/publish.mjs [选项]

通过 SSH 核对两端内容后同步，发现冲突时停止。仅代码上传使用 tar 或 rsync。

选项：
  --dry-run, -n          只展示将要同步的文件和将执行的命令，不做任何修改
  --content              同步文章、图片、站点和精选配置，以及已有的书架配置（默认）
  --code                 本地 npm run build 后上传 dist/ + package*.json 并重启服务
  --all                  先同步内容，再发布代码并重启服务
  --transport <方式>     auto（默认，自动检测 rsync，否则 tar | ssh）、rsync、tar
  --no-probe             跳过对服务器的只读 SSH 探测，直接使用 .env / 默认值
  --help, -h             显示本帮助

环境变量（可写在仓库根目录 .env，环境变量优先）：
  CONTENT_DIR            本地内容目录（--content / --all 必填，例如 F:\\BlogContent）
  DEPLOY_HOST            服务器地址（实际执行必填）
  DEPLOY_USER            可选 SSH 用户名；不填则沿用 ~/.ssh/config
  DEPLOY_PORT            可选 SSH 端口
  DEPLOY_CONTENT_DIR     服务器上的内容目录（内容同步必填）
  DEPLOY_APP_DIR         服务器上的应用目录（默认 ${DEFAULT_APP_DIR}）
  DEPLOY_SERVICE         systemd 服务名（默认 ${DEFAULT_SERVICE}）

内容同步严格排除：${DEFAULT_EXCLUDES.join('、')}（.history/ 永远不会上传）。
每次同步内容前会自动运行 scripts/snapshot.mjs（如果存在）创建本地还原点。
`;
}

// ---------------------------------------------------------------------------
// .env 与环境变量
// ---------------------------------------------------------------------------

export function parseEnvFile(text) {
  const result = {};
  const source = String(text ?? '').replace(/^\uFEFF/, '');

  for (const rawLine of source.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('export ')) line = line.slice(7).trimStart();

    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;

    let valuePart = line.slice(eq + 1).trim();
    let value = '';
    if (valuePart.startsWith('"')) {
      let out = '';
      for (let i = 1; i < valuePart.length; i++) {
        const ch = valuePart[i];
        if (ch === '\\' && i + 1 < valuePart.length) {
          const next = valuePart[++i];
          if (next === 'n') out += '\n';
          else if (next === 'r') out += '\r';
          else if (next === 't') out += '\t';
          else if (next === '"' || next === '\\') out += next;
          // Windows 路径里的 \B 之类保留反斜杠，不吞掉
          else out += '\\' + next;
        } else if (ch === '"') {
          break;
        } else {
          out += ch;
        }
      }
      value = out;
    } else if (valuePart.startsWith("'")) {
      const end = valuePart.indexOf("'", 1);
      value = end === -1 ? valuePart.slice(1) : valuePart.slice(1, end);
    } else {
      const comment = valuePart.search(/\s+#/);
      if (comment !== -1) valuePart = valuePart.slice(0, comment);
      value = valuePart.trim();
    }
    result[key] = value;
  }
  return result;
}

/** 读仓库根目录的 .env，并让进程环境变量覆盖它 */
export function loadEnv(repoRoot, baseEnv = process.env) {
  const env = {};
  const envPath = path.join(repoRoot, '.env');
  if (existsSync(envPath)) {
    // .env 只用来读本地配置，不打印、不上传
    Object.assign(env, parseEnvFile(readFileSync(envPath, 'utf8')));
  }
  for (const [key, value] of Object.entries(baseEnv ?? {})) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

// ---------------------------------------------------------------------------
// 配置解析
// ---------------------------------------------------------------------------

export function resolveLocalDir(raw, repoRoot = process.cwd()) {
  let value = String(raw).trim();
  if (value === '~') value = os.homedir();
  else if (value.startsWith('~/') || value.startsWith('~\\')) {
    value = path.join(os.homedir(), value.slice(2));
  }
  return path.isAbsolute(value) ? path.normalize(value) : path.resolve(repoRoot, value);
}

export function normalizeRemoteDir(raw, base = '/') {
  if (typeof raw !== 'string') throw new Error('远端目录必须是字符串');
  const value = raw.trim();
  if (!value) throw new Error('远端目录不能为空');
  if (/[\0\r\n]/.test(value)) throw new Error('远端目录含有非法字符');
  if (value.includes('\\')) throw new Error(`远端目录请使用 POSIX 路径（/）：${value}`);
  const baseDir = typeof base === 'string' && base.startsWith('/') ? base : '/';
  const joined = value.startsWith('/') ? value : path.posix.join(baseDir, value);
  let cleaned = path.posix.normalize(joined);
  if (cleaned.length > 1) cleaned = cleaned.replace(/\/+$/, '');
  if (!cleaned.startsWith('/')) throw new Error(`远端目录必须是绝对路径：${value}`);
  if (cleaned === '/') throw new Error('远端目录不能是根目录 /');
  return cleaned;
}

function pick(env, key) {
  const value = env?.[key];
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/**
 * 从合并后的环境变量（和可选的服务器只读探测结果）解析发布配置。
 * 环境变量显式设置的值优先于探测结果，探测结果优先于内置默认值。
 */
export function resolveConfig(env = {}, options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  const discovered = options.discovered ?? {};

  const host = pick(env, 'DEPLOY_HOST') ?? DEFAULT_HOST;
  if (/[\0\r\n\s]/.test(host) || host.startsWith('-')) {
    throw new Error(`DEPLOY_HOST 不合法：${host}`);
  }
  const user = pick(env, 'DEPLOY_USER') ?? '';
  if (user && (/[\0\r\n\s]/.test(user) || user.startsWith('-') || user.includes('@'))) {
    throw new Error(`DEPLOY_USER 不合法：${user}`);
  }
  const portRaw = pick(env, 'DEPLOY_PORT') ?? '';
  let port = '';
  if (portRaw) {
    if (!/^\d+$/.test(portRaw)) throw new Error(`DEPLOY_PORT 不合法：${portRaw}`);
    const parsed = Number(portRaw);
    if (parsed < 1 || parsed > 65535) throw new Error(`DEPLOY_PORT 不合法：${portRaw}`);
    port = String(parsed);
  }

  const service = pick(env, 'DEPLOY_SERVICE') ?? discovered.service ?? DEFAULT_SERVICE;
  if (!/^[A-Za-z0-9_.@-]+$/.test(service)) {
    throw new Error(`DEPLOY_SERVICE 不合法：${service}`);
  }

  const appDir = normalizeRemoteDir(
    pick(env, 'DEPLOY_APP_DIR') ?? discovered.appDir ?? DEFAULT_APP_DIR,
    '/',
  );

  let remoteContentRaw = pick(env, 'DEPLOY_CONTENT_DIR') ?? discovered.contentDir;
  if (!remoteContentRaw) {
    // 优先取应用目录旁边的 blog-content；最终仍可被 DEPLOY_CONTENT_DIR 覆盖
    remoteContentRaw = path.posix.join(path.posix.dirname(appDir), 'blog-content');
  }
  const deployContentDir = normalizeRemoteDir(remoteContentRaw, appDir);

  const envServiceUser = pick(env, 'DEPLOY_SERVICE_USER');
  let serviceUser = envServiceUser ?? discovered.serviceUser ?? null;
  if (serviceUser && !/^[A-Za-z0-9_.-]+$/.test(serviceUser)) {
    if (envServiceUser) throw new Error(`DEPLOY_SERVICE_USER 不合法：${serviceUser}`);
    serviceUser = null;
  }

  const contentDirRaw = pick(env, 'CONTENT_DIR') ?? null;
  const contentDir = contentDirRaw ? resolveLocalDir(contentDirRaw, repoRoot) : null;

  return {
    repoRoot,
    host,
    user,
    port,
    sshTarget: user ? `${user}@${host}` : host,
    service,
    serviceUser,
    appDir,
    deployContentDir,
    contentDir,
    contentDirRaw,
    explicit: {
      host: Boolean(pick(env, 'DEPLOY_HOST')),
      user: Boolean(pick(env, 'DEPLOY_USER')),
      port: Boolean(pick(env, 'DEPLOY_PORT')),
      appDir: Boolean(pick(env, 'DEPLOY_APP_DIR')),
      service: Boolean(pick(env, 'DEPLOY_SERVICE')),
      contentDir: Boolean(pick(env, 'DEPLOY_CONTENT_DIR')),
      contentSource: Boolean(pick(env, 'CONTENT_DIR')),
    },
  };
}

export function chooseTransport(requested = 'auto', { localRsync = false, remoteRsync = false } = {}) {
  if (requested === 'rsync' || requested === 'tar') return requested;
  return localRsync && remoteRsync ? 'rsync' : 'tar';
}

// ---------------------------------------------------------------------------
// 排除规则与文件枚举
// ---------------------------------------------------------------------------

/** 路径里任意一段命中 .history / .git / node_modules / .env 就排除 */
export function isExcludedPath(relPath) {
  return String(relPath)
    .split(/[\\/]+/)
    .filter(Boolean)
    .some((segment) => EXCLUDED_SEGMENTS.has(segment));
}

async function walkFiles(rootDir, relDir = '') {
  const files = [];
  let bytes = 0;
  const absDir = relDir ? path.join(rootDir, relDir) : rootDir;
  let dirents;
  try {
    dirents = await readdir(absDir, { withFileTypes: true });
  } catch {
    return { files, bytes };
  }
  dirents.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  for (const dirent of dirents) {
    const rel = relDir ? `${relDir}/${dirent.name}` : dirent.name;
    if (isExcludedPath(rel)) continue;
    if (dirent.isSymbolicLink()) continue;
    const abs = path.join(absDir, dirent.name);
    if (dirent.isDirectory()) {
      const sub = await walkFiles(rootDir, rel);
      files.push(...sub.files);
      bytes += sub.bytes;
    } else if (dirent.isFile()) {
      let size = 0;
      try {
        size = (await stat(abs)).size;
      } catch {
        continue;
      }
      files.push(rel);
      bytes += size;
    }
  }
  files.sort();
  return { files, bytes };
}

/** 列出 CONTENT_DIR 下允许同步的条目（不含 .history/ 等） */
export async function listContentEntries(contentDir) {
  const entries = [];
  const missing = [];
  for (const name of CONTENT_ENTRIES) {
    const sourcePath = path.join(contentDir, name);
    const optionalConfig = OPTIONAL_CONFIG_FILES.includes(name);
    let info;
    try {
      info = optionalConfig ? await lstat(sourcePath) : await stat(sourcePath);
    } catch (error) {
      // 未保存的可选配置保留远端文件，不制造缺失警告。
      if ((optionalConfig || name === 'working' || name === 'artwork') && error.code === 'ENOENT') continue;
      if (optionalConfig) throw error;
      missing.push(name);
      continue;
    }
    if (optionalConfig && !info.isFile()) {
      throw new Error(`内容配置必须是普通文件：${sourcePath}`);
    }
    if (info.isDirectory()) {
      const walked = await walkFiles(sourcePath);
      entries.push({
        name,
        kind: 'dir',
        sourcePath,
        files: walked.files,
        fileCount: walked.files.length,
        bytes: walked.bytes,
      });
    } else if (info.isFile()) {
      entries.push({
        name,
        kind: 'file',
        sourcePath,
        files: [name],
        fileCount: 1,
        bytes: info.size,
      });
    } else {
      missing.push(name);
    }
  }
  return { entries, missing };
}

/** 列出要上传的代码条目（dist/、package.json、package-lock.json） */
export async function listCodeEntries(repoRoot, options = {}) {
  const allowMissingDist = options.allowMissingDist ?? false;
  const entries = [];
  const missing = [];

  for (const name of CODE_ENTRIES) {
    const sourcePath = path.join(repoRoot, name);
    let info = null;
    try {
      info = await stat(sourcePath);
    } catch {
      info = null;
    }

    if (name === 'dist') {
      if (!info || !info.isDirectory()) {
        if (allowMissingDist) {
          entries.push({
            name,
            kind: 'dir',
            sourcePath,
            files: [],
            fileCount: 0,
            bytes: 0,
            pending: true,
          });
        } else {
          missing.push(name);
        }
        continue;
      }
      const walked = await walkFiles(sourcePath);
      entries.push({
        name,
        kind: 'dir',
        sourcePath,
        files: walked.files,
        fileCount: walked.files.length,
        bytes: walked.bytes,
      });
      continue;
    }

    if (!info || !info.isFile()) {
      missing.push(name);
      continue;
    }
    entries.push({
      name,
      kind: 'file',
      sourcePath,
      files: [name],
      fileCount: 1,
      bytes: info.size,
    });
  }
  return { entries, missing };
}

// ---------------------------------------------------------------------------
// 远端只读探测
// ---------------------------------------------------------------------------

function sshBaseArgs(config, options = {}) {
  const args = [];
  if (config.port) args.push('-p', String(config.port));
  if (options.probe) args.push('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8');
  else args.push('-o', 'ConnectTimeout=10');
  return args;
}

/** 生成只读探测脚本：只输出服务 / 目录 / 是否装了 rsync，不打印任何密钥或完整环境变量 */
export function buildProbeScript(config) {
  const candidates = unique([config.service, 'blog', 'newblog', 'new-blog'].filter(Boolean));
  const serviceList = candidates.map(shellQuote).join(' ');
  return `set -u
LC_ALL=C
if command -v rsync >/dev/null 2>&1; then echo "RSYNC=1"; else echo "RSYNC=0"; fi
found=""
unit=""
for svc in ${serviceList}; do
  if systemctl --no-pager cat "$svc" >/dev/null 2>&1; then
    found="$svc"
    unit=$(systemctl --no-pager cat "$svc" 2>/dev/null)
    break
  fi
done
app_dir=""
svc_user=""
if [ -n "$found" ]; then
  echo "SERVICE=$found"
  app_dir=$(printf '%s\\n' "$unit" | sed -n 's/^[[:space:]]*WorkingDirectory=//p' | tail -n 1)
  svc_user=$(printf '%s\\n' "$unit" | sed -n 's/^[[:space:]]*User=//p' | tail -n 1)
  [ -n "$app_dir" ] && echo "APP_DIR=$app_dir"
  [ -n "$svc_user" ] && echo "SERVICE_USER=$svc_user"
  env_files=$(printf '%s\\n' "$unit" | sed -n 's/^[[:space:]]*EnvironmentFile=//p')
  if [ -n "$env_files" ]; then
    old_ifs=$IFS
    IFS='
'
    for ef in $env_files; do
      IFS=$old_ifs
      ef=\${ef#-}
      ef=\${ef#+}
      ef=\${ef#\\"}
      ef=\${ef%\\"}
      ef=\${ef#"'"}; ef=\${ef%"'"}
      [ -n "$ef" ] && [ -r "$ef" ] || { IFS='
'; continue; }
      echo "ENV_FILE=$ef"
      while IFS= read -r line || [ -n "$line" ]; do
        line=$(printf '%s' "$line" | tr -d '\\r' | sed 's/^[[:space:]]*//;s/^export[[:space:]]*//')
        case "$line" in
          CONTENT_DIR=*|BLOG_POSTS_DIR=*)
            key=\${line%%=*}
            val=\${line#*=}
            val=$(printf '%s' "$val" | sed 's/[[:space:]]*$//')
            val=\${val#\\"}; val=\${val%\\"}
            val=\${val#"'"}; val=\${val%"'"}
            echo "ENV_$key=$val"
            ;;
        esac
      done < "$ef"
      IFS='
'
    done
    IFS=$old_ifs
  fi
fi
if [ -z "$app_dir" ]; then
  for d in /var/www/blog-src /var/www/blog /srv/blog /opt/blog; do
    if [ -f "$d/dist/server/entry.mjs" ] || [ -f "$d/package.json" ]; then
      echo "APP_DIR=$d"
      app_dir="$d"
      break
    fi
  done
fi
if [ -z "$app_dir" ]; then
  pid=$(ps -eo pid=,args= 2>/dev/null | grep 'dist/server/entry.mjs' | grep -v grep | awk '{print $1}' | head -n 1 || true)
  if [ -n "$pid" ] && [ -e "/proc/$pid/cwd" ]; then
    d=$(readlink -f "/proc/$pid/cwd" 2>/dev/null || true)
    if [ -n "$d" ]; then echo "APP_DIR=$d"; app_dir="$d"; fi
  fi
fi
content_hit=""
if [ -n "$app_dir" ]; then
  parent=$(dirname "$app_dir")
  for d in "$parent/blog-content" /var/www/blog-content /srv/blog-content /var/lib/blog-content; do
    if [ -d "$d" ]; then echo "CONTENT_CANDIDATE=$d"; content_hit=1; break; fi
  done
fi
if [ -z "$content_hit" ]; then
  for d in /var/www/* /srv/* /opt/*; do
    if [ -d "$d" ] && { [ -f "$d/site.json" ] || [ -f "$d/featured.json" ]; }; then
      echo "CONTENT_CANDIDATE=$d"; break
    fi
  done
fi
`;
}

export function parseProbeOutput(text) {
  const info = {
    service: null,
    serviceUser: null,
    appDir: null,
    appDirs: [],
    envFiles: [],
    env: {},
    contentCandidate: null,
    contentDir: null,
    remoteRsync: false,
  };

  for (const rawLine of String(text ?? '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq);
    const value = line.slice(eq + 1).trim();
    switch (key) {
      case 'RSYNC':
        info.remoteRsync = value === '1';
        break;
      case 'SERVICE':
        if (!info.service && value) info.service = value;
        break;
      case 'SERVICE_USER':
        if (!info.serviceUser && value) info.serviceUser = value;
        break;
      case 'APP_DIR':
        if (value) info.appDirs.push(value);
        break;
      case 'ENV_FILE':
        if (value && !info.envFiles.includes(value)) info.envFiles.push(value);
        break;
      case 'CONTENT_CANDIDATE':
        if (!info.contentCandidate && value) info.contentCandidate = value;
        break;
      default:
        if (key.startsWith('ENV_')) {
          const envKey = key.slice(4);
          if (!(envKey in info.env)) info.env[envKey] = value;
        }
    }
  }

  info.appDir = info.appDirs[0] ?? null;
  const resolveRemote = (value) => {
    if (!value) return null;
    const raw = value.startsWith('/') ? value : path.posix.join(info.appDir || '/', value);
    try {
      return normalizeRemoteDir(raw, info.appDir || '/');
    } catch {
      return null;
    }
  };

  if (info.env.CONTENT_DIR) {
    info.contentDir = resolveRemote(info.env.CONTENT_DIR);
  } else if (info.env.BLOG_POSTS_DIR) {
    const posts = resolveRemote(info.env.BLOG_POSTS_DIR);
    if (posts && posts !== '/') info.contentDir = path.posix.dirname(posts);
  } else if (info.contentCandidate) {
    try {
      info.contentDir = normalizeRemoteDir(info.contentCandidate, '/');
    } catch {
      info.contentDir = null;
    }
  }
  return info;
}

export function probeRemote(config, options = {}) {
  const timeout = options.timeout ?? 15000;
  const script = buildProbeScript(config);
  const argv = ['ssh', ...sshBaseArgs(config, { probe: true }), config.sshTarget, 'sh', '-s'];
  const result = spawnSync(argv[0], argv.slice(1), {
    input: script,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
  });
  if (result.error) {
    if (result.error.code === 'ENOENT') {
      return { ok: false, error: '找不到 ssh 命令（需要安装 OpenSSH 客户端）' };
    }
    return { ok: false, error: result.error.message };
  }
  if (result.status !== 0) {
    const detail = String(result.stderr ?? '')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-2)
      .join(' ');
    return {
      ok: false,
      error: detail ? `ssh 退出码 ${result.status}：${detail}` : `ssh 退出码 ${result.status}`,
    };
  }
  return { ok: true, discovered: parseProbeOutput(result.stdout ?? '') };
}

export function detectLocalRsync() {
  try {
    const result = spawnSync('rsync', ['--version'], {
      stdio: 'ignore',
      timeout: 5000,
      windowsHide: true,
    });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// 命令构造（rsync / tar | ssh）
// ---------------------------------------------------------------------------

function makeSshStdinCommand(config, script, label) {
  const argv = ['ssh', ...sshBaseArgs(config), config.sshTarget, 'sh', '-s'];
  return {
    kind: 'ssh',
    argv,
    input: script,
    display: `${commandDisplay(argv)} <<'SH'\n${script.trimEnd()}\nSH`,
    label,
  };
}

function rsyncRemoteShell(config) {
  return ['ssh', ...sshBaseArgs(config)].map(shellQuote).join(' ');
}

function toRsyncLocalPath(p) {
  return p.replace(/\\/g, '/');
}

function makeEnsureDirsCommand(config, dirs, label = '确保远端目录存在') {
  const script = `set -eu\nmkdir -p -- ${dirs.map(shellQuote).join(' ')}\n`;
  return makeSshStdinCommand(config, script, label);
}

function formatTarPipeDisplay(config, localArgv, script) {
  const sshBase = ['ssh', ...sshBaseArgs(config), config.sshTarget, 'sh', '-s'];
  return `${commandDisplay(localArgv)} | ${commandDisplay(sshBase)} <<'SH'\n${script.trimEnd()}\nSH`;
}

function buildRsyncRsyncEntry(config, entry, options = {}) {
  const target = `${config.sshTarget}:${entry.remotePath}${entry.kind === 'dir' ? '/' : ''}`;
  const source =
    entry.kind === 'dir' ? `${toRsyncLocalPath(entry.sourcePath)}/` : toRsyncLocalPath(entry.sourcePath);
  const argv = ['rsync', '-az'];
  if (entry.kind === 'dir' && options.delete) argv.push('--delete');
  argv.push('--itemize-changes', '-s');
  if (entry.kind === 'dir' && options.excludes) {
    for (const pattern of options.excludes) argv.push('--exclude', pattern);
  }
  argv.push('-e', rsyncRemoteShell(config), '--', source, target);
  return {
    kind: 'rsync',
    argv,
    display: commandDisplay(argv),
    label: `${options.labelPrefix ?? '同步'} ${entry.name}`,
  };
}

export function buildContentCommands(config, entries) {
  return [{
    kind: 'sync',
    entries: entries.map(entry => entry.name),
    display: 'npm run sync -- --apply    # SSH 比对两端内容并保留回退点，冲突时中止',
    target: config.deployContentDir,
  }];
}

function ownerFixLines(config, entries) {
  if (!config.serviceUser) return [];
  const targets = entries.map((entry) => `"$dest/${entry.name}"`).join(' ');
  return [`chown -R ${shellQuote(config.serviceUser)} ${targets} 2>/dev/null || true`];
}

export function buildCodeCommands(config, entries, transport, repoRoot) {
  const commands = [];

  if (transport === 'rsync') {
    const dirs = unique(
      entries.map((entry) => (entry.kind === 'dir' ? entry.remotePath : path.posix.dirname(entry.remotePath))),
    );
    commands.push(makeEnsureDirsCommand(config, dirs, '确保远端应用目录存在'));
    for (const entry of entries) {
      commands.push(
        buildRsyncRsyncEntry(config, entry, {
          delete: entry.kind === 'dir',
          excludes: null,
          labelPrefix: '上传代码',
        }),
      );
    }
    return commands;
  }

  const localArgv = ['tar', '-czf', '-', '-C', repoRoot, '--', ...entries.map((entry) => entry.name)];
  const dirNames = entries.filter((entry) => entry.kind === 'dir').map((entry) => entry.name);
  const fileNames = entries.filter((entry) => entry.kind === 'file').map((entry) => entry.name);
  const script = buildCodeTarScript(config, dirNames, fileNames, entries);
  const sshArgv = ['ssh', ...sshBaseArgs(config), config.sshTarget, 'sh', '-c', shellQuote(script)];

  commands.push({
    kind: 'tar-pipe',
    localArgv,
    sshArgv,
    remoteScript: script,
    display: formatTarPipeDisplay(config, localArgv, script),
    label: 'tar | ssh 上传代码',
  });
  return commands;
}

function buildCodeTarScript(config, dirNames, fileNames, entries) {
  const lines = [
    'set -eu',
    `dest=${shellQuote(config.appDir)}`,
    'stage="$dest/.publish-stage-$$"',
    'mkdir -p "$dest"',
    'mkdir "$stage"',
    'cleanup() { rm -rf "$stage"; }',
    'trap cleanup EXIT',
    'tar -xzf - -C "$stage"',
    'chmod -R u+rwX,go+rX "$stage" 2>/dev/null || true',
  ];

  if (dirNames.length > 0) {
    lines.push(
      `for name in ${dirNames.join(' ')}; do`,
      '  if [ -d "$stage/$name" ]; then',
      '    old="$dest/.publish-old-$name"',
      '    rm -rf "$old"',
      '    if [ -e "$dest/$name" ]; then mv "$dest/$name" "$old"; fi',
      '    if mv "$stage/$name" "$dest/$name"; then',
      '      rm -rf "$old"',
      '    else',
      '      if [ -e "$old" ]; then mv "$old" "$dest/$name"; fi',
      '      exit 1',
      '    fi',
      '  fi',
      'done',
    );
  }
  if (fileNames.length > 0) {
    lines.push(
      `for name in ${fileNames.join(' ')}; do`,
      '  if [ -f "$stage/$name" ]; then',
      '    mv -f "$stage/$name" "$dest/$name"',
      '  fi',
      'done',
    );
  }
  lines.push(...ownerFixLines(config, entries));
  return lines.join('\n') + '\n';
}

export function buildRestartCommand(config) {
  const service = shellQuote(config.service);
  const script = [
    'set -e',
    'if [ "$(id -u)" -eq 0 ]; then',
    `  systemctl restart ${service}`,
    'else',
    `  sudo -n systemctl restart ${service} 2>/dev/null || systemctl restart ${service}`,
    'fi',
    'sleep 1',
    `systemctl is-active --quiet ${service}`,
    '',
  ].join('\n');
  const argv = ['ssh', ...sshBaseArgs(config), config.sshTarget, 'sh', '-s'];
  return {
    kind: 'ssh',
    argv,
    input: script,
    display: `${commandDisplay(argv)} <<'SH'\n${script.trimEnd()}\nSH`,
    label: `重启服务 ${config.service}`,
  };
}

// ---------------------------------------------------------------------------
// 发布计划
// ---------------------------------------------------------------------------

export async function buildPlan(input) {
  const { mode = 'content', dryRun = false, config, transport = 'tar', alreadyBuilt = false } = input;
  if (!config) throw new Error('缺少发布配置');
  const repoRoot = input.repoRoot ?? config.repoRoot;
  const wantsContent = mode === 'content' || mode === 'all';
  const wantsCode = mode === 'code' || mode === 'all';
  if (!wantsContent && !wantsCode) throw new Error(`未知发布模式：${mode}`);

  const warnings = [];
  let snapshotStep = null;
  let buildStep = null;
  let contentStep = null;
  let codeStep = null;
  let restartStep = null;
  let contentPlan = null;
  let codePlan = null;

  if (wantsContent) {
    if (!config.contentDir) {
      throw new Error('未设置 CONTENT_DIR：请在 .env 或环境变量里指定内容目录（例如 F:\\BlogContent）');
    }
    let info;
    try {
      info = await stat(config.contentDir);
    } catch {
      throw new Error(`内容目录不存在：${config.contentDir}`);
    }
    if (!info.isDirectory()) throw new Error(`CONTENT_DIR 不是目录：${config.contentDir}`);

    const { entries, missing } = await listContentEntries(config.contentDir);
    if (entries.length === 0) {
      throw new Error(
        `内容目录里没有可发布的条目（${CONTENT_ENTRIES.join('、')}）：${config.contentDir}`,
      );
    }
    for (const name of missing) warnings.push(`内容目录缺少 ${name}，本次跳过`);

    const entriesWithRemote = entries.map((entry) => ({
      ...entry,
      remotePath: path.posix.join(config.deployContentDir, entry.name),
    }));
    const commands = buildContentCommands(config, entriesWithRemote);
    const snapshotPath = path.join(repoRoot, 'scripts', 'snapshot.mjs');
    const snapshotAvailable = existsSync(snapshotPath);

    snapshotStep = {
      type: 'snapshot',
      available: snapshotAvailable,
      argv: [process.execPath, snapshotPath],
      display: 'node scripts/snapshot.mjs',
      cwd: repoRoot,
    };
    contentPlan = {
      sourceDir: config.contentDir,
      remoteDir: config.deployContentDir,
      entries: entriesWithRemote,
      missing,
      excludes: DEFAULT_EXCLUDES,
      snapshotAvailable,
      historyPresent: existsSync(path.join(config.contentDir, '.history')),
      commands,
    };
    contentStep = {
      type: 'sync-content',
      transport,
      entries: entriesWithRemote,
      missing,
      commands,
    };
  }

  if (wantsCode) {
    const codeInfo = await listCodeEntries(repoRoot, { allowMissingDist: dryRun });
    const distEntry = codeInfo.entries.find((entry) => entry.name === 'dist');
    const distMissing = !distEntry || Boolean(distEntry.pending);
    if (distMissing && !dryRun) {
      throw new Error(`构建产物 dist/ 不存在：${path.join(repoRoot, 'dist')}`);
    }
    const missingFiles = codeInfo.missing.filter((name) => name !== 'dist');
    if (missingFiles.includes('package.json')) {
      throw new Error(`找不到 package.json：${repoRoot}`);
    }
    for (const name of missingFiles) warnings.push(`仓库缺少 ${name}，本次跳过`);
    if (distMissing && dryRun) {
      warnings.push('dist/ 尚未构建：--dry-run 只列出构建后会上传的目录');
    }

    const entriesWithRemote = codeInfo.entries.map((entry) => ({
      ...entry,
      remotePath: path.posix.join(config.appDir, entry.name),
    }));
    const commands = buildCodeCommands(config, entriesWithRemote, transport, repoRoot);

    buildStep = {
      type: 'build',
      command: 'npm run build',
      argv: ['npm', 'run', 'build'],
      cwd: repoRoot,
      done: Boolean(alreadyBuilt),
    };
    codePlan = {
      repoRoot,
      appDir: config.appDir,
      entries: entriesWithRemote,
      missing: missingFiles,
      distMissing,
      commands,
    };
    codeStep = {
      type: 'sync-code',
      transport,
      entries: entriesWithRemote,
      missing: missingFiles,
      commands,
    };
    restartStep = {
      type: 'restart',
      service: config.service,
      command: buildRestartCommand(config),
    };
  }

  const steps = [];
  if (snapshotStep) steps.push(snapshotStep);
  if (buildStep) steps.push(buildStep);
  if (contentStep) steps.push(contentStep);
  if (codeStep) steps.push(codeStep);
  if (restartStep) steps.push(restartStep);

  return {
    mode,
    dryRun,
    transport,
    config,
    repoRoot,
    steps,
    warnings,
    content: contentPlan,
    code: codePlan,
  };
}

export function formatPlan(plan, options = {}) {
  const dryRun = options.dryRun ?? plan.dryRun;
  const config = plan.config;
  const lines = [];
  lines.push(dryRun ? '发布计划（--dry-run：只展示，不修改本地或服务器）' : '发布计划');
  lines.push(`  目标服务器：${config.sshTarget}`);
  if (plan.code) lines.push(`  代码传输：${plan.transport === 'rsync' ? 'rsync' : 'tar | ssh（Windows 无需 rsync）'}`);
  lines.push(`  远端内容目录：${config.deployContentDir}`);
  lines.push(`  远端应用目录：${config.appDir}（服务 ${config.service}）`);
  if (plan.content) {
    lines.push(`  本地内容目录：${plan.content.sourceDir}`);
  }
  lines.push('');

  let index = 1;
  for (const step of plan.steps) {
    const prefix = `[${index++}/${plan.steps.length}]`;
    if (step.type === 'snapshot') {
      if (step.available) {
        lines.push(`${prefix} 本地快照：node scripts/snapshot.mjs`);
        if (dryRun) lines.push('    发布前会先创建本地快照，失败则停止');
      } else {
        lines.push(`${prefix} 本地快照：跳过（scripts/snapshot.mjs 尚未安装）`);
      }
    } else if (step.type === 'build') {
      lines.push(`${prefix} 本地构建：npm run build${step.done ? '（已完成）' : ''}`);
    } else if (step.type === 'sync-content') {
      lines.push(`${prefix} 同步内容 -> ${config.sshTarget}:${config.deployContentDir}`);
      lines.push(`    排除：${DEFAULT_EXCLUDES.join('、')}（.history/ 永远不会上传）`);
      for (const entry of step.entries) {
        const label = entry.kind === 'dir' ? `${entry.name}/` : entry.name;
        lines.push(
          `    - ${label}（${entry.fileCount} 个文件，${formatBytes(entry.bytes)}） -> ${entry.remotePath}`,
        );
        if (dryRun && entry.kind === 'dir') {
          const prefixPath = `${entry.name}/`;
          for (const file of entry.files) lines.push(`        ${prefixPath}${file}`);
        }
      }
      if (step.missing.length > 0) {
        lines.push(`    本地不存在、跳过：${step.missing.join('、')}`);
      }
      for (const command of step.commands) lines.push(indentCommand(command.display));
    } else if (step.type === 'sync-code') {
      lines.push(`${prefix} 上传代码 -> ${config.sshTarget}:${config.appDir}`);
      for (const entry of step.entries) {
        if (entry.pending) {
          lines.push(`    - ${entry.name}/（构建后生成） -> ${entry.remotePath}`);
          continue;
        }
        const label = entry.kind === 'dir' ? `${entry.name}/` : entry.name;
        lines.push(
          `    - ${label}（${entry.fileCount} 个文件，${formatBytes(entry.bytes)}） -> ${entry.remotePath}`,
        );
        if (dryRun && entry.kind === 'dir') {
          const prefixPath = `${entry.name}/`;
          for (const file of entry.files) lines.push(`        ${prefixPath}${file}`);
        }
      }
      if (step.missing.length > 0) {
        lines.push(`    仓库缺少、跳过：${step.missing.join('、')}`);
      }
      for (const command of step.commands) lines.push(indentCommand(command.display));
    } else if (step.type === 'restart') {
      lines.push(`${prefix} 重启服务：${config.service}`);
      lines.push(indentCommand(step.command.display));
    }
  }

  if (plan.warnings.length > 0) {
    lines.push('');
    lines.push('提示：');
    for (const warning of plan.warnings) lines.push(`  - ${warning}`);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// 执行
// ---------------------------------------------------------------------------

function runProcess(cmd, args, options = {}) {
  const { cwd, env, input, shell = false } = options;
  return new Promise((resolve, reject) => {
    const stdio = input !== undefined ? ['pipe', 'inherit', 'inherit'] : 'inherit';
    const child = spawn(cmd, args, { cwd, env, shell, stdio, windowsHide: true });
    let settled = false;
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
    if (input !== undefined) {
      child.stdin.on('error', () => {});
      child.stdin.end(input);
    }
    child.on('close', (code, signal) => {
      if (settled) return;
      settled = true;
      if (code === 0) resolve();
      else reject(new Error(`${cmd} 执行失败（退出码 ${code ?? signal ?? '未知'}）`));
    });
  });
}

function runTarPipe(localArgv, sshArgv, options = {}) {
  const { env } = options;
  return new Promise((resolve, reject) => {
    let tar;
    let ssh;
    try {
      tar = spawn(localArgv[0], localArgv.slice(1), {
        stdio: ['ignore', 'pipe', 'inherit'],
        windowsHide: true,
        env,
      });
      ssh = spawn(sshArgv[0], sshArgv.slice(1), {
        stdio: ['pipe', 'inherit', 'inherit'],
        windowsHide: true,
        env,
      });
    } catch (error) {
      reject(error);
      return;
    }

    let tarExit = null;
    let sshExit = null;
    let spawnError = null;
    let finished = false;

    const finish = () => {
      if (finished || tarExit === null || sshExit === null) return;
      finished = true;
      if (spawnError) {
        const missing = spawnError.path || spawnError.message;
        reject(
          new Error(
            spawnError.code === 'ENOENT'
              ? `找不到可执行文件：${missing}（Windows 请确认系统自带 tar 与 OpenSSH ssh 在 PATH 中）`
              : spawnError.message,
          ),
        );
        return;
      }
      if (tarExit !== 0) {
        reject(new Error(`本地 tar 执行失败（退出码 ${tarExit}）`));
        return;
      }
      if (sshExit !== 0) {
        reject(new Error(`远端解包失败（退出码 ${sshExit}）`));
        return;
      }
      resolve();
    };

    tar.on('error', (error) => {
      spawnError = spawnError ?? error;
      tarExit = tarExit ?? -1;
      try {
        ssh.kill();
      } catch {}
      finish();
    });
    ssh.on('error', (error) => {
      spawnError = spawnError ?? error;
      sshExit = sshExit ?? -1;
      try {
        tar.kill();
      } catch {}
      finish();
    });
    tar.stdout.on('error', () => {});
    ssh.stdin.on('error', () => {
      try {
        tar.kill();
      } catch {}
    });
    tar.on('close', (code) => {
      tarExit = code === null ? -1 : code;
      finish();
    });
    ssh.on('close', (code) => {
      sshExit = code === null ? -1 : code;
      if (tarExit === null) {
        try {
          tar.kill();
        } catch {}
      }
      finish();
    });
    tar.stdout.pipe(ssh.stdin);
  });
}

async function runNpmBuild(repoRoot, env) {
  if (process.platform === 'win32') {
    await runProcess('npm run build', [], { cwd: repoRoot, env, shell: true });
  } else {
    await runProcess('npm', ['run', 'build'], { cwd: repoRoot, env });
  }
}

async function runCommand(command, env) {
  try {
    if (command.kind === 'ssh') {
      await runProcess(command.argv[0], command.argv.slice(1), { input: command.input, env });
    } else if (command.kind === 'tar-pipe') {
      await runTarPipe(command.localArgv, command.sshArgv, { env });
    } else if (command.kind === 'local' || command.kind === 'rsync') {
      await runProcess(command.argv[0], command.argv.slice(1), { cwd: command.cwd, env });
    } else {
      throw new Error(`未知命令类型：${command.kind}`);
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      const missing = error.path || command.argv?.[0] || command.localArgv?.[0] || '命令';
      throw new Error(`找不到可执行文件：${missing}（请确认已安装并在 PATH 中）`);
    }
    throw error;
  }
}

export async function executePlan(plan, options = {}) {
  const env = options.env ?? process.env;
  for (const step of plan.steps) {
    if (step.type === 'snapshot') {
      if (!step.available) {
        console.log('跳过本地快照：scripts/snapshot.mjs 尚未安装。');
        continue;
      }
      console.log('正在创建本地快照…');
      try {
        await runProcess(step.argv[0], step.argv.slice(1), { cwd: step.cwd, env });
        console.log('  本地快照已创建。');
      } catch (error) {
        throw new Error('本地快照失败，已停止发布。' + error.message);
      }
    } else if (step.type === 'build') {
      if (step.done) {
        console.log('本地构建已完成。');
        continue;
      }
      console.log('正在本地构建（npm run build）…');
      try {
        await runNpmBuild(step.cwd, env);
      } catch (error) {
        throw new Error(`本地构建失败：${error.message}`);
      }
    } else if (step.type === 'sync-content') {
      const { syncContent } = await import('./sync.mjs');
      await syncContent(plan.config, { apply:true });
    } else if (step.type === 'sync-code') {
      console.log(`正在上传代码 -> ${plan.config.sshTarget}:${plan.config.appDir} …`);
      try {
        for (const command of step.commands) await runCommand(command, env);
      } catch (error) {
        throw new Error(`上传代码失败：${error.message}`);
      }
      console.log('  代码已上传。');
    } else if (step.type === 'restart') {
      console.log(`正在重启服务 ${plan.config.service} …`);
      try {
        await runCommand(step.command, env);
      } catch (error) {
        throw new Error(
          `重启服务失败：${error.message}（可在服务器上查看 journalctl -u ${plan.config.service} -n 50）`,
        );
      }
      console.log(`  服务 ${plan.config.service} 已重启并通过存活检查。`);
    }
  }
}

// ---------------------------------------------------------------------------
// CLI 入口
// ---------------------------------------------------------------------------

function buildChildEnv(env, config) {
  const childEnv = { ...process.env, ...(env ?? {}) };
  if (config.contentDir) childEnv.CONTENT_DIR = config.contentDir;
  return childEnv;
}

export async function main(argv = process.argv.slice(2), options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? DEFAULT_REPO_ROOT);
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    console.error(`参数错误：${error.message}`);
    return 1;
  }
  if (opts.help) {
    console.log(formatHelp());
    return 0;
  }

  const env = loadEnv(repoRoot, options.processEnv ?? process.env);
  const wantsContent = opts.mode === 'content' || opts.mode === 'all';
  const wantsCode = opts.mode === 'code' || opts.mode === 'all';

  let initial;
  try {
    initial = resolveConfig(env, { repoRoot });
  } catch (error) {
    console.error(`配置错误：${error.message}`);
    return 1;
  }

  if (!opts.dryRun && (!initial.explicit.host || initial.host === DEFAULT_HOST)) {
    console.error('请为真实发布设置 DEPLOY_HOST。');
    return 1;
  }
  if (!opts.dryRun && (initial.appDir === '/' || initial.appDir === initial.deployContentDir ||
      initial.deployContentDir.startsWith(initial.appDir + '/dist/'))) {
    console.error('应用和内容目录重叠，已停止。');
    return 1;
  }
  const needsDiscoveredContent = wantsContent && !initial.explicit.contentDir;
  const needsDiscoveredCode = wantsCode && (!initial.explicit.appDir || !initial.explicit.service);
  const needsRemoteRsync = wantsCode && opts.transport === 'auto';
  const shouldProbe =
    !opts.noProbe &&
    options.probe !== false &&
    (needsDiscoveredContent || needsDiscoveredCode || needsRemoteRsync);

  let discovered = {};
  let probeError = null;
  let probeAttempted = false;

  if (shouldProbe) {
    probeAttempted = true;
    if (!opts.dryRun) console.log(`正在通过 SSH 只读探测 ${initial.sshTarget} 的部署布局…`);
    const result = options.probeResult ?? probeRemote(initial);
    if (result.ok) {
      discovered = result.discovered ?? {};
    } else {
      probeError = result.error || 'SSH 探测失败';
    }
  } else if (opts.noProbe && (needsDiscoveredContent || needsDiscoveredCode || needsRemoteRsync)) {
    probeError = '已跳过 SSH 探测（--no-probe）';
  }

  let config;
  try {
    config = resolveConfig(env, { repoRoot, discovered });
  } catch (error) {
    console.error(`配置错误：${error.message}`);
    return 1;
  }

  if (!opts.dryRun && probeError && (needsDiscoveredContent || needsDiscoveredCode)) {
    console.error(`无法确定服务器部署目录：${probeError}`);
    const needed = [];
    if (needsDiscoveredContent) needed.push('DEPLOY_CONTENT_DIR');
    if (wantsCode && !initial.explicit.appDir) needed.push('DEPLOY_APP_DIR');
    if (wantsCode && !initial.explicit.service) needed.push('DEPLOY_SERVICE');
    console.error(`为避免写到错误目录，请检查 SSH 连接，或在 .env 里设置：${needed.join('、')}`);
    return 1;
  }

  if (probeError && (opts.dryRun || !(needsDiscoveredContent || needsDiscoveredCode))) {
    if (opts.noProbe) {
      console.warn('提示：已跳过 SSH 探测，使用 .env / 默认值生成计划。');
    } else {
      console.warn(`提示：无法只读探测服务器（${probeError}），使用 .env / 默认值生成计划。`);
    }
  }

  const localRsync = wantsCode && (options.localRsync ?? detectLocalRsync());
  const remoteRsync = Boolean(discovered.remoteRsync);
  const transport = chooseTransport(opts.transport, { localRsync, remoteRsync });

  if (opts.transport === 'rsync' && probeAttempted && !probeError && !remoteRsync) {
    console.error('服务器上没有 rsync；请去掉 --transport rsync，或改用 --transport tar。');
    return 1;
  }

  const childEnv = buildChildEnv(env, config);

  let alreadyBuilt = false;
  if (wantsCode && !opts.dryRun) {
    console.log('正在本地构建（npm run build）…');
    try {
      await runNpmBuild(repoRoot, childEnv);
    } catch (error) {
      console.error(`构建失败，已中止发布（服务器没有改动）：${error.message}`);
      return 1;
    }
    alreadyBuilt = true;
  }

  let plan;
  try {
    plan = await buildPlan({
      mode: opts.mode,
      dryRun: opts.dryRun,
      config,
      transport,
      repoRoot,
      alreadyBuilt,
    });
  } catch (error) {
    console.error(`无法生成发布计划：${error.message}`);
    return 1;
  }
  plan.discovered = { probed: probeAttempted, ...discovered };
  if (probeError) plan.discovered.error = probeError;

  console.log(formatPlan(plan, { dryRun: opts.dryRun }));

  if (opts.dryRun) return 0;

  try {
    await executePlan(plan, { env: childEnv });
  } catch (error) {
    console.error(`\n发布失败：${error.message}`);
    return 1;
  }
  console.log('\n发布完成。');
  return 0;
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
  main()
    .then((code) => {
      if (typeof code === 'number' && code !== 0) process.exitCode = code;
    })
    .catch((error) => {
      console.error(`发布失败：${error?.message ?? error}`);
      process.exitCode = 1;
    });
}
