/**
 * 后台文章表单：把 FormData 读成结构化的值，再交给 zod 校验。
 *
 * 新建页和编辑页共用，所以校验规则只有这一处。
 */
import { formatIssues, postSchema, type PostData } from '../content/schema';
import { chinaToday, localTime, parseSchedule, isScheduled } from '../content/publication';

export interface PostFormValues {
  title: string;
  /** 表单里是 <input type="date"> 的值：YYYY-MM-DD */
  date: string;
  publishAt: string;
  visibility: string;
  category: string;
  series: string;
  volume: string;
  /** 逗号分隔的原始输入 */
  tags: string;
  description: string;
  hero: string;
  heroFocus: string;
  draft: boolean;
  /** 新建时才有 */
  fileName: string;
  body: string;
}

export function emptyForm(): PostFormValues {
  return {
    title: '',
    date: chinaToday(),
    publishAt: '',
    visibility: 'public',
    category: '',
    series: '',
    volume: '',
    tags: '',
    description: '',
    hero: '',
    heroFocus: '50',
    draft: false,
    fileName: '',
    body: '',
  };
}

export function readPostForm(form: FormData): PostFormValues {
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const publishMode = form.get('publishMode');
  const draft = publishMode !== 'publish';
  return {
    title: text('title'),
    date: text('date'),
    publishAt: text('publishAt'),
    visibility: text('visibility') || 'public',
    category: text('category'),
    series: text('series'),
    volume: text('volume'),
    tags: text('tags'),
    description: text('description'),
    hero: text('hero'),
    heroFocus: text('heroFocus') || '50',
    draft,
    fileName: text('fileName'),
    // 正文不要 trim：用户可能故意保留缩进或空行
    body: String(form.get('body') ?? ''),
  };
}

export type ParseResult = { ok: true; data: PostData } | { ok: false; errors: string[] };

/**
 * 校验表单。book 来自已有文章（编辑时原样保留），表单里不提供这几个字段。
 * 标签同时接受半角逗号、全角逗号和顿号。
 */
export function parsePostForm(values: PostFormValues, extra: { book?: PostData['book'] } = {}): ParseResult {
  // 必填项先自己查一遍：schema 里 title / category 是 z.string()，空串也能通过，
  // 而没有标题的文章发布出去是没有任何意义的
  const missing: string[] = [];
  if (!values.title) missing.push('标题不能为空');
  if (!values.category) missing.push('分类不能为空');
  if (!values.date) missing.push('日期不能为空');
  if (values.volume && !values.series?.trim()) missing.push('填写卷号前请先填写系列名');
  if (values.volume && (!/^\d+$/.test(values.volume) || Number(values.volume) < 1 || Number(values.volume) > 9999)) {
    missing.push('卷号应为 1 至 9999 的正整数');
  }
  const schedule = values.publishAt ? parseSchedule(values.publishAt) : null;
  if (values.publishAt && !schedule) missing.push('请输入有效的定时时间');
  if (!values.draft && schedule && schedule.getTime() <= Date.now()) {
    missing.push('预约时间已过，请重新选择。要立即发布，请清空定时。');
  }
  if (schedule && values.date > values.publishAt.slice(0, 10)) missing.push('文章日期不能晚于预约时间');
  if (missing.length > 0) return { ok: false, errors: [missing.join('；')] };

  const tags = values.tags
    .split(/[,，、]/)
    .map((tag) => tag.trim())
    .filter(Boolean);

  const parsed = postSchema.safeParse({
    title: values.title,
    date: values.date,
    publishAt: schedule ?? undefined,
    visibility: values.visibility,
    category: values.category,
    series: values.series || undefined,
    volume: values.volume || undefined,
    tags,
    description: values.description || undefined,
    hero: values.hero || undefined,
    heroFocus: values.hero && values.heroFocus ? Number(values.heroFocus) : undefined,
    draft: values.draft,
    book: extra.book,
  });
  if (!parsed.success) return { ok: false, errors: [formatIssues(parsed.error)] };
  return { ok: true, data: parsed.data };
}

/** 已有文章 → 表单的初始值 */
export function toFormValues(data: PostData, body: string): PostFormValues {
  return {
    title: data.title,
    date: data.date.toISOString().slice(0, 10),
    visibility: data.visibility ?? 'public',
    publishAt: data.publishAt && (data.draft || isScheduled(data)) ? localTime(data.publishAt) : '',
    category: data.category,
    series: data.series ?? '',
    volume: data.volume === undefined ? '' : String(data.volume),
    tags: data.tags.join(', '),
    description: data.description ?? '',
    hero: data.hero ?? '',
    heroFocus: String(data.heroFocus ?? 50),
    draft: data.draft,
    fileName: '',
    body: body.replace(/^\r?\n{1,2}/, ''),
  };
}

export function afterSave(form: FormData, message: string, filters?: URLSearchParams) {
  const params = new URLSearchParams(filters);
  params.set('msg', message);
  const token = String(form.get('recoveryToken') ?? '');
  if (/^[a-f0-9-]{24,80}$/i.test(token)) params.set('saved', token);
  return '/admin/?' + params;
}
