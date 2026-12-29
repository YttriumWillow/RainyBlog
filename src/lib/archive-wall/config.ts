import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { z } from 'astro/zod';
import { shelfDisplayPath } from '../content/paths';
import { atomicWrite } from '../content/files';
import { readConfigSnapshot, readConfigValue, saveConfigSnapshot } from '../config-history';
import { isImageSource } from '../images';
import {
  ACCEPTED_DECOR_KINDS,
  BOOK_HEIGHTS,
  BOOK_TILTS,
  BOOK_TONES,
  BOOK_WIDTHS,
  DECOR_POSITIONS,
  createDefaultShelfDisplayConfig,
  normalizeDecorKind,
  type ShelfDisplayConfig,
} from './display';

export * from './display';

// 校验只发生在服务端，首页和编排器共享的布局代码不需要打包 zod。
const name = z.string().trim().min(1);
const names = z.array(name);
const imageSource = name.refine(isImageSource, '请使用站内图片路径或 HTTPS 图片地址');
const bookCover = z.union([
  imageSource.transform(src => ({ src })),
  z.object({
    src: imageSource,
    style: z.enum(['wash', 'ink']).optional(),
    fit: z.enum(['cover', 'contain']).optional(),
    focus: z.number().int().min(0).max(100).optional(),
  }),
]);
const trimSchema = z.enum(['plain','lines','diamond']);
export const shelfBookConfigSchema = z.object({
  trim: trimSchema.optional(),
  locked: z.object({
    tone: z.enum(BOOK_TONES), heightPct: z.number().min(59).max(92), widthUnits: z.number().min(42).max(72),
    trim: trimSchema, cover: bookCover.optional(),
  }).optional(),
  tilt: z.enum(BOOK_TILTS).optional(),
  height: z.enum(BOOK_HEIGHTS).optional(),
  width: z.enum(BOOK_WIDTHS).optional(),
  tone: z.enum(BOOK_TONES).optional(),
  cover: bookCover.optional(),
});

export const shelfDecorItemSchema = z.object({
  id: name.max(80),
  bayKey: name,
  kind: z.enum(ACCEPTED_DECOR_KINDS).transform(normalizeDecorKind),
  position: z.enum(DECOR_POSITIONS),
});

export const shelfDisplayConfigSchema = z.object({
  books: z.record(name, shelfBookConfigSchema).default({}),
  decors: z.array(shelfDecorItemSchema).default([]),
  autoDecor: z.boolean().optional(),
  quietBays: names.optional(),
  categories: names.optional(),
  sort: z.record(name, z.enum(['date', 'title', 'words'])).optional(),
  order: z.record(name, names).optional(),
});

let cached: {
  path: string;
  mtimeMs: number;
  size: number;
  config: ShelfDisplayConfig;
  isDefault: boolean;
  problem?: string;
} | null = null;

/**
 * 读取书架陈列配置（shelf-display.json）。
 * 当文件不存在时，返回含默认摆件的内置配置，并将 isDefault 标记为 true。
 */
export async function loadShelfDisplayConfig(): Promise<{
  config: ShelfDisplayConfig;
  isDefault: boolean;
  problem?: string;
}> {
  const filePath = shelfDisplayPath();
  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(filePath);
  } catch (error) {
    cached = null;
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return { config: createDefaultShelfDisplayConfig(), isDefault: true };
    }
    return {
      config: createDefaultShelfDisplayConfig(),
      isDefault: true,
      problem: `读取陈列配置失败：${(error as Error).message}`,
    };
  }

  if (
    cached &&
    cached.path === filePath &&
    cached.mtimeMs === info.mtimeMs &&
    cached.size === info.size
  ) {
    return { config: cached.config, isDefault: cached.isDefault, problem: cached.problem };
  }

  let config = createDefaultShelfDisplayConfig();
  let isDefault = false;
  let problem: string | undefined;

  try {
    const raw = await readFile(filePath, 'utf8');
    const parsedJson: unknown = JSON.parse(raw);
    const result = shelfDisplayConfigSchema.safeParse(parsedJson);
    if (result.success) {
      config = sanitizeShelfDisplayConfig(result.data);
    } else {
      problem = '陈列配置格式不合法，已回退默认陈列';
      isDefault = true;
    }
  } catch (error) {
    problem = `陈列配置解析失败：${(error as Error).message}`;
    isDefault = true;
  }

  cached = {
    path: filePath,
    mtimeMs: info.mtimeMs,
    size: info.size,
    config,
    isDefault,
    problem,
  };
  return { config, isDefault, problem };
}

