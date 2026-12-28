import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  buildPlan,
  buildProbeScript,
  buildRestartCommand,
  chooseTransport,
  DEFAULT_EXCLUDES,
  formatPlan,
  isExcludedPath,
  listContentEntries,
  loadEnv,
  normalizeRemoteDir,
  parseArgs,
  parseEnvFile,
  parseProbeOutput,
  resolveConfig,
} from '../scripts/publish.mjs';

let tmp: string;
let contentDir: string;
let repoRoot: string;

const PROJECT_ROOT = path.resolve(import.meta.dirname, '..');

async function seedContent(dir: string) {
  await mkdir(path.join(dir, 'posts', 'notes'), { recursive: true });
  await mkdir(path.join(dir, 'uploads'), { recursive: true });
  await mkdir(path.join(dir, 'posts', '.history'), { recursive: true });
  await mkdir(path.join(dir, '.history', '2026-12-17'), { recursive: true });
  await mkdir(path.join(dir, '.git'), { recursive: true });
  await mkdir(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
  await mkdir(path.join(dir, 'uploads', 'node_modules'), { recursive: true });

  await writeFile(path.join(dir, 'posts', 'a.md'), '---\ntitle: A\n---\n正文\n');
  await writeFile(path.join(dir, 'posts', 'notes', 'b.md'), '---\ntitle: B\n---\n正文\n');
  await writeFile(path.join(dir, 'posts', '.env'), 'SHOULD_NOT_SYNC=1\n');
  await writeFile(path.join(dir, 'posts', '.history', 'old.md'), '旧版本，不应上传\n');
  await writeFile(path.join(dir, '.history', '2026-12-17', 'snapshot.json'), '{}\n');
  await writeFile(path.join(dir, '.git', 'config'), '[core]\n');
  await writeFile(path.join(dir, 'node_modules', 'pkg', 'index.js'), '');
  await writeFile(path.join(dir, 'uploads', 'pic.png'), 'png-bytes');
  await writeFile(path.join(dir, 'uploads', 'node_modules', 'junk.js'), '');
  await writeFile(path.join(dir, 'site.json'), '{"name":"测试"}\n');
  await writeFile(path.join(dir, 'featured.json'), '[]\n');
  await writeFile(path.join(dir, '.env'), 'DEPLOY_HOST=should-not-be-read\n');
  await writeFile(path.join(dir, 'secret.md'), '白名单之外，不应上传\n');
}

async function seedCode(root: string) {
  await mkdir(path.join(root, 'dist', 'server'), { recursive: true });
  await mkdir(path.join(root, 'dist', 'client', '_astro'), { recursive: true });
  await writeFile(path.join(root, 'dist', 'server', 'entry.mjs'), 'export {};\n');
  await writeFile(path.join(root, 'dist', 'client', '_astro', 'app.js'), 'console.log(1);\n');
  await writeFile(path.join(root, 'package.json'), '{"name":"newblog"}\n');
  await writeFile(path.join(root, 'package-lock.json'), '{}\n');
}

function contentConfig(extra: Record<string, string> = {}) {
  return resolveConfig(
    {
      CONTENT_DIR: contentDir,
      DEPLOY_HOST: 'example.test',
      DEPLOY_CONTENT_DIR: '/var/www/blog-content',
      ...extra,
    },
    { repoRoot },
  );
}

function fullConfig(extra: Record<string, string> = {}) {
  return resolveConfig(
    {
      CONTENT_DIR: contentDir,
      DEPLOY_HOST: 'example.test',
      DEPLOY_CONTENT_DIR: '/var/www/blog-content',
      DEPLOY_APP_DIR: '/srv/blog',
      DEPLOY_SERVICE: 'newblog',
      ...extra,
    },
    { repoRoot },
  );
}

function cliEnv(extra: Record<string, string>) {
  return {
    ...process.env,
    DEPLOY_USER: '',
    DEPLOY_PORT: '',
    ...extra,
  };
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), 'blog-publish-'));
  contentDir = path.join(tmp, 'BlogContent');
  repoRoot = path.join(tmp, 'repo');
  await seedContent(contentDir);
  await mkdir(path.join(repoRoot, 'scripts'), { recursive: true });
});

afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe('CLI 参数解析', () => {
  it('默认是 --content，不 dry-run，传输方式 auto', () => {
    expect(parseArgs([])).toMatchObject({
      mode: 'content',
      dryRun: false,
      transport: 'auto',
      noProbe: false,
      help: false,
    });
  });

  it('支持 --dry-run、--content、--code、--all', () => {
    expect(parseArgs(['--dry-run'])).toMatchObject({ mode: 'content', dryRun: true });
    expect(parseArgs(['-n', '--content'])).toMatchObject({ mode: 'content', dryRun: true });
    expect(parseArgs(['--code'])).toMatchObject({ mode: 'code', dryRun: false });
    expect(parseArgs(['--all', '--dry-run'])).toMatchObject({ mode: 'all', dryRun: true });
    expect(parseArgs(['--help'])).toMatchObject({ help: true });
  });

  it('支持 --transport 和 --no-probe', () => {
    expect(parseArgs(['--transport', 'tar']).transport).toBe('tar');
    expect(parseArgs(['--transport=rsync']).transport).toBe('rsync');
    expect(parseArgs(['--no-probe']).noProbe).toBe(true);
  });

  it('非法组合和未知参数直接报错', () => {
    expect(() => parseArgs(['--content', '--code'])).toThrow(/只能选一个/);
    expect(() => parseArgs(['--bogus'])).toThrow(/未知参数/);
    expect(() => parseArgs(['--transport'])).toThrow(/需要一个参数/);
    expect(() => parseArgs(['--transport', 'ftp'])).toThrow(/不支持的传输方式/);
  });
});

describe('.env 解析', () => {
  it('支持注释、export、引号和行内注释，同时保留 Windows 路径反斜杠', () => {
    const parsed = parseEnvFile(
      [
        '\uFEFF# 注释',
        'SITE_URL=https://blog.example.com',
        'export CONTENT_DIR=F:\\BlogContent',
        'WIN_DOUBLE="F:\\BlogContent"',
        "WIN_SINGLE='F:\\BlogContent'",
        'INLINE=value # 行内注释',
        'HASH=value#keep',
        'EMPTY=',
        'QUOTED="hello world" # 后面是注释',
        'MALFORMED LINE',
      ].join('\r\n'),
    ) as Record<string, string>;
    expect(parsed.SITE_URL).toBe('https://blog.example.com');
    expect(parsed.CONTENT_DIR).toBe('F:\\BlogContent');
    expect(parsed.WIN_DOUBLE).toBe('F:\\BlogContent');
    expect(parsed.WIN_SINGLE).toBe('F:\\BlogContent');
    expect(parsed.INLINE).toBe('value');
    expect(parsed.HASH).toBe('value#keep');
    expect(parsed.EMPTY).toBe('');
    expect(parsed.QUOTED).toBe('hello world');
  });

  it('loadEnv 读取仓库根目录 .env，但进程环境变量优先', async () => {
    await writeFile(
      path.join(repoRoot, '.env'),
      'CONTENT_DIR=from-file\nDEPLOY_HOST=file.example\nDEPLOY_SERVICE=file-svc\n',
    );
    const env = loadEnv(repoRoot, { DEPLOY_HOST: 'env.example', PATH: 'x' }) as Record<string, string>;
    expect(env.CONTENT_DIR).toBe('from-file');
    expect(env.DEPLOY_HOST).toBe('env.example');
    expect(env.DEPLOY_SERVICE).toBe('file-svc');
  });
});

