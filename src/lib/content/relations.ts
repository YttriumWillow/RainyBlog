import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { gfm } from 'micromark-extension-gfm';
import { mathFromMarkdown } from 'mdast-util-math';
import { math } from 'micromark-extension-math';
import type { Nodes } from 'mdast';
import type { Post } from './posts';
import { scanPosts } from './posts';
import { workingStates } from './working';
import { isListed } from './publication';
import { numberSeries } from '../series';
import { linkCatalog, visitWiki } from './wiki';

type Reference = { target:string; line:number; kind:'wiki'|'link' };
type Issue = { id:string; title:string; target:string; line:number; reason:string };
const cache = new WeakMap<Post,{body:string; refs:Reference[]}>();

export function extractLinks(body:string) {
  const refs: Reference[] = [];
  if (!body.includes('[[') && !body.includes(']') && !body.includes('<')) return refs;
  const tree = fromMarkdown(body,{extensions:[gfm(),math()],mdastExtensions:[gfmFromMarkdown(),mathFromMarkdown()]});
  visitWiki(tree,body,({key,line})=>{ refs.push({kind:'wiki', target:key, line});return undefined; });
  const definitions = new Map<string,string>();
  const indirect: Array<{id:string;line:number}> = [];
  function visit(node:Nodes) {
    const line = node.position?.start.line ?? 1;
    if (node.type === 'link') refs.push({kind:'link',target:node.url,line});
    if (node.type === 'definition' && !definitions.has(node.identifier)) definitions.set(node.identifier,node.url);
    if (node.type === 'linkReference') indirect.push({id:node.identifier,line});
    if (node.type === 'html' && !/^<(?:pre|code|script|style)\b/i.test(node.value)) {
      for (const match of node.value.matchAll(/<a\s[^>]*?\bhref\s*=\s*(["'])([^"']+)\1/gi)) {
        refs.push({kind:'link',target:match[2],line:line+(node.value.slice(0,match.index).match(/\n/g)?.length ?? 0)});
      }
    }
    if ('children' in node) node.children.forEach(visit);
  }
  visit(tree);
  for (const {id,line} of indirect) {
    const url=definitions.get(id);
    if (url) refs.push({kind:'link',target:url,line});
  }
  return refs.sort((a,b)=>a.line-b.line);
}

function references(post:Post) {
  const hit=cache.get(post);
  if (hit?.body === post.body) return hit.refs;
  const list=extractLinks(post.body);
  cache.set(post,{body:post.body,refs:list});
  return list;
}

/** 只识别站内文章。不会访问文章里提供的网络地址。 */
export function internalPostId(target:string, current:string, origin:string) {
  if (!target || target.startsWith('#') || target.startsWith('?')) return;
  try {
    const url=new URL(target,new URL('/posts/'+encodeURIComponent(current)+'/',origin));
    if (url.origin !== new URL(origin).origin || !url.pathname.startsWith('/posts/')) return;
    return decodeURIComponent(url.pathname.slice('/posts/'.length).replace(/\/$/,''));
  } catch { return target.startsWith('/posts/') ? target : undefined; }
}

const siteOrigin = () => process.env.SITE_URL?.split(',')[0]?.trim() || 'https://blog.example.com';

export function graphOf(posts:Post[], origin=siteOrigin()) {
  const catalog=linkCatalog(posts.map(p=>({id:p.id,title:p.data.title})));
  const outgoing=new Map<string,Set<string>>(), incoming=new Map<string,Set<string>>();
  const issues: Issue[]=[];
  for (const post of posts) {
    outgoing.set(post.id,new Set());
    incoming.set(post.id,new Set());
  }
  for (const post of posts) {
    for (const ref of references(post)) {
      const id = ref.kind==='wiki' ? ref.target : internalPostId(ref.target,post.id,origin);
      if (id===undefined) continue;
      const entry=ref.kind==='wiki' ? catalog.lookup(id) : catalog.byId(id);
      if (!entry) {
        const reason = entry===null ? '标题重复，请用文件名' : ref.kind==='wiki' ? '未完成引用' : '文章链接失效';
        issues.push({id:post.id,title:post.data.title,target:ref.target,line:ref.line,reason});
      } else if (entry.id!==post.id) {
        outgoing.get(post.id)!.add(entry.id);
        incoming.get(entry.id)!.add(post.id);
      }
    }
  }
  return {outgoing,incoming,issues,catalog};
}

// Only the reader uses this private graph. Check the complete, currently
// listed collection on every call, including mutable title/body values.
// Reports and callers of graphOf always receive independent graphs.
let readerGraph: {
  origin: string;
  members: Array<{ post: Post; id: string; title: string; body: string }>;
  graph: ReturnType<typeof graphOf>;
} | undefined;

function listedGraph(posts: Post[]) {
  const origin = siteOrigin();
  if (readerGraph?.origin === origin && readerGraph.members.length === posts.length &&
    readerGraph.members.every((member, i) => member.post === posts[i] &&
      member.id === posts[i].id && member.title === posts[i].data.title && member.body === posts[i].body)) {
    return readerGraph.graph;
  }
  const graph = graphOf(posts, origin);
  readerGraph = { origin, members: posts.map(post => ({
    post, id: post.id, title: post.data.title, body: post.body,
  })), graph };
  return graph;
}

export function connections(post:Post, collection:Post[]) {
  const none = {series:[] as {post:Post;number:number}[], backlinks:[] as Post[], related:[] as Post[]};
  if (!isListed(post.data)) return none;
  const visible=collection.filter(p=>isListed(p.data));
  if (!visible.some(p=>p.id===post.id)) return none;
  const {incoming,outgoing}=listedGraph(visible);
  const citations=incoming.get(post.id)!;
  const links=outgoing.get(post.id)!;
  const backlinks=visible.filter(p=>citations.has(p.id));
  const members=post.data.series ? visible.filter(p=>p.data.series===post.data.series) : [];
  const numbers=numberSeries(members.map(p=>({id:p.id,series:p.data.series,volume:p.data.volume,date:p.data.date.toISOString().slice(0,10)})));
  const series=members.map(p=>({post:p,number:numbers.get(p.id)!.number})).sort((a,b)=>a.number-b.number);
  const tags=new Set(post.data.tags);
  // 优先选正文提及和有共同标签的文章，不把系列目录或引用清单再重复显示一遍。
  const related = visible.flatMap(candidate=>{
    if (candidate.id===post.id || citations.has(candidate.id) || numbers.has(candidate.id)) return [];
    const common=[...new Set(candidate.data.tags)].filter(t=>tags.has(t)).length;
    const score = (links.has(candidate.id)?8:0) + common * 4 + Number(post.data.category===candidate.data.category) * 2;
    return score ? [{post:candidate,score}] : [];
  }).sort((a,b)=>b.score-a.score || b.post.data.date.getTime()-a.post.data.date.getTime() ||
    a.post.id.localeCompare(b.post.id)).slice(0,3).map(item=>item.post);
  return {series,backlinks,related};
}

/** 仅后台调用。叠加独立改稿只改变这次检查，绝不写入正式文件、公开关系图或渲染缓存。 */
export async function loadLinkReport(includeEdits = false) {
  const { posts: live } = await scanPosts();
  const edits = await workingStates();
  const posts = includeEdits ? live.map(post => {
    const pending = edits.get(post.id);
    return pending ? { ...post, data: pending.data, body: pending.body } : post;
  }) : live;
  const {outgoing,incoming,issues}=graphOf(posts);
  const publicGraph=graphOf(posts.filter(p=>isListed(p.data) || (includeEdits && edits.has(p.id)
    && (p.data.visibility ?? 'public') === 'public')));
  const known=new Map(issues.map(i=>[JSON.stringify([i.id,i.line,i.target]),i]));
  for (const issue of publicGraph.issues) {
    const key=JSON.stringify([issue.id,issue.line,issue.target]);
    if (!known.has(key)) known.set(key,{...issue,reason:'目标未公开，公开站无法解析'});
  }
  const nodes=posts.map(p=>({id:p.id,title:p.data.title,category:p.data.category,listed:isListed(p.data),
    series:p.data.series, editing:includeEdits && edits.has(p.id), conflict:includeEdits && !!edits.get(p.id)?.conflict,
    outgoing:[...outgoing.get(p.id)!],incoming:[...incoming.get(p.id)!]}));
  return {nodes,issues:[...known.values()],editCount:edits.size};
}
