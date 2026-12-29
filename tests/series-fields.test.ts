import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { postSchema, postFrontmatterKeys } from '../src/lib/content/schema';
import { serializePost } from '../src/lib/content/write';
import { emptyForm, parsePostForm, readPostForm, toFormValues } from '../src/lib/admin/form';
import { FIELD_NAMES, parseRecord, RETENTION_MS } from '../src/lib/admin/autosave';
import { compareFields } from '../src/lib/admin/review';

const legacy = {title:'文章',date:'2026-01-01',category:'技术',tags:['甲']};
describe('系列与卷号', () => {
  it('兼容旧文章并仅写入存在的字段', () => {
    const data = postSchema.parse(legacy);
    expect(data.series).toBeUndefined();
    expect(data.volume).toBeUndefined();
    const text = serializePost(data,'正文', {custom:{nested:true}});
    expect(text).not.toMatch(/^series:|^volume:/m);
    expect(text).toContain('custom:');
    expect(text).toContain('正文');
    expect(postFrontmatterKeys.has('series')).toBe(true);
    expect(postFrontmatterKeys.has('volume')).toBe(true);
  });
  it('规范系列与卷号并拒绝非法值', () => {
    expect(postSchema.parse({...legacy,series:'  读书  ',volume:'0002'})).toMatchObject({series:'读书',volume:2});
    for (const volume of [0,-1,1.5,10000,'1e2','2.0','abc',true]) {
      expect(postSchema.safeParse({...legacy,volume}).success).toBe(false);
    }
    expect(postSchema.safeParse({...legacy,series:'字'.repeat(81)}).success).toBe(false);
    expect(postSchema.parse({...legacy,series:'  '}).series).toBeUndefined();
  });
  it('表单读写、校验及正文与未知字段保留', () => {
    const form = new FormData();
    for (const [k,v] of Object.entries({title:'文章',date:'2026-01-01',category:'技术',series:'  系列  ',volume:'2',body:'  缩进\n正文\n',publishMode:'draft'})) form.set(k,v);
    const values = readPostForm(form);
    const parsed = parsePostForm(values);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.data).toMatchObject({series:'系列',volume:2});
    const text = serializePost(parsed.data,values.body,{custom:{nested:true}});
    const frontmatter = parseYaml(text.split('---')[1]);
    expect(frontmatter).toMatchObject({series:'系列',volume:2,custom:{nested:true}});
    expect(text).toContain('  缩进\n正文');
    expect(toFormValues(parsed.data,values.body)).toMatchObject({series:'系列',volume:'2'});
    expect(parsePostForm({...emptyForm(),title:'文章',category:'技术',series:'',volume:'1'})).toMatchObject({ok:false});
    const bad = parsePostForm({...values,series:'',volume:'1'});
    expect(bad.ok ? '' : bad.errors.join()).toContain('系列');
    expect(parsePostForm({...values,volume:'1.5'}).ok).toBe(false);
  });
  it('本地恢复和比较包含系列卷号并兼容旧备份', () => {
    const now = Date.now();
    const record = {version:1,key:'article',token:'token',revision:'r',updatedAt:now,fields:{series:'系列',volume:'2',body:'正文'}};
    expect(FIELD_NAMES).toContain('series');
    expect(parseRecord(JSON.stringify(record),now)?.fields).toEqual(record.fields);
    expect(parseRecord(JSON.stringify({...record,fields:{title:'旧备份'}}),now)?.fields).toEqual({title:'旧备份'});
    expect(parseRecord(JSON.stringify(record),now+RETENTION_MS)).toBeNull();
    expect(compareFields({series:'旧',volume:'1'},{series:'新',volume:'2'}).changes.map(c=>c.label)).toEqual(['系列','卷号']);
  });
});