describe('配置解析', () => {
  it('默认值：blog.example.com、blog 服务、/var/www/blog-src、同级的 blog-content', () => {
    const config = resolveConfig({}, { repoRoot });
    expect(config.host).toBe('blog.example.com');
    expect(config.sshTarget).toBe('blog.example.com');
    expect(config.user).toBe('');
    expect(config.port).toBe('');
    expect(config.service).toBe('blog');
    expect(config.appDir).toBe('/var/www/blog-src');
    expect(config.deployContentDir).toBe('/var/www/blog-content');
    expect(config.contentDir).toBeNull();
  });

  it('读取 CONTENT_DIR（绝对路径/相对路径都解析成本地绝对路径）', () => {
    const absolute = resolveConfig({ CONTENT_DIR: contentDir }, { repoRoot });
    expect(absolute.contentDir).toBe(path.normalize(contentDir));

    const relative = resolveConfig({ CONTENT_DIR: 'BlogContent' }, { repoRoot });
    expect(relative.contentDir).toBe(path.resolve(repoRoot, 'BlogContent'));
  });

  it('DEPLOY_USER / DEPLOY_HOST / DEPLOY_PORT 组成 SSH 目标', () => {
    const config = resolveConfig(
      { DEPLOY_HOST: 'blog.example.com', DEPLOY_USER: 'deploy', DEPLOY_PORT: '2222' },
      { repoRoot },
    );
    expect(config.host).toBe('blog.example.com');
    expect(config.sshTarget).toBe('deploy@blog.example.com');
    expect(config.port).toBe('2222');
  });

  it('探测结果填充未显式配置的项，环境变量覆盖探测结果', () => {
    const discovered = {
      service: 'detected-svc',
      appDir: '/srv/detected-app',
      contentDir: '/srv/detected-content',
      serviceUser: 'git',
    };
    const config = resolveConfig({}, { repoRoot, discovered });
    expect(config.service).toBe('detected-svc');
    expect(config.appDir).toBe('/srv/detected-app');
    expect(config.deployContentDir).toBe('/srv/detected-content');
    expect(config.serviceUser).toBe('git');
    expect(config.explicit.service).toBe(false);

    const overridden = resolveConfig(
      { DEPLOY_SERVICE: 'env-svc', DEPLOY_APP_DIR: '/opt/blog', DEPLOY_CONTENT_DIR: '/opt/content' },
      { repoRoot, discovered },
    );
    expect(overridden.service).toBe('env-svc');
    expect(overridden.appDir).toBe('/opt/blog');
    expect(overridden.deployContentDir).toBe('/opt/content');
    expect(overridden.explicit.contentDir).toBe(true);
  });

  it('拒绝危险或非法的远端路径 / 服务名', () => {
    expect(normalizeRemoteDir('/var/www/blog-content/')).toBe('/var/www/blog-content');
    expect(normalizeRemoteDir('blog-content', '/var/www')).toBe('/var/www/blog-content');
    expect(() => normalizeRemoteDir('/')).toThrow(/根目录/);
    expect(() => normalizeRemoteDir('F:\\BlogContent')).toThrow(/POSIX/);
    expect(() => resolveConfig({ DEPLOY_SERVICE: 'blog; rm -rf /' })).toThrow(/DEPLOY_SERVICE/);
    expect(() => resolveConfig({ DEPLOY_CONTENT_DIR: '/' })).toThrow(/根目录/);
    expect(() => resolveConfig({ DEPLOY_HOST: '-oProxyCommand=evil' })).toThrow(/DEPLOY_HOST/);
  });
});

describe('传输方式选择', () => {
  it('只有本机和远端都有 rsync 才用 rsync，否则回退 tar', () => {
    expect(chooseTransport()).toBe('tar');
    expect(chooseTransport('auto', { localRsync: false, remoteRsync: true })).toBe('tar');
    expect(chooseTransport('auto', { localRsync: true, remoteRsync: false })).toBe('tar');
    expect(chooseTransport('auto', { localRsync: true, remoteRsync: true })).toBe('rsync');
    expect(chooseTransport('tar', { localRsync: true, remoteRsync: true })).toBe('tar');
    expect(chooseTransport('rsync', { localRsync: false, remoteRsync: false })).toBe('rsync');
  });
});

