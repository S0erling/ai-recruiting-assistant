#!/usr/bin/env node
/**
 * 通过 boss CLI 发送消息，避免 shell 传参导致中文被截断/吞字。
 *
 * 用法:
 *   node tools/send-msg.mjs chat <姓名>        打开候选人会话（--strict）
 *   node tools/send-msg.mjs send <文件路径>     发送文件内的 UTF-8 文本到当前会话
 *   node tools/send-msg.mjs raw <参数...>      直接透传参数（调试用）
 *   node tools/send-msg.mjs doctor            自检：打印实际使用的路径
 *
 * 本脚本不硬编码用户名与盘符，换机器可直接用。查找顺序：
 *   node      = 运行本脚本的那个 node
 *   boss CLI  = $BOSS_CLI > 与 node 同级 node_modules > 上级 node_modules > %APPDATA%/npm > npm root -g
 */
import { spawn, execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

const NODE_EXE = process.execPath;
const NODE_DIR = path.dirname(NODE_EXE);
const WORKSPACE = path.resolve(import.meta.dirname, '..');
const CLI_PKG = path.join('@viyzhu', 'boss-cli-fork', 'dist', 'cli', 'index.js');

function findCli() {
  const cands = [];
  if (process.env.BOSS_CLI) cands.push(process.env.BOSS_CLI);
  cands.push(path.join(NODE_DIR, 'node_modules', CLI_PKG));
  cands.push(path.join(NODE_DIR, '..', 'node_modules', CLI_PKG));
  if (process.env.APPDATA) cands.push(path.join(process.env.APPDATA, 'npm', 'node_modules', CLI_PKG));
  try {
    const root = execSync('npm root -g', { encoding: 'utf8', windowsHide: true }).trim();
    if (root) cands.push(path.join(root, CLI_PKG));
  } catch { /* npm 不可用时忽略 */ }
  for (const c of cands) if (c && existsSync(c)) return c;
  console.error('找不到 boss CLI。已尝试:\n  ' + cands.join('\n  '));
  console.error('请安装: npm i -g @viyzhu/boss-cli-fork   或用环境变量 BOSS_CLI 指定入口 js 的绝对路径');
  process.exit(3);
}

const CLI = findCli();

function run(args) {
  return new Promise((resolve) => {
    const p = spawn(NODE_EXE, [CLI, ...args], {
      cwd: WORKSPACE,
      windowsHide: true,
      env: { ...process.env, PATH: NODE_DIR + ';' + (process.env.PATH || '') },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString('utf8')));
    p.stderr.on('data', (d) => (out += d.toString('utf8')));
    p.on('close', (code) => resolve({ code, out }));
  });
}

const [mode, ...rest] = process.argv.slice(2);

if (mode === 'chat') {
  const name = rest.join(' ');
  const r = await run(['chat', name, '--strict']);
  console.log(r.out);
  process.exit(r.code === 0 ? 0 : 1);
} else if (mode === 'send') {
  const file = rest[0];
  const text = readFileSync(path.resolve(WORKSPACE, file), 'utf8').replace(/^\uFEFF/, '').trim();
  if (!text) {
    console.error('消息文件为空');
    process.exit(2);
  }
  console.log(`[发送长度 ${text.length} 字]`);
  const r = await run(['send', '--text', text]);
  console.log(r.out);
  process.exit(r.code === 0 ? 0 : 1);
} else if (mode === 'raw') {
  const r = await run(rest);
  console.log(r.out);
  process.exit(r.code === 0 ? 0 : 1);
} else if (mode === 'doctor') {
  console.log('node      :', NODE_EXE);
  console.log('workspace :', WORKSPACE);
  console.log('boss CLI  :', CLI);
  process.exit(0);
} else {
  console.error('用法: chat <姓名> | send <文件> | raw <参数...> | doctor');
  process.exit(1);
}
