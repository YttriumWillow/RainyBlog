import { createHash } from 'node:crypto';
import { parseFrontmatter } from '@astrojs/markdown-remark';
import sharp from 'sharp';
import path from 'node:path';
import { z } from 'astro/zod';
import { isUpload, MAX_IMAGE_BYTES, UPLOAD_NAME_RE } from '../images';
import type { Files } from './transaction';

export const trashPrefix = '.history/media-trash/';
const digest = (data:Buffer|string) => createHash('sha256').update(data).digest('hex');
const pretty = (value:unknown) => Buffer.from(JSON.stringify(value,null,2)+'\n');
const urlName = (src:string) => src.slice('/uploads/'.length);
const previewPath = (src:string) => 'uploads/previews/'+urlName(src)+'.webp';
const loadJson = (data:Buffer) => JSON.parse(data.toString('utf8'));
const metadataSchema = z.record(z.string(),z.string());
export function readNames(data?:Buffer):Record<string,string> {
  if (!data) return {};
  try { return metadataSchema.parse(loadJson(data)); }
  catch { throw new Error('图片名称索引损坏，请检查 media.json。'); }
}
export const originalName = (value:string) => path.posix.basename(value.replaceAll('\\','/'))
  .replace(/[\x00-\x1f\x7f]/g,'').trim().slice(0,180);

export const imageInput = {limitInputPixels:64_000_000, failOn:'error' as const};
export async function previewImage(data:Buffer) {
  return sharp(data,imageInput).autoOrient().resize({width:1120,height:1280,fit:'inside',withoutEnlargement:true})
    .webp({quality:86}).toBuffer({resolveWithObject:true});
}

/** 小图供后台列表使用。动画取首帧，原图与站点预览图保持不变。 */
export async function thumbnailImage(data:Buffer) {
  return sharp(data,imageInput).autoOrient().resize({width:240,height:240,fit:'inside',withoutEnlargement:true})
    .webp({quality:76}).toBuffer();
}

type FileStamp = {size:number; mtimeMs:number; ctimeMs?:number; ino?:number};
type ImageFacts = {hash:string; bytes:number; width:number; height:number; format:string; animated:boolean; metadata:boolean};
// 仅保存摘要和尺寸，不保留原图。文件改变时由大小和修改时间使缓存失效。
const factsCache = new Map<string,ImageFacts>();
const FACTS_CACHE_LIMIT = 2500;
async function imageFacts(data:Buffer):Promise<ImageFacts> {
  const meta=await sharp(data,imageInput).metadata().catch(()=>null);
  const rotated=meta?.orientation && meta.orientation>=5;
  let width=meta?.width??0, height=meta?.pageHeight??meta?.height??0;
  if(rotated) [width,height]=[height,width];
  return {hash:digest(data),bytes:data.length,width,height,format:meta?.format==='heif'?'avif':meta?.format??'未知',
    animated:(meta?.pages??1)>1,metadata:!!(meta?.exif||meta?.xmp||meta?.iptc)};
}