describe('排除规则与文件枚举', () => {
  it('路径任意一段命中 .history / .git / node_modules / .env 都排除', () => {
    for (const p of [
      '.history',
      '.history/2026-12-17/snapshot.json',
      'posts/.history/old.md',
      '.git/config',
      'uploads/.git/HEAD',
      'node_modules/pkg/index.js',
      'uploads/node_modules/junk.js',
      '.env',
      'posts/.env',
    ]) {
      expect(isExcludedPath(p), p).toBe(true);
    }
    for (const p of ['posts/a.md', 'notes/b.md', '.history-notes/a.md', 'site.json']) {
      expect(isExcludedPath(p), p).toBe(false);
    }
  });

  it('内容枚举只返回白名单条目，.history/、.env、node_modules 不会出现在文件列表里', async () => {
    const { entries, missing } = await listContentEntries(contentDir);
    expect(missing).toEqual([]);
    expect(entries.map((entry: { name: string }) => entry.name)).toEqual([
      'posts',
      'uploads',
      'site.json',
      'featured.json',
    ]);

    const posts = entries.find((entry: { name: string }) => entry.name === 'posts')!;
    expect(posts.files).toEqual(['a.md', 'notes/b.md']);
    expect(posts.files.some((file: string) => isExcludedPath(file))).toBe(false);

    const uploads = entries.find((entry: { name: string }) => entry.name === 'uploads')!;
    expect(uploads.files).toEqual(['pic.png']);

    const site = entries.find((entry: { name: string }) => entry.name === 'site.json')!;
    expect(site.kind).toBe('file');
    expect(site.files).toEqual(['site.json']);

    const allFiles = entries.flatMap((entry: { files: string[] }) => entry.files).join('|');
    expect(allFiles).not.toContain('.history');
    expect(allFiles).not.toContain('old.md');
    expect(allFiles).not.toContain('secret.md');
    expect(allFiles).not.toContain('junk.js');
  });

  it('缺少的条目记为 missing，不报错', async () => {
    const partial = path.join(tmp, 'partial');
    await mkdir(path.join(partial, 'posts'), { recursive: true });
    await writeFile(path.join(partial, 'posts', 'a.md'), '正文');
    const { entries, missing } = await listContentEntries(partial);
    expect(entries.map((entry: { name: string }) => entry.name)).toEqual(['posts']);
    expect(missing).toEqual(['uploads', 'site.json', 'featured.json']);
  });
});

