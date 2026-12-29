import { describe, expect, it } from 'vitest';
import { connections, extractLinks, graphOf } from '../src/lib/content/relations';
import { renderMarkdown, renderPost } from '../src/lib/content/render';
import { numberSeries, collateSeries, seriesCurve } from '../src/lib/series';
import { postSchema } from '../src/lib/content/schema';
import type { Post } from '../src/lib/posts';

function article(id:string,title:string,body='',meta:Record<string,unknown>={}): Post {
  return { id, filePath:'/posts/'+id+'.md', sourceHash:id, size:body.length, mtimeMs:1, body,
    data:postSchema.parse({title,category:'札记',tags:['日记'],date:'2021-10-01',...meta}) };
}
const one=article('rain','下雨天'), two=article('cloud','云','见 [[下雨天]] 与 [[rain|今天]]。');

describe('站内链接和阅读关系',()=>{
  it('文字按唯一标题或 ID 解析，保留行号和别名，重复标题不随意指向',async()=>{
    const dup=article('another','下雨天');
    const {html}=await renderMarkdown(two.body,{posts:[one,two]});
    expect(html).toContain('href="/posts/rain/"');
    expect(html).toContain('>今天</a>');
    expect((html.match(/class="wiki-link"/g)??[]).length).toBe(2);
    const {html:ambiguous}=await renderMarkdown(two.body,{posts:[one,two,dup]});
    expect(ambiguous).toContain('wiki-pending');
    expect((ambiguous.match(/href=/g)??[]).length).toBe(1);
    const graph=graphOf([one,two,dup]);
    expect(graph.issues).toMatchObject([{id:'cloud',line:1,reason:'标题重复，请用文件名'}]);
    expect([...graph.incoming.get('rain')!]).toEqual(['cloud']);
  });
  it('绕过转义、代码围栏、行内代码、公式、原始链接和普通链接文字',async()=>{
    const text=['\\[[rain]]','`[[rain]]`','$[[rain]]$','[[[rain]]](https://example.test)',
      '<a href="/">[[rain]]</a>','','```js','[[rain]]','```','','[[rain]]'].join('\n');
    expect(extractLinks(text).filter(r=>r.kind==='wiki')).toEqual([{kind:'wiki',target:'rain',line:11}]);
    const {html}=await renderMarkdown(text,{posts:[one]});
    expect((html.match(/class="wiki-link"/g)??[]).length).toBe(1);
  });
  it('普通 Markdown 链接、引用式、相对与同源链接都建立引用，外站同路径不算站内',()=>{
    const source=article('book','书',[
      '[A](/posts/rain/?p=3#part) [B](../cloud/) [外站](https://elsewhere.test/posts/unknown/)',
      '[C](https://example.test/posts/cloud/) [D][ref]','[潜在](/posts/missing/)','',
      '[ref]: /posts/rain/'].join('\n'));
    const g=graphOf([one,two,source],'https://example.test');
    expect([...g.outgoing.get('book')!]).toEqual(['rain','cloud']);
    expect(g.issues).toEqual([{id:'book',title:'书',target:'/posts/missing/',line:3,reason:'文章链接失效'}]);
  });
  it('可见范围和标题变化后缓存失效，未公开内容不能作为关联目标或引用来源',async()=>{
    const a=article('paper','纸','[[secret]]');
    const b=article('secret','不可泄漏的标题','[[paper]]');
    const publicPage=await renderPost(a,[a,b]);
    expect(publicPage.html).toContain(b.data.title);
    for(const state of [{draft:true},{visibility:'private'},{visibility:'unlisted'},{publishAt:'2099-01-01'}]) {
      const hidden=article(b.id,b.data.title,b.body,state);
      const page=await renderPost(a,[a,hidden]);
      expect(page.html).not.toContain(b.data.title);
      expect(page.html).not.toContain('/posts/secret/');
      expect(connections(a,[a,hidden])).toEqual({series:[],backlinks:[],related:[]});
      expect(connections(hidden,[a,hidden])).toEqual({series:[],backlinks:[],related:[]});
    }
    const renamed=article(b.id,'新名字');
    expect((await renderPost(a,[a,renamed])).html).toContain('新名字');
  });
  it('推荐去除当前篇、反向引用与目录重复项，没有共同点就留空',()=>{
    const post=article('art','画册','[[cloud]]',{series:'画室'});
    const prev=article('art0','序','[[art]]',{series:'画室'});
    const more=article('more','潮汐','',{tags:[],category:'海'});
    const graph=connections(post,[post,prev,one,two,more]);
    expect(graph.series.map(s=>s.post.id)).toEqual(['art','art0']);
    expect(graph.backlinks.map(s=>s.id)).toEqual(['art0']);
    expect(graph.related.map(s=>s.id)).toEqual(['cloud','rain']);
    expect(connections(more,[more,one,two]).related).toEqual([]);
  });
  it('手工卷号优先，缺号、重复号稳定补齐，书脊波纹端点连续',()=>{
    const items=[{id:'c',series:'海',date:'2022',volume:2},{id:'other',date:'2020'},
      {id:'a',series:'海',date:'2019'},{id:'b',series:'海',date:'2020',volume:2}];
    const numbers=numberSeries(items);
    expect(collateSeries(items,numbers).map(i=>i.id)).toEqual(['a','b','c','other']);
    expect(numbers.get('c')).toEqual({name:'海',index:2,count:3,number:3});
    for(let i=0;i<20;i++) expect(seriesCurve(i)[3]).toEqual(seriesCurve(i+1)[0]);
  });
});
