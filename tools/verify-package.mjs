#!/usr/bin/env node
/**
 * verify-package.mjs —— 自检：这个工作区（或迁移包）能不能起来
 *
 * 不需要台账、不需要 BOSS 登录，只验证「代码完整 + 看板可启动」。
 *
 * 用法：
 *   node tools/verify-package.mjs              # 检查当前工作区，端口 7452
 *   node tools/verify-package.mjs D:\recruiting 7460
 */
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WS = path.resolve(process.argv[2] || path.join(HERE, '..'));
const PORT = Number(process.argv[3] || 7452);

const need = [
  'AGENTS.md', 'CONTEXT.md', '_memory/MEMORY.md',
  'skills/recruit-board/scripts/server.mjs',
  'skills/recruit-board/public/app.js',
  'tools/board-url.mjs',
];
let bad = 0;
for (const f of need) {
  const ok = fs.existsSync(path.join(WS, f));
  if (!ok) bad++;
  console.log(`  ${ok ? 'OK  ' : '缺失'}  ${f}`);
}
if (bad) { console.log(`\n关键文件缺 ${bad} 个，先补包再验。`); process.exit(1); }

const child = spawn(process.execPath,
  [path.join(WS, 'skills/recruit-board/scripts/server.mjs'), '--workspace', WS, '--port', String(PORT)],
  { stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
child.stdout.on('data', d => { log += d; });
child.stderr.on('data', d => { log += d; });

const get = p => new Promise(resolve => {
  const req = http.get({ host: '127.0.0.1', port: PORT, path: p, timeout: 3000 }, res => {
    let body = '';
    res.on('data', c => { body += c; });
    res.on('end', () => resolve({ code: res.statusCode, body }));
  });
  req.on('error', e => resolve({ code: 0, body: String(e.code) }));
  req.on('timeout', () => { req.destroy(); resolve({ code: 0, body: 'timeout' }); });
});

const sleep = ms => new Promise(r => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 40 && !up; i++) { await sleep(250); up = (await get('/')).code === 200; }

if (!up) { console.log('\n看板启动失败：\n' + log.slice(0, 600)); child.kill(); process.exit(1); }

const home = await get('/');
const snap = await get('/api/snapshot');
let note = '';
try {
  const j = JSON.parse(snap.body);
  note = j.status === 'ok' ? `正常，${j.counts?.total ?? '?'} 人` : `可服务但无数据（${j.error?.code}）`;
} catch { note = '响应非 JSON'; }

console.log(`\n  首页        HTTP ${home.code}  ${home.body.length}B`);
console.log(`  /api/snapshot HTTP ${snap.code}  ${note}`);
console.log(home.code === 200 && snap.code === 200 ? '\n通过：看板可启动、可服务。' : '\n异常：请查看上方状态码。');

child.kill();
await sleep(200);
process.exit(home.code === 200 && snap.code === 200 ? 0 : 1);