describe('远端只读探测解析', () => {
  it('从探测输出提取服务、应用目录、内容目录和 rsync 可用性', () => {
    const parsed = parseProbeOutput(
      [
        'RSYNC=1',
        'SERVICE=newblog',
        'APP_DIR=/srv/blog',
        'SERVICE_USER=git',
        'ENV_FILE=/etc/blog/blog.env',
        'ENV_CONTENT_DIR=/srv/content',
        'CONTENT_CANDIDATE=/srv/blog-content',
      ].join('\n'),
    );
    expect(parsed.remoteRsync).toBe(true);
    expect(parsed.service).toBe('newblog');
    expect(parsed.appDir).toBe('/srv/blog');
    expect(parsed.serviceUser).toBe('git');
    expect(parsed.contentDir).toBe('/srv/content');
    expect(parsed.envFiles).toEqual(['/etc/blog/blog.env']);
  });

  it('没有 CONTENT_DIR 时从 BLOG_POSTS_DIR 的父目录或候选目录推断', () => {
    expect(parseProbeOutput('APP_DIR=/srv/blog\nENV_BLOG_POSTS_DIR=/srv/content/posts\n').contentDir).toBe(
      '/srv/content',
    );
    expect(parseProbeOutput('APP_DIR=/srv/blog\nCONTENT_CANDIDATE=/srv/blog-content\n').contentDir).toBe(
      '/srv/blog-content',
    );
    expect(parseProbeOutput('APP_DIR=/srv/blog\nENV_CONTENT_DIR=content\n').contentDir).toBe(
      '/srv/blog/content',
    );
    const fallback = parseProbeOutput('RSYNC=0\n');
    expect(fallback.remoteRsync).toBe(false);
    expect(fallback.contentDir).toBeNull();
  });

  it('探测脚本只读，只读取白名单里的路径变量，不输出密钥类变量', () => {
    const script = buildProbeScript({ service: 'blog' });
    expect(script).toContain('systemctl --no-pager cat');
    expect(script).toContain('RSYNC=1');
    expect(script).toContain('CONTENT_DIR=*|BLOG_POSTS_DIR=*');
    expect(script).toContain('CONTENT_CANDIDATE');
    expect(script).not.toContain('SESSION_SECRET');
    expect(script).not.toContain('ADMIN_PASSWORD_HASH');
    expect(script).not.toContain('SYNC_SECRET');
    expect(script).not.toContain('rm -');
    expect(script).not.toContain('mkdir');
  });
});