type Ref = { label:string; href?:string };
type MediaInfo = {
  src:string; name:string; bytes:number; width:number; height:number; format:string; animated:boolean;
  metadata:boolean; duplicateOf?:string; trashed:boolean; builtin:boolean; refs:Ref[];
};
const srcPattern = /(?<![\w%./:\-])(?:https?:\/\/[^\s/<>"']+)?\/?(?:uploads\/\d+-[0-9a-f]{6}\.(?:png|jpe?g|gif|webp|avif)|gallery\/cma-\d+\.jpg)(?![A-Za-z0-9_.-])/g;
function normalize(s:string) {
  if (/^https?:/.test(s)) {
    try {
      const parsed = new URL(s);
      return process.env.SITE_URL?.split(',').some(origin => new URL(origin.trim()).origin === parsed.origin) ? parsed.pathname : '';
    } catch { return ''; }
  }
  return s.startsWith('/') ? s : '/'+s;
}

function activeImage(key:string) {
  if (key.startsWith('uploads/') && UPLOAD_NAME_RE.test(key.slice('uploads/'.length))) return '/'+key;
  if (/^artwork\/cma-\d+\.jpg$/.test(key)) return key.replace(/^artwork/,'/gallery');
  if (key.startsWith(trashPrefix)) return '/uploads/'+key.slice(trashPrefix.length);
  return '';
}
function refFile(key:string) {
  return key.startsWith('posts/') || key.startsWith('working/') ||
    ['gallery.json','shelf-display.json','shelf-layout.json','site.json','featured.json'].includes(key);
}

/** 把改稿、私密稿和未精选图片也算在内。历史快照不随换图重写。 */
export function mediaReferences(files:Files) {
  const index = new Map<string,Ref[]>();
  function record(src:string, label:string, href?:string) {
    const refs = index.get(src) ?? [];
    if (!refs.some(r=>r.label===label && r.href===href)) refs.push({label,href});
    index.set(src,refs);
  }
  const find = (text:string) => [...new Set([...text.matchAll(srcPattern)].map(m=>normalize(m[0])).filter(Boolean))];
  const titles = new Map<string,string>();
  // 书架配置通常只引用少数文章。取书封标签时再读相应标题。
  function titleFor(id:string) {
    if (!titles.has(id)) {
      const source = files.get('posts/'+id+'.md');
      let title = id;
      if (source) {
        try { title = String(parseFrontmatter(source.toString()).frontmatter.title || id); }
        catch { /* 文件异常时仍显示编号 */ }
      }
      titles.set(id,title);
    }
    return titles.get(id)!;
  }
  for (const [key,bytes] of files) {
    if (!refFile(key)) continue;
    const raw = bytes.toString('utf8');
    const found = new Set(find(raw));
    const add = (src:string,label:string,href:string) => { record(src,label,href); found.delete(src); };
    try {
      if (key.startsWith('posts/') || key.startsWith('working/')) {
        const working = key.startsWith('working/');
        const id = working ? key.slice(8,-5) : key.slice(6,-3);
        const text = working ? loadJson(bytes).text : raw;
        const {frontmatter,content} = parseFrontmatter(text,{frontmatter:'remove'});
        if (!working) titles.set(id,String(frontmatter.title || id));
        const title = (working?'改稿 · ':'') + '《'+String(frontmatter.title || id)+'》';
        const href = '/admin/posts/'+encodeURIComponent(id)+'/';
        for (const src of find(String(frontmatter.hero ?? ''))) add(src,title+' 头图',href);
        for (const src of find(String(frontmatter.cover ?? ''))) add(src,title+' 封面',href);
        for (const src of find(content)) add(src,title+' 正文',href);
      } else if (key==='gallery.json') {
        for (const item of loadJson(bytes).items) {
          add(item.src,(item.featured?'精选画廊':'画廊存档')+' · '+(item.category||item.title||'未分类'),'/admin/gallery/');
        }
      } else if (key==='shelf-display.json' || key==='shelf-layout.json') {
        for (const [id,book] of Object.entries(loadJson(bytes).books??{})) {
          for (const src of find(JSON.stringify(book))) add(src,'《'+titleFor(id)+'》 书封','/shelf-admin/?book='+encodeURIComponent(id));
        }
      } else if (key==='site.json') {
        const site=loadJson(bytes);
        for (const [field,label] of [['avatar','作者头像'],['logo','站点标志']]) {
          for (const src of find(String(site[field]??''))) add(src,label,'/admin/settings/');
        }
        for (const page of site.pages??[]) for (const src of find(page.body)) add(src,'页面 · '+page.title,'/p/'+encodeURIComponent(page.slug)+'/');
      }
    } catch { /* 损坏的配置也按原始文本查找，避免把仍被提及的文件当成未使用。 */ }
    for (const src of found) record(src,key);
  }
  return index;
}

export async function mediaItems(files:Files, keys: Iterable<string> = files.keys(),
  read: (key:string) => Promise<Buffer> = async key => files.get(key)!,
  stamps?:ReadonlyMap<string,FileStamp>, scope='') {
  const refs=mediaReferences(files), names=readNames(files.get('media.json'));
  const seen=new Map<string,string>(), items:MediaInfo[]=[];
  const ordered=[...keys].filter(key=>activeImage(key)).sort((a,b)=>b.localeCompare(a));
  const facts = new Map<string,ImageFacts>();
  // 限制并发，避免首次打开图库时同时解码大量图片。
  let cursor=0;
  await Promise.all(Array.from({length:Math.min(4,ordered.length)},async()=>{
    while(cursor<ordered.length) {
      const key=ordered[cursor++], stamp=stamps?.get(key);
      const cacheKey=stamp ? JSON.stringify([scope,key,stamp.size,stamp.mtimeMs,stamp.ctimeMs,stamp.ino]) : '';
      let fact=cacheKey ? factsCache.get(cacheKey) : undefined;
      if(!fact) {
        fact=await imageFacts(await read(key));
        if(cacheKey) {
          if(factsCache.size>=FACTS_CACHE_LIMIT) factsCache.delete(factsCache.keys().next().value!);
          factsCache.set(cacheKey,fact);
        }
      }
      facts.set(key,fact);
    }
  }));
  for (const key of ordered) {
    const fact=facts.get(key)!;
    const src=activeImage(key), trashed=key.startsWith(trashPrefix), builtin=key.startsWith('artwork/');
    const filename=path.basename(src);
    const hash=fact.hash,duplicateOf=trashed?undefined:seen.get(hash);
    if (!trashed&&!duplicateOf) seen.set(hash,src);
    items.push({src,name:names[filename] || filename,bytes:fact.bytes,
      width:fact.width,height:fact.height,format:fact.format,animated:fact.animated,metadata:fact.metadata,
      duplicateOf,trashed,builtin,refs:refs.get(src)??[]});
  }
  return items;
}

const operation = z.object({
  kind:z.enum(['convert','replace','trash','restore','purge']),
  sources:z.array(z.string().refine(isUpload)).min(1).max(200),
  replacement:z.string().refine(isUpload).optional(),
  format:z.enum(['webp','jpeg','avif','png']).optional(), quality:z.number().int().min(1).max(100).default(82),
  strip:z.boolean().default(true),
}).strict();

export function affectedImages(input:unknown) {
  const parsed = operation.safeParse(input);
  if (!parsed.success) throw new Error('请核对所选文件、操作类型及参数。');
  const {sources,replacement} = parsed.data;
  return new Set([...sources, ...(replacement ? [replacement] : [])].flatMap(src =>
    [src.slice(1), previewPath(src), trashPrefix + urlName(src)]));
}

export async function processImage(bytes:Buffer,format:'webp'|'jpeg'|'avif'|'png'|'gif',quality:number,strip:boolean) {
  const meta = await sharp(bytes,imageInput).metadata();
  const animated=(meta.pages??1)>1;
  if(animated && !['gif','webp'].includes(format)) throw new Error('动图只能转换成动态 WebP，防止意外丢帧。');
  let image=sharp(bytes,{...imageInput,animated}).autoOrient();
  if(!strip) image=image.keepMetadata();
  switch (format) {
    case 'jpeg': image=image.flatten({background:'#ffffff'}).jpeg({quality});break;
    case 'webp': image=image.webp({quality});break;
    case 'avif': image=image.avif({quality,effort:3});break;
    case 'gif': image=image.gif();break;
    case 'png': image=image.png({compressionLevel:9});break;
  }
  const data=await image.toBuffer();
  if (data.length>MAX_IMAGE_BYTES) throw new Error('转换后的单个文件超过 8 MiB，请降低质量或改用 WebP。');
  if (animated && (await sharp(data,imageInput).metadata()).pages!==meta.pages) throw new Error('转换后动图帧数改变，已取消。');
  return data;
}

function updateReferences(before:Files, files:Files, replacements: Map<string,string>, ratios:Map<string,number>) {
  const replace=(text:string) => text.replace(srcPattern,matched=>{
    const value=replacements.get(normalize(matched));
    if(!value) return matched;
    if (matched.startsWith('http')) return matched.slice(0, -normalize(matched).length) + value;
    return matched.startsWith('/')?value:value.slice(1);
  });
  for(const [key,bytes] of before) {
    if(!refFile(key) || key.startsWith('working/')) continue;
    const raw=bytes.toString(), changed=replace(raw);
    if(changed===raw) continue;
    if(key==='gallery.json'){
      const gallery=JSON.parse(changed);
      const urls=new Set<string>();
      for(const item of gallery.items){
        if(urls.has(item.src)) throw new Error('两张图片都在画廊中，请先从画廊移除其中一条记录以免丢失说明。');
        urls.add(item.src);
        if(ratios.has(item.src)) item.ratio=ratios.get(item.src);
      }
      files.set(key,pretty(gallery));
    } else {
      if(key.endsWith('.json')) JSON.parse(changed);
      files.set(key,Buffer.from(changed));
    }
  }
  for(const [key,data] of before) {
    if(!key.startsWith('working/')) continue;
    const source='posts/'+key.slice(8,-5)+'.md';
    const old=before.get(source), next=files.get(source);
    const work=loadJson(data), text=replace(work.text);
    if(old===next && text===work.text) continue;
    if(!old || !next || work.base!==digest(old)) throw new Error('《'+source.slice(6,-3)+'》有未解决的改稿冲突，换图前请先核对版本。');
    files.set(key,pretty({...work,text,base:digest(next)}));
  }
}

export async function transformMedia(before:Files,input:unknown): Promise<Files> {
  const parsed=operation.safeParse(input);
  if(!parsed.success) throw new Error('请核对所选文件、操作类型及参数。');
  const {kind,sources,replacement,format,quality,strip}=parsed.data;
  const files=new Map(before);
  if(new Set(sources).size!==sources.length) throw new Error('不要重复选择同一张图片。');
  if(kind==='replace' && (sources.length!==1 || !replacement || !before.has(replacement.slice(1)) || sources.includes(replacement))) {
    throw new Error('请选择另一张已上传的图片作为替代。');
  }
  if(kind==='convert' && !format) throw new Error('请选择目标格式。');
  const refs=mediaReferences(before),names=readNames(before.get('media.json'));
  const replacements=new Map<string,string>(), ratios=new Map<string,number>();
  for(const src of sources) {
    const key=src.slice(1), file=urlName(src), trash=trashPrefix+file;
    const removed=kind==='restore'||kind==='purge';
    const data=before.get(removed?trash:key);
    if(!data) throw new Error('图片不存在或已被移动，请刷新列表。');
    if(kind==='restore') {
      if(before.has(key)) throw new Error('存在同名图片，不能覆盖。');
      const preview=await previewImage(data);
      files.set(key,data);files.set(previewPath(src),preview.data);files.delete(trash);
      continue;
    }
    if((kind==='trash'||kind==='purge')&&refs.get(src)?.length) throw new Error('这张图片仍被引用，请先替换或移除引用。');
    if(kind==='purge'){files.delete(trash);delete names[file];continue;}
    if(kind==='replace'||kind==='convert'){
      let target=replacement;
      if(kind==='convert' && format){
        const converted=await processImage(data,format,quality,strip);
        if(data.equals(converted)) continue;
        const extension=format==='jpeg'?'jpg':format;
        const nextName=file.split('-')[0]+'-'+digest(converted).slice(0,6)+'.'+extension;
        target='/uploads/'+nextName;
        if(files.has(target.slice(1)) || files.has(trashPrefix+nextName)) throw new Error('转换结果已在媒体库或回收站中，请先处理重复图。');
        const preview=await previewImage(converted);
        files.set(target.slice(1),converted);files.set(previewPath(target),preview.data);
        names[nextName]=path.parse(names[file] || file).name+'.'+extension;
        ratios.set(target,preview.info.width/preview.info.height);
      }
      if(!target) throw new Error('缺少替代图片。');
      if(!ratios.has(target)){
        const preview=await previewImage(files.get(target.slice(1))!);
        ratios.set(target,preview.info.width/preview.info.height);
      }
      replacements.set(src,target);
    }
    if(files.has(trash)) throw new Error('同名文件已在回收站中，请先核对。');
    files.set(trash,data);files.delete(key);files.delete(previewPath(src));
  }
  if(replacements.size) updateReferences(before,files,replacements,ratios);
  if(JSON.stringify(readNames(before.get('media.json')))!==JSON.stringify(names)) files.set('media.json',pretty(names));
  return files;
}
