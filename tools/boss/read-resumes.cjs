#!/usr/bin/env node
/**
 * 批量读取在线简历截图（仅读，不发消息）。
 * 用法: node tools/boss/read-resumes.cjs --names "张三,李四" [--out runtime/tmp/resume-shots.json]
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const NODE_EXE = process.execPath;
const NODE_DIR = path.dirname(NODE_EXE);
const CLI_PKG = path.join('@viyzhu', 'boss-cli-fork', 'dist', 'cli', 'index.js');

function findCli() {
  const cands = [process.env.BOSS_CLI, path.join(NODE_DIR, 'node_modules', CLI_PKG), path.join(NODE_DIR, '..', 'node_modules', CLI_PKG)];
  if (process.env.APPDATA) cands.push(path.join(process.env.APPDATA, 'npm', 'node_modules', CLI_PKG));
  try { const r = execSync('npm root -g', { encoding: 'utf8', windowsHide: true }).trim(); if (r) cands.push(path.join(r, CLI_PKG)); } catch {}
  for (const c of cands) if (c && fs.existsSync(c)) return c;
  throw new Error('找不到 boss CLI');
}
const CLI = findCli();

function run(args) {
  return new Promise((resolve) => {
    const p = spawn(NODE_EXE, [CLI, ...args], { cwd: ROOT, windowsHide: true, env: { ...process.env, PATH: NODE_DIR + ';' + (process.env.PATH || '') } });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString('utf8')));
    p.stderr.on('data', (d) => (out += d.toString('utf8')));
    p.on('close', (code) => resolve({ code, out }));
  });
}

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const names = (arg('--names', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
const outFile = path.resolve(ROOT, arg('--out', 'runtime/tmp/resume-shots.json'));

(async () => {
  const results = [];
  for (const name of names) {
    const c = await run(['chat', name, '--strict']);
    const opened = /成功进入候选人聊天/.test(c.out);
    let shot = null;
    if (opened) {
      const r = await run(['action', 'resume']);
      const m = r.out.match(/在线简历截图文件：(.+\.png)/);
      if (m) shot = m[1].trim();
      else if (/未发现|无法|失败/.test(r.out)) shot = 'ERR:' + (r.out.match(/.*(未发现|无法|失败).*/)?.[0] || '').slice(0, 80);
    }
    results.push({ name, opened, shot, note: opened ? '' : (c.out.match(/(不存在|未找到|多个|匹配)/)?.[0] || '未打开') });
    console.log(`${opened ? '✓' : '✗'} ${name} ${shot ? path.basename(shot) : '—'}`);
    fs.writeFileSync(outFile, JSON.stringify(results, null, 1));
  }
  console.log(`\n完成 ${results.filter((r) => r.shot && !r.shot.startsWith('ERR')).length}/${names.length}，落盘 ${outFile}`);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