describe('发布计划（内容同步）', () => {
  it.each(['tar', 'rsync'])('%s 会一并同步已有的陈列设置、旧版编排和精选画廊', async (transport) => {
    const names = ['shelf-layout.json', 'shelf-display.json', 'gallery.json'];
    for (const name of names) await writeFile(path.join(contentDir, name), '{"books":{}}\n');
    const plan = await buildPlan({ mode: 'content', dryRun: true, config: contentConfig(), transport, repoRoot });
    const step = plan.steps.find(s => s.type === 'sync-content');
    if (!step?.commands) throw new Error('发布计划缺少内容同步步骤');
    for (const name of names) {
      expect(step.entries).toContainEqual(expect.objectContaining({ name, kind: 'file', fileCount: 1 }));
      expect(step.commands).toContainEqual(expect.objectContaining({
        kind: 'sync', entries: expect.arrayContaining([name]), target: '/var/www/blog-content',
      }));
    }
  });

  it.each(['shelf-display.json', 'gallery.json'])('不会将同名目录当作 %s 配置同步', async (name) => {
    await mkdir(path.join(contentDir, name));
    await expect(listContentEntries(contentDir)).rejects.toThrow('必须是普通文件');
  });

  it('--dry-run 内容计划：只列出白名单条目，严格排除 .history/ 等路径', async () => {
    const config = contentConfig();
    const plan: any = await buildPlan({
      mode: 'content',
      dryRun: true,
      config,
      transport: 'tar',
      repoRoot,
    });

    expect(plan.steps.map((step: { type: string }) => step.type)).toEqual(['snapshot', 'sync-content']);
    expect(plan.steps[0].available).toBe(false);

    const contentStep = plan.steps[1];
    expect(contentStep.entries.map((entry: { name: string }) => entry.name)).toEqual([
      'posts',
      'uploads',
      'site.json',
      'featured.json',
    ]);
    const posts = contentStep.entries.find((entry: { name: string }) => entry.name === 'posts')!;
    expect(posts.files).toEqual(['a.md', 'notes/b.md']);
    expect(posts.remotePath).toBe('/var/www/blog-content/posts');
    expect(plan.content.historyPresent).toBe(true);
    expect(plan.content.excludes).toEqual(DEFAULT_EXCLUDES);

    expect(contentStep.commands).toEqual([expect.objectContaining({
      kind:'sync', entries:['posts','uploads','site.json','featured.json'], target:'/var/www/blog-content',
    })]);
    const display = contentStep.commands[0].display;
    expect(display).toContain('npm run sync -- --apply');
    expect(display).not.toMatch(/--delete|tar -x|old\.md|snapshot\.json/);
  });

  it('scripts/snapshot.mjs 存在时计划里包含快照步骤', async () => {
    await writeFile(path.join(repoRoot, 'scripts', 'snapshot.mjs'), '// snapshot\n');
    const plan: any = await buildPlan({
      mode: 'content',
      dryRun: true,
      config: contentConfig(),
      transport: 'tar',
      repoRoot,
    });
    expect(plan.steps[0].type).toBe('snapshot');
    expect(plan.steps[0].available).toBe(true);
    expect(plan.steps[0].display).toBe('node scripts/snapshot.mjs');
    const text = formatPlan(plan, { dryRun: true });
    expect(text).toContain('本地快照：node scripts/snapshot.mjs');
  });

  it('选择 rsync 也不会让内容走 --delete 镜像删除', async () => {
    const plan = await buildPlan({mode:'content', dryRun:true, config:contentConfig(), transport:'rsync', repoRoot});
    const step = plan.steps[1];
    expect(step.commands).toHaveLength(1);
    expect(step.commands?.[0].kind).toBe('sync');
    expect(formatPlan(plan)).not.toContain('--delete');
  });

  it('formatPlan 列出确切文件、排除说明和命令，且不泄露 .history 里的内容', async () => {
    const plan: any = await buildPlan({
      mode: 'content',
      dryRun: true,
      config: contentConfig(),
      transport: 'tar',
      repoRoot,
    });
    const text = formatPlan(plan, { dryRun: true });
    expect(text).toContain('--dry-run');
    expect(text).toContain('posts/a.md');
    expect(text).toContain('posts/notes/b.md');
    expect(text).toContain('uploads/pic.png');
    expect(text).toContain('site.json');
    expect(text).toContain('featured.json');
    expect(text).toContain('.history/ 永远不会上传');
    expect(text).toContain('npm run sync -- --apply');
    expect(text).toContain('/var/www/blog-content');
    expect(text).not.toContain('old.md');
    expect(text).not.toContain('snapshot.json');
    expect(text).not.toContain('secret.md');
    expect(text).not.toContain('junk.js');
  });

  it('缺少 CONTENT_DIR、目录不存在或没有任何可发布条目时给出明确错误', async () => {
    const noContent = resolveConfig(
      { DEPLOY_HOST: 'example.test', DEPLOY_CONTENT_DIR: '/var/www/blog-content' },
      { repoRoot },
    );
    await expect(
      buildPlan({ mode: 'content', dryRun: true, config: noContent, transport: 'tar', repoRoot }),
    ).rejects.toThrow(/CONTENT_DIR/);

    const missingDir = resolveConfig(
      { CONTENT_DIR: path.join(tmp, 'nope'), DEPLOY_CONTENT_DIR: '/var/www/blog-content' },
      { repoRoot },
    );
    await expect(
      buildPlan({ mode: 'content', dryRun: true, config: missingDir, transport: 'tar', repoRoot }),
    ).rejects.toThrow(/内容目录不存在/);

    const emptyContent = path.join(tmp, 'empty-content');
    await mkdir(path.join(emptyContent, '.history'), { recursive: true });
    await writeFile(path.join(emptyContent, '.history', 'only-history.json'), '{}\n');
    const emptyConfig = resolveConfig(
      { CONTENT_DIR: emptyContent, DEPLOY_CONTENT_DIR: '/var/www/blog-content' },
      { repoRoot },
    );
    await expect(
      buildPlan({ mode: 'content', dryRun: true, config: emptyConfig, transport: 'tar', repoRoot }),
    ).rejects.toThrow(/没有可发布的条目/);
  });
});

