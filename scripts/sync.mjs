#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { withContentLock } from './content-lock.mjs';
import { applyStore, decodeBackup, encodeBackup, fingerprint, manifest, MAX_BACKUP, readStore, storePaths, validName, validateFiles } from './content-store.mjs';
import { loadEnv, resolveConfig, shellQuote } from './publish.mjs';

/** 以最后一次两端相同的版本为基准。删除必须逐一确认，首轮同名异内容视为冲突。 */
export function mergePlan(local, cloud, base = {}, choices = new Map()) {
  const a = manifest(local), b = manifest(cloud);
  const names = [...new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(base)])].sort();
  const files = new Map();
  const steps = [];
  for (const name of names) {
    if (!validName(name, false)) throw new Error('不支持的同步路径 · ' + name);
    if (a[name] === b[name]) {
      if (a[name]) files.set(name,local.get(name));
      continue;
    }
    const deletion = !!base[name] && (!a[name] || !b[name]);
    const source = deletion ? undefined : a[name] === base[name] ? 'cloud' : b[name] === base[name] ? 'local' : undefined;
    const take = source ?? choices.get(name);
    if (!take) {
      steps.push({ name, action: 'conflict', reason: deletion ? '一端已删除' : '两端改动不同' });
      continue;
    }
    if (!['local','cloud'].includes(take)) throw new Error('无法识别的冲突选择');
    const origin = take === 'local' ? local : cloud;
    if (origin.has(name)) files.set(name, origin.get(name));
    steps.push({name,action: origin.has(name) ? (take === 'local' ? 'push' : 'pull') : (take === 'local' ? 'delete-cloud' : 'delete-local')});
  }
  validateFiles(files, false);
  return { files, steps, conflicts: steps.filter(step=>step.action === 'conflict') };
}

function peer(config, mode, expected = '', bytes) {
  return new Promise((resolve,reject) => {
    const args = ['-T','-o','BatchMode=yes','-o','StrictHostKeyChecking=yes','-o','ConnectTimeout=15','-o','ServerAliveInterval=15','-o','ServerAliveCountMax=4'];
    if (config.port) args.push('-p',config.port);
    const cmd = 'cd ' + shellQuote(config.appDir) + ' && node scripts/sync-peer.mjs ' + mode + ' ' + shellQuote(config.deployContentDir) + ' ' + shellQuote(expected);
    const child = spawn('ssh',[...args,config.sshTarget,cmd],{windowsHide:true});
    const chunks = [];
    let size = 0, diagnostics = '';
    child.on('error',reject);
    child.stdout.on('data',chunk=>{
      size += chunk.length;
      if (size > MAX_BACKUP) { child.kill(); reject(new Error('云端返回的内容过大')); }
      else chunks.push(chunk);
    });
    child.stderr.on('data',chunk=>{ if (diagnostics.length < 2048) diagnostics+=chunk; });
    child.on('close',code=>code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(diagnostics.trim() || 'SSH 连接失败')));
    child.stdin.on('error',error=>{ if (error.code !== 'EPIPE') reject(error); });
    child.stdin.end(bytes);
  });
}

export async function syncContent(config, { apply=false, choices=new Map(), transport=peer } = {}) {
  if (!config.contentDir || !config.explicit.host || !config.explicit.contentDir || !config.explicit.appDir) {
    throw new Error('请先配置 CONTENT_DIR、DEPLOY_HOST、DEPLOY_APP_DIR 和 DEPLOY_CONTENT_DIR');
  }
  if (config.appDir === config.deployContentDir || config.deployContentDir === '/' || config.appDir === '/' ||
      config.appDir.startsWith(config.deployContentDir + '/') || config.deployContentDir.startsWith(config.appDir + '/')) {
    throw new Error('代码和内容必须位于各自独立的目录');
  }
  const store = storePaths(config.contentDir);
  const key = createHash('sha256').update(JSON.stringify([config.sshTarget,config.port,config.deployContentDir])).digest('hex');
  const stateDir = path.join(store.root,'.rainy-sync');
  const state = path.join(stateDir,key+'.json');
  const base = await readFile(state,'utf8').then(raw=>JSON.parse(raw)).catch(error=>{
    if(error.code !== 'ENOENT') throw error;
    return {};
  });
  const local = await readStore(store,false);
  const remote = await decodeBackup(await transport(config,'export'),false);
  const {files, steps, conflicts} = mergePlan(local, remote, base, choices);
  const actions = {push:'推送',pull:'拉取',conflict:'冲突','delete-local':'移除本地','delete-cloud':'移除云端'};
  for (const {name, action, reason} of steps) console.log(actions[action],name,reason ?? '');
  for (const name of choices.keys()) {
    if (!mergePlan(local,remote,base).conflicts.some(c=>c.name===name)) throw new Error('该文件已经没有冲突，请刷新预览 · '+name);
  }
  if (conflicts.length) {
    throw new Error('同步已暂停。逐个用 --local 路径 或 --cloud 路径 选择保留哪一端，再加 --apply。');
  }
  if (!apply) {
    console.log('预览完成 · ' + steps.length + ' 处差异。加 --apply 以同步并记录共同版本。');
    return steps;
  }
  const final = fingerprint(files);
  await withContentLock(store.root,async()=>{
    if (fingerprint(await readStore(store,false)) !== fingerprint(local)) throw new Error('本地内容已变化，请重新预览。');
    if (final !== fingerprint(remote)) {
      const result = JSON.parse((await transport(config,'apply',fingerprint(remote),await encodeBackup(files))).toString());
      console.log('云端已校验并写入 ' + result.count + ' 项，回退点 ' + result.backup);
    }
    if (final !== fingerprint(local)) {
      const result = await applyStore(store, files, fingerprint(local), false);
      console.log('本地已校验并写入 ' + result.count + ' 项，回退点 ' + result.backup);
    }
    const confirmed = await decodeBackup(await transport(config,'export'),false);
    if (fingerprint(confirmed)!==final || fingerprint(await readStore(store,false))!==final) {
      throw new Error('核对时出现新的改动，未更新同步基准，请重新预览。');
    }
    await mkdir(stateDir,{recursive:true,mode:0o700});
    const tmp = path.join(stateDir,randomUUID()+'.tmp');
    await writeFile(tmp,JSON.stringify(manifest(files))+'\n',{flag:'wx',mode:0o600,flush:true});
    await rename(tmp,state);
  });
  console.log('已核对两端 ' + files.size + ' 个文件，历史与回收站分别保留。');
  return steps;
}

async function main() {
  const args = process.argv.slice(2);
  const choices = new Map();
  let apply = false;
  for (let i=0;i<args.length;i++) {
    const arg=args[i];
    if (arg==='--help') {
      console.log('npm run sync -- [--apply] [--local posts/one.md] [--cloud gallery.json]\n默认只预览，冲突逐个指定保留本地或云端。');
      return;
    }
    if (arg==='--apply') apply=true;
    else if (arg==='--local'||arg==='--cloud') {
      const name=args[++i];
      if (!validName(name,false)||choices.has(name)) throw new Error('冲突路径不合法或重复');
      choices.set(name,arg.slice(2));
    } else throw new Error('未知选项 '+arg);
  }
  await syncContent(resolveConfig(loadEnv(process.cwd())),{apply,choices});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
}
