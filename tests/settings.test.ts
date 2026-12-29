import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { defaultSite, loadSiteConfig, mergeSiteConfig, resetSiteCache } from '../src/data/site';
import { settingsSchema, customPages, validNav, secureLink, bindingSchema } from '../src/lib/site-schema';
import { readSettings, updateSettings } from '../src/lib/admin/settings';
import { listConfigSnapshots, readConfigSnapshot } from '../src/lib/config-history';
import { naturalBinding, ruleFor, heroCover, followRules, pinBinding } from '../src/lib/archive-wall/binding';
import { resolveBookVisual } from '../src/lib/archive-wall/display';
import { arrangeLibrary } from '../src/lib/archive-wall/library';
import { readStore, storePaths, encodeBackup, decodeBackup } from '../scripts/content-store.mjs';

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'rainy-settings-test-'));
  vi.stubEnv('CONTENT_DIR', root);
  vi.stubEnv('BLOG_POSTS_DIR', '');
  vi.stubEnv('BLOG_UPLOADS_DIR', '');
  vi.stubEnv('BLOG_SHELF_DISPLAY', '');
  vi.stubEnv('BLOG_SHELF_LAYOUT', '');
  resetSiteCache();
});
afterEach(async () => {
  resetSiteCache();
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

describe('站点配置校验', () => {
  it('接受有效自定义页面、导航和联系方式', () => {
    const data = { ...defaultSite, contact: 'hello@example.com', logo: '/uploads/123-abcdef.png',
      avatar: 'https://example.com/avatar.png', links: { github: 'https://github.com/example' },
      pages: [{slug:'about-me', title:'介绍', body:'**正文**'}],
      nav: [{label:'介绍',href:'/p/about-me/'}] };
    expect(settingsSchema.safeParse(data).success).toBe(true);
    expect(settingsSchema.safeParse({...data,contact:'https://example.com/contact'}).success).toBe(true);
  });
  it('拒绝重复或不合法页面、无效导航和不安全联系方式', () => {
    const page = {slug:'valid',title:'标题',body:''};
    expect(customPages.safeParse([page,page]).success).toBe(false);
    for (const slug of ['../x','UPPER','a--b','a'.repeat(81)]) {
      expect(customPages.safeParse([{...page,slug}]).success).toBe(false);
    }
    for (const href of ['javascript:alert(1)','//evil.example','http://example.com','https://user:pass@example.com']) {
      expect(validNav(href)).toBe(false);
    }
    expect(secureLink('https://example.com')).toBe(true);
    expect(settingsSchema.safeParse({...defaultSite,contact:'javascript:alert(1)'}).success).toBe(false);
    expect(settingsSchema.safeParse({...defaultSite,nav:[{label:'缺失',href:'/p/missing/'}]}).success).toBe(false);
  });
  it('兼容旧配置并安全回退损坏的新字段', async () => {
    await writeFile(path.join(root,'site.json'), JSON.stringify({title:'旧站',nav:[{label:'标签',href:'/tags/'}],links:{github:'https://github.com/example'}}));
    const config = await loadSiteConfig();
    expect(config.title).toBe('旧站');
    expect(config.nav).toEqual([{label:'归档',href:'/archive/'}]);
    expect(config.binding).toEqual(naturalBinding);
    expect(config.pages).toEqual([]);
    expect(config.logo).toBe('');
    expect(mergeSiteConfig({logo:'javascript:bad',contact:'bad',pages:[{slug:'../bad'}]})).toMatchObject({logo:'',contact:'',pages:[]});
  });
});

describe('设置版本与历史', () => {
  it('拒绝过期版本，恢复前创建历史并保留未知字段', async () => {
    const initial = {title:'旧站', future:{enabled:true}, links:{github:'https://github.com/example',other:'https://example.com'},
      reading:{font:'serif',size:18,leading:1.8,measure:41, futureReading:9},
      binding:{...naturalBinding, futureBinding:'x'}};
    await writeFile(path.join(root,'site.json'),JSON.stringify(initial));
    const before = await readSettings();
    expect(before.problem).toBe('');
    const saved = await updateSettings({...before.config,title:'新站'},before.revision);
    expect(saved).toHaveProperty('revision');
    expect(await updateSettings(before.config,before.revision)).toMatchObject({status:409});
    const raw = JSON.parse(await readFile(path.join(root,'site.json'),'utf8'));
    expect(raw.future).toEqual(initial.future);
    expect(raw.links.other).toBe(initial.links.other);
    expect(raw.reading.futureReading).toBe(9);
    expect(raw.binding.futureBinding).toBe('x');
    const [snapshot] = await listConfigSnapshots('settings');
    expect((await readConfigSnapshot('settings',snapshot.id)).value).toEqual(initial);
    const current = await readSettings();
    expect(await updateSettings(null,current.revision,snapshot.id)).toHaveProperty('revision');
    expect((await readSettings()).config.title).toBe('旧站');
    expect((await listConfigSnapshots('settings')).some(s => s.reason === 'restore')).toBe(true);
  });
  it('设置历史参与备份与恢复', async () => {
    const initial = await readSettings();
    await updateSettings({...initial.config,title:'测试'},initial.revision);
    const store = storePaths(root);
    const files = await readStore(store);
    const history = [...files.keys()].filter(k=>k.startsWith('.history/config-snapshots/settings/'));
    expect(history).toHaveLength(1);
    const unpacked = await decodeBackup(await encodeBackup(files));
    expect(unpacked.get(history[0])).toEqual(files.get(history[0]));
    expect((await readStore(store,false)).has(history[0])).toBe(false);
  });
  it('保存时保留分类装帧规则中的未知字段', async () => {
    const initial = { ...defaultSite, binding: { ...naturalBinding,
      defaults: { tone: 'xuan', futureDefault: true },
      categories: { 技术: { tone: 'dai', futureRule: 'foil' } } } };
    await writeFile(path.join(root,'site.json'),JSON.stringify(initial));
    const current = await readSettings();
    await updateSettings({...current.config,title:'更新'},current.revision);
    const raw = JSON.parse(await readFile(path.join(root,'site.json'),'utf8'));
    expect(raw.binding.defaults.futureDefault).toBe(true);
    expect(raw.binding.categories.技术.futureRule).toBe('foil');
  });
});

describe('书架自动装帧', () => {
  const binding = {...naturalBinding,defaults:{tone:'xuan' as const,trim:'plain' as const,hero:'wash' as const},
    categories:{技术:{tone:'dai' as const,trim:'diamond' as const,width:'slim' as const}}};
  const base = {id:'a',title:'文章',words:800,indexInBay:0,bayIndex:0,bayLength:3,category:'技术',binding,hero:'/uploads/123-abcdef.png'};
  it('分类覆盖默认值，单本覆盖规则，锁定优先于全部规则', () => {
    expect(ruleFor(binding,'技术')).toMatchObject({tone:'dai',trim:'diamond',hero:'wash'});
    const auto = resolveBookVisual(base);
    expect(auto).toMatchObject({tone:'dai',trim:'diamond',widthKind:'slim',cover:{style:'wash'}});
    const override = resolveBookVisual({...base,override:{tone:'jiang',trim:'lines',width:'thick'}});
    expect(override).toMatchObject({tone:'jiang',trim:'lines',widthKind:'thick'});
    const locked = pinBinding(auto);
    expect(resolveBookVisual({...base,category:'其他',override:{tone:'jiang',locked}})).toMatchObject({
      tone:auto.tone,trim:auto.trim,heightPct:auto.heightPct,widthUnits:auto.widthUnits,cover:auto.cover,
    });
    expect(heroCover({hero:'off'},'/x')).toBeUndefined();
  });
  it('批量恢复规则保留锁定、封面和摆放', () => {
    const locked = pinBinding(resolveBookVisual(base));
    const books = {a:{tone:'jiang' as const,tilt:'flat' as const,cover:{src:'/x'}},
      b:{tone:'zhe' as const,locked},c:{tone:'dai' as const}};
    const next = followRules(books,['a','b','c','missing']);
    expect(next.a).toEqual({tilt:'flat',cover:{src:'/x'}});
    expect(next.b).toEqual(books.b);
    expect(next.c).toBeUndefined();
    expect(books.a.tone).toBe('jiang');
  });
  it('长文加厚且显式宽度优先', () => {
    const long = {...base,binding:naturalBinding,category:'其他',words:9000};
    expect(resolveBookVisual(long).widthUnits).toBe(72);
    expect(resolveBookVisual({...long,override:{width:'slim'}}).widthUnits).toBe(44);
  });
  it('密度分格、自动摆件、静格和手动摆件协同', () => {
    const entries = Array.from({length:10},(_,i)=>({id:'p'+i,title:'文章'+i,category:'技术',date:'2026-01-01',words:800}));
    const source = {entries,categories:['技术'],order:{},binding:{...naturalBinding,density:3,decor:'lamp' as const}};
    const config = {books:{},decors:[{id:'manual',bayKey:'技术#2',kind:'mug' as const,position:'left' as const}],autoDecor:true,quietBays:['技术#3']};
    const {bays} = arrangeLibrary(source,config);
    expect(bays).toHaveLength(4);
    expect(bays[0].ornaments[0].kind).toBe('lamp');
    expect(bays[1].ornaments[0].id).toBe('manual');
    expect(bays[2].ornaments).toEqual([]);
    expect(arrangeLibrary({...source,binding:{...source.binding,decor:'none'}},config).bays[0].ornaments).toEqual([]);
    expect(bindingSchema.safeParse({...naturalBinding,density:2}).success).toBe(false);
  });
});