describe('发布计划（代码 / 全部）', () => {
  it('--code 计划：构建、上传 dist/ + package*.json、重启服务', async () => {
    await seedCode(repoRoot);
    const config = fullConfig();
    const plan: any = await buildPlan({
      mode: 'code',
      dryRun: true,
      config,
      transport: 'tar',
      repoRoot,
    });
    expect(plan.steps.map((step: { type: string }) => step.type)).toEqual([
      'build',
      'sync-code',
      'restart',
    ]);
    expect(plan.steps[0].command).toBe('npm run build');

    const codeStep = plan.steps[1];
    expect(codeStep.entries.map((entry: { name: string }) => entry.name)).toEqual([
      'dist',
      'package.json',
      'package-lock.json',
    ]);
    expect(codeStep.entries[0].files).toEqual(['client/_astro/app.js', 'server/entry.mjs']);

    const tarCmd = codeStep.commands.find((cmd: { kind: string }) => cmd.kind === 'tar-pipe')!;
    expect(tarCmd.localArgv.slice(-3)).toEqual(['dist', 'package.json', 'package-lock.json']);
    expect(tarCmd.localArgv).toContain(repoRoot);
    expect(tarCmd.remoteScript).toContain('/srv/blog');
    expect(tarCmd.remoteScript).toContain('for name in dist');
    expect(tarCmd.remoteScript).toContain('for name in package.json package-lock.json');

    const restart = plan.steps[2];
    expect(restart.command.input).toContain('systemctl restart newblog');
    expect(restart.command.input).toContain('systemctl is-active --quiet newblog');
    expect(restart.command.argv).toContain('example.test');
  });

  it('--code 的 rsync 传输：dist 用 --delete，package 文件单独同步', async () => {
    await seedCode(repoRoot);
    const plan: any = await buildPlan({
      mode: 'code',
      dryRun: true,
      config: fullConfig(),
      transport: 'rsync',
      repoRoot,
    });
    const cmds = plan.steps[1].commands.filter((cmd: { kind: string }) => cmd.kind === 'rsync');
    expect(cmds).toHaveLength(3);
    const distCmd = cmds.find((cmd: { argv: string[] }) =>
      cmd.argv[cmd.argv.length - 1].endsWith('/srv/blog/dist/'),
    )!;
    expect(distCmd.argv).toContain('--delete');
    const pkgCmd = cmds.find((cmd: { argv: string[] }) =>
      cmd.argv[cmd.argv.length - 1].endsWith('/srv/blog/package.json'),
    )!;
    expect(pkgCmd.argv).not.toContain('--delete');
  });

  it('dist/ 尚未构建时 --dry-run 给出占位提示，真实发布会拒绝', async () => {
    await writeFile(path.join(repoRoot, 'package.json'), '{"name":"newblog"}\n');
    const config = resolveConfig(
      {
        DEPLOY_HOST: 'example.test',
        DEPLOY_APP_DIR: '/srv/blog',
        DEPLOY_SERVICE: 'blog',
      },
      { repoRoot },
    );
    const plan: any = await buildPlan({
      mode: 'code',
      dryRun: true,
      config,
      transport: 'tar',
      repoRoot,
    });
    const dist = plan.steps[1].entries.find((entry: { name: string }) => entry.name === 'dist')!;
    expect(dist.pending).toBe(true);
    expect(plan.code.distMissing).toBe(true);
    const text = formatPlan(plan, { dryRun: true });
    expect(text).toContain('dist/（构建后生成）');
    expect(text).toContain('package-lock.json');

    await expect(
      buildPlan({ mode: 'code', dryRun: false, config, transport: 'tar', repoRoot, alreadyBuilt: true }),
    ).rejects.toThrow(/dist/);
  });

  it('--all 按 快照 → 构建 → 内容 → 代码 → 重启 的顺序排列', async () => {
    await seedCode(repoRoot);
    await writeFile(path.join(repoRoot, 'scripts', 'snapshot.mjs'), '// snapshot\n');
    const plan = await buildPlan({
      mode: 'all',
      dryRun: true,
      config: fullConfig(),
      transport: 'tar',
      repoRoot,
    });
    expect(plan.steps.map((step: { type: string }) => step.type)).toEqual([
      'snapshot',
      'build',
      'sync-content',
      'sync-code',
      'restart',
    ]);
    expect(plan.content).toBeTruthy();
    expect(plan.code).toBeTruthy();
    expect(plan.steps[0].available).toBe(true);
  });

  it('buildRestartCommand 带端口、用户和 sudo 回退', () => {
    const config = resolveConfig(
      { DEPLOY_HOST: 'blog.example.com', DEPLOY_USER: 'deploy', DEPLOY_PORT: '2222' },
      { repoRoot },
    );
    const cmd = buildRestartCommand(config);
    expect(cmd.argv).toEqual([
      'ssh',
      '-p',
      '2222',
      '-o',
      'ConnectTimeout=10',
      'deploy@blog.example.com',
      'sh',
      '-s',
    ]);
    expect(cmd.input).toContain('sudo -n systemctl restart blog');
    expect(cmd.input).toContain('systemctl restart blog');
  });
});

