#!/usr/bin/env node
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { loadEnv, resolveLocalDir } from './publish.mjs';
import { storePaths } from './content-store.mjs';

const env = loadEnv(process.cwd());
const value = env.CONTENT_DIR?.trim();
const store = storePaths(value ? resolveLocalDir(value) : process.cwd(), !value);
const folders = [
  env.BLOG_POSTS_DIR ? resolveLocalDir(env.BLOG_POSTS_DIR) : store.locations.posts,
  env.BLOG_UPLOADS_DIR ? resolveLocalDir(env.BLOG_UPLOADS_DIR) : store.locations.uploads,
];
for (const folder of folders) {
  await mkdir(path.join(folder), {recursive:true, mode:0o700});
  console.log('已就绪 · ' + folder);
}