/** 清理空对象条目并规范化 */
export function sanitizeShelfDisplayConfig(input: ShelfDisplayConfig): ShelfDisplayConfig {
  const books: ShelfDisplayConfig['books'] = {};
  for (const [id, item] of Object.entries(input.books ?? {})) {
    const cleanId = id.trim();
    if (!cleanId) continue;
    const next: ShelfDisplayConfig['books'][string] = {};
    if (item.tilt !== undefined) next.tilt = item.tilt;
    if (item.height !== undefined) next.height = item.height;
    if (item.width !== undefined) next.width = item.width;
    if (item.locked) next.locked = item.locked;
    if (item.trim) next.trim = item.trim;
    if (item.tone !== undefined) next.tone = item.tone;
    if (item.cover !== undefined) next.cover = item.cover;
    if (Object.keys(next).length > 0) books[cleanId] = next;
  }

  const decors = (input.decors ?? []).map((item) => ({
    id: item.id.trim(),
    bayKey: item.bayKey.trim(),
    kind: normalizeDecorKind(item.kind),
    position: item.position,
  }));

  const result: ShelfDisplayConfig = { books, decors };
  if (input.autoDecor !== undefined) result.autoDecor = input.autoDecor;
  if (input.quietBays?.length) result.quietBays = [...new Set(input.quietBays)];
  if (input.categories?.length) result.categories = [...new Set(input.categories)];
  if (input.sort && Object.keys(input.sort).length) result.sort = input.sort;
  if (input.order && Object.keys(input.order).length) {
    result.order = Object.fromEntries(
      Object.entries(input.order).map(([category, ids]) => [category, [...new Set(ids)]]),
    );
  }
  return result;
}

export function shelfDisplayRevision(config: ShelfDisplayConfig) {
  return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

// 在同一进程内串行执行读取、核对版本、备份和写入。
let writing = Promise.resolve();
export function updateShelfDisplayConfig(rawConfig: unknown, revision?: string, restoreId?: string) {
  const pending = writing.then(async () => {
    resetShelfDisplayCache();
    const current = await loadShelfDisplayConfig();
    if (current.problem) return { error: current.problem + '。已暂停保存以保护原配置。', status: 409 } as const;
    if (revision !== undefined && shelfDisplayRevision(current.config) !== revision) {
      return { error: '书架已在别处更新，请保留当前改动并刷新后重新调整。', status: 409 } as const;
    }
    const value = restoreId ? (await readConfigSnapshot('shelf-display', restoreId)).value : rawConfig;
    const clean = sanitizeShelfDisplayConfig(shelfDisplayConfigSchema.parse(value));
    const previous = await readConfigValue(shelfDisplayPath(), current.config);
    await saveConfigSnapshot('shelf-display', previous, restoreId ? 'restore' : 'save');
    await atomicWrite(shelfDisplayPath(), JSON.stringify(clean, null, 2) + '\n');
    cached = null;
    return { config: clean, revision: shelfDisplayRevision(clean) } as const;
  });
  writing = pending.then(() => {}, () => {});
  return pending;
}

/** 服务端直接写入陈列配置，后台请求须同时提交版本号。 */
export async function saveShelfDisplayConfig(rawConfig: unknown): Promise<ShelfDisplayConfig> {
  const result = await updateShelfDisplayConfig(rawConfig);
  if ('error' in result) throw new Error(result.error);
  return result.config;
}

/** 恢复默认陈列并持久化 */
export async function resetShelfDisplayConfig(): Promise<ShelfDisplayConfig> {
  const defaults = createDefaultShelfDisplayConfig();
  return saveShelfDisplayConfig(defaults);
}

/** 测试用：清除内存缓存 */
export function resetShelfDisplayCache(): void {
  cached = null;
}