describe('CLI（离线 dry-run，不发起任何网络连接）', () => {
  it('--help 输出用法并正常退出', () => {
    const output = execFileSync(process.execPath, [path.join(PROJECT_ROOT, 'scripts', 'publish.mjs'), '--help'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
    });
    expect(output).toContain('--dry-run');
    expect(output).toContain('--content');
    expect(output).toContain('--code');
    expect(output).toContain('--all');
    expect(output).toContain('CONTENT_DIR');
  });

  it('默认模式 --dry-run --transport tar：只列计划，不上传 .history/', () => {
    const output = execFileSync(
      process.execPath,
      [path.join(PROJECT_ROOT, 'scripts', 'publish.mjs'), '--dry-run', '--transport', 'tar'],
      {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
        env: cliEnv({
          CONTENT_DIR: contentDir,
          DEPLOY_HOST: 'example.test',
          DEPLOY_CONTENT_DIR: '/var/www/blog-content',
        }),
      },
    );
    expect(output).toContain('发布计划（--dry-run');
    expect(output).toContain('posts/a.md');
    expect(output).toContain('posts/notes/b.md');
    expect(output).toContain('uploads/pic.png');
    expect(output).toContain('.history/ 永远不会上传');
    expect(output).not.toContain('old.md');
    expect(output).not.toContain('snapshot.json');
    expect(output).not.toContain('secret.md');
    expect(output).not.toContain('junk.js');
  });

  it('--all --dry-run --transport tar 输出构建与重启步骤，且不连服务器', () => {
    const output = execFileSync(
      process.execPath,
      [path.join(PROJECT_ROOT, 'scripts', 'publish.mjs'), '--all', '--dry-run', '--transport', 'tar'],
      {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
        env: cliEnv({
          CONTENT_DIR: contentDir,
          DEPLOY_HOST: 'example.test',
          DEPLOY_CONTENT_DIR: '/var/www/blog-content',
          DEPLOY_APP_DIR: '/srv/blog',
          DEPLOY_SERVICE: 'blog',
        }),
      },
    );
    expect(output).toContain('npm run build');
    expect(output).toContain('/srv/blog');
    expect(output).toContain('重启服务：blog');
    expect(output).toContain('systemctl restart blog');
    expect(output).toContain('posts/a.md');
  });

  it('未知参数返回非零退出码并打印错误', () => {
    let status: number | null | undefined;
    let stderr = '';
    try {
      execFileSync(
        process.execPath,
        [path.join(PROJECT_ROOT, 'scripts', 'publish.mjs'), '--bogus'],
        { cwd: PROJECT_ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      );
    } catch (error) {
      const err = error as { status?: number; stderr?: string };
      status = err.status;
      stderr = String(err.stderr ?? '');
    }
    expect(status).toBe(1);
    expect(stderr).toContain('参数错误');
  });
});
