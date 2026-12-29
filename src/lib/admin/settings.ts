import { createHash } from 'node:crypto';
import { withContentLock } from '../../../scripts/content-lock.mjs';
import { defaultSite, mergeSiteConfig, resetSiteCache } from '../../data/site';
import { readConfigSnapshot, readConfigValue, saveConfigSnapshot } from '../config-history';
import { atomicWrite } from '../content/files';
import { contentRoot, siteConfigPath } from '../content/paths';
import { settingsSchema } from '../site-schema';
import { formatIssues } from '../content/schema';

const revisionOf = (raw: unknown) => createHash('sha256').update(JSON.stringify(raw)).digest('hex');
const object = (value: unknown): Record<string,unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string,unknown> : {};

function keepExtras(previous: unknown, changes: SettingsBinding) {
  const base = object(previous);
  const mergeRule = (old: unknown, next?: unknown) => {
    const { tone, trim, width, hero, ...extra } = object(old);
    return { ...extra, ...object(next) };
  };
  const old = object(base.categories);
  const categories = Object.fromEntries([...new Set([...Object.keys(old), ...Object.keys(changes.categories)])]
    .map(key => [key, mergeRule(old[key], changes.categories[key])] as const)
    .filter(([,value]) => Object.keys(value).length > 0));
  return { ...base, ...changes, defaults: mergeRule(base.defaults, changes.defaults), categories };
}
type SettingsBinding = typeof defaultSite.binding;

function parseConfig(raw: unknown) {
  if (object(raw) !== raw) throw new Error('站点配置必须是一个对象');
  // 旧配置允许省略字段。读到无法解释的新增字段时停止写入，避免把原值替换为默认值。
  const value = object(raw);
  const parsed = settingsSchema.safeParse({
    ...defaultSite, ...value,
    binding: { ...defaultSite.binding, ...object(value.binding) },
    reading: { ...defaultSite.reading, ...object(value.reading) },
    links: { ...defaultSite.links, ...object(value.links) },
  });
  if (!parsed.success || ['links','reading','binding'].some(k => value[k] !== undefined && object(value[k]) !== value[k])) {
    throw new Error('站点配置格式错误');
  }
  return { ...mergeSiteConfig(value), binding: parsed.data.binding, reading: parsed.data.reading };
}

async function currentSettings() {
  const raw = await readConfigValue(siteConfigPath(), defaultSite);
  return { raw: object(raw), config: parseConfig(raw), revision: revisionOf(raw) };
}
export async function readSettings() {
  try {
    const { config, revision } = await currentSettings();
    return { config, revision, problem: '' };
  } catch {
    return { config: defaultSite, revision: '', problem: '无法完整读取 site.json，已暂停保存。请检查站点配置或从数据备份恢复。' };
  }
}

export function updateSettings(config: unknown, revision: string, restoreId?: string) {
  return withContentLock(contentRoot(), async () => {
    const current = await currentSettings();
    if (!revision || revision !== current.revision) {
      return { error: '站点设置已在别处更新。请保留本页改动，刷新后再核对。', status: 409 } as const;
    }
    const raw = restoreId ? (await readConfigSnapshot('settings', restoreId)).value : config;
    const result = settingsSchema.safeParse(restoreId ? parseConfig(raw) : raw);
    if (!result.success) return { error: formatIssues(result.error), field: result.error.issues[0]?.path.join('.'), status: 400 } as const;
    const base = restoreId ? object(raw) : current.raw;
    const next = {
      ...base, ...result.data,
      links: { ...object(base.links), ...result.data.links },
      reading: { ...object(base.reading), ...result.data.reading },
      binding: keepExtras(base.binding, result.data.binding),
    };
    const serialized = JSON.stringify(next, null, 2) + '\n';
    if (Buffer.byteLength(serialized) > 2_000_000) return { error: '设置与独立页面合计超过 2 MB，请缩短页面。', status: 413 } as const;
    if (revisionOf(next) !== revision) {
      await saveConfigSnapshot('settings', current.raw, restoreId ? 'restore' : 'save');
      await atomicWrite(siteConfigPath(), serialized);
      resetSiteCache();
    }
    return { config: mergeSiteConfig(next), revision: revisionOf(next) } as const;
  });
}
