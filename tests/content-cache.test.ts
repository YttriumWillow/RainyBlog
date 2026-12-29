import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { digest, applyScheduledEdits } from '../src/lib/content/working';
import { connections } from '../src/lib/content/relations';
import { toEntry } from '../src/lib/content/entries';
import { postSchema } from '../src/lib/content/schema';
import type { Post } from '../src/lib/content/posts';

let root = '';
afterEach(async () => {
  vi.unstubAllEnvs();
  if (root) await rm(root, { recursive: true, force: true });
  root = '';
});

const source = (title: string, extra = '') =>
  `---\ntitle: ${title}\ncategory: Notes\ndate: 2020-01-01\n${extra}---\nBody\n`;

it('rechecks changed working files and due times without overwriting external edits', async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'content-cache-'));
  vi.stubEnv('CONTENT_DIR', root);
  vi.stubEnv('BLOG_POSTS_DIR', '');
  await mkdir(path.join(root, 'posts'));
  await mkdir(path.join(root, 'working'));
  const live = source('Live');
  const file = path.join(root, 'posts', 'one.md');
  const work = path.join(root, 'working', 'one.json');
  await writeFile(file, live);
  await writeFile(work, JSON.stringify({ base: digest(live), text: source('Draft', 'draft: true\n') }));
  expect(await applyScheduledEdits()).toEqual([]);
  const due = Date.parse('2028-01-01T00:00:00Z');
  await writeFile(work, JSON.stringify({ base: digest(live), text: source('Next', 'publishAt: 2028-01-01T00:00:00Z\n') }));
  expect(await applyScheduledEdits(due - 1)).toEqual([]);
  await writeFile(file, source('Else'));
  expect((await applyScheduledEdits(due))[0].message).toContain('暂停');
  expect(await readFile(file, 'utf8')).toContain('Else');
  await writeFile(file, live);
  expect(await applyScheduledEdits(due)).toEqual([]);
  expect(await readFile(file, 'utf8')).toContain('Next');
});

function post(id: string, body = '', fields = {}): Post {
  return { id, body, filePath: id, size: body.length, mtimeMs: 1,
    data: postSchema.parse({ title: id, category: 'Notes', date: '2020-01-01', ...fields }) };
}

it('refreshes reader relationships and word counts when content or visibility changes', () => {
  const a = post('alpha', '[[beta]]');
  const b = post('beta', 'two words');
  expect(connections(b, [a, b]).backlinks.map(p => p.id)).toEqual(['alpha']);
  a.body = 'no links';
  expect(connections(b, [a, b]).backlinks).toEqual([]);
  a.body = '[[beta]]';
  b.data.visibility = 'unlisted';
  expect(connections(a, [a, b]).related).toEqual([]);
  b.data.visibility = 'public';
  expect(connections(b, [a, b]).backlinks.map(p => p.id)).toEqual(['alpha']);
  expect(toEntry(b).words).toBe(2);
  b.body = 'three other words';
  expect(toEntry(b).words).toBe(3);
});
