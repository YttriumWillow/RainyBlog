import { describe, expect, it } from 'vitest';
import { compareFields, contextLines } from '../src/lib/admin/review';
import { compareText } from '../src/lib/admin/compare';
import { formatTime, snapshotReason } from '../src/lib/admin/timeline';

describe('写作记录时间', () => {
  it('不同设备时区下都按北京时间显示，能跨日、跨年并区分同一分钟的两次保存', () => {
    expect(formatTime('2026-12-31T16:00:02.345Z')).toBe('2027-01-01 00:00:02');
    expect(formatTime(Date.parse('2026-12-31T23:30:19+08:00'))).toBe('2026-12-31 23:30:19');
    expect(formatTime('bad')).toBe('时间未知');
    expect(snapshotReason('before-scheduled')).toBe('定时更新前');
    expect(snapshotReason('custom-reason')).toBe('custom-reason');
  });
});

describe('表单与浏览器备份对比', () => {
  it('只比较会恢复的值，区分未填写和旧版缺失的字段', () => {
    const {changes,body} = compareFields(
      { title:'标题',visibility:'private',heroFocus:'42',tags:'技术',body:'第一行\r\n第二行' },
      { title:'标题',visibility:'unlisted',tags:'',publishAt:'2030-04-03T09:30',body:'第一行\n第二行' },
    );
    expect(changes).toEqual([
      {label:'标签',oldValue:'技术',newValue:'（未填写）'},
      {label:'预约时间',oldValue:'（未填写）',newValue:'2030-04-03 09:30（北京时间）'},
      {label:'可见性',oldValue:'私密',newValue:'仅链接可见'},
    ]);
    expect(body).toMatchObject({ok:true,added:0,removed:0});
    expect(compareFields({body:'保留正文'},{}).body).toMatchObject({ok:true,added:0,removed:0});
  });
  it('长文跳过无改动区段，邻近的变更不重复显示上下文', () => {
    const original = Array.from({length:22},(_,i)=>'原文'+i);
    const edited = original.slice();
    edited[3]='修改三'; edited[5]='修改五'; edited[17]='修改十七';
    const result=compareText(original.join('\n'),edited.join('\n'));
    if (!result.ok) throw new Error(result.reason);
    const rows=contextLines(result.lines);
    expect(rows.filter(row=>row===null)).toHaveLength(3);
    expect(rows.filter(row=>row?.text==='原文4')).toHaveLength(1);
    expect(rows.filter(row=>row?.kind==='added')).toHaveLength(3);
    expect(rows.filter(row=>row?.kind==='removed')).toHaveLength(3);
    expect(rows.some(row=>row?.text==='原文10')).toBe(false);
  });
  it('只改文章信息时不展示未变更的数千行正文', () => {
    const body='正文\n'.repeat(5000);
    const result=compareFields({body},{body,title:'新标题'});
    expect(result.changes[0].newValue).toBe('新标题');
    if (!result.body.ok) throw new Error(result.body.reason);
    expect(contextLines(result.body.lines)).toEqual([]);
  });
});
