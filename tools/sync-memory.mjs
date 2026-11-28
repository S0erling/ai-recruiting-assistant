#!/usr/bin/env node
/**
 * sync-memory.mjs —— 把规则母版同步成 WorkBuddy 自动加载的副本
 *
 * 两份文件的关系：
 *   _memory/MEMORY.md             母版，人和 AI 都按 AGENTS.md 主动读，随仓库走
 *   .workbuddy/memory/MEMORY.md   副本，WorkBuddy 每次会话自动注入
 *
 * 只改一份，另一处就会用旧规则说话 —— 所以改完母版跑一次本脚本。
 *
 * 用法：
 *   node tools/sync-memory.mjs          # 同步
 *   node tools/sync-memory.mjs --check  # 只检查是否一致（退出码 1 表示不一致，可挂 CI）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, '_memory', 'MEMORY.md');
const DEST = path.join(ROOT, '.workbuddy', 'memory', 'MEMORY.md');
const CHECK = process.argv.includes('--check');

const HEADER = [
  '> 本文件由 `_memory/MEMORY.md` 复制而来，供 WorkBuddy 每次会话自动加载。',
  '> **改规则请先改 `_memory/MEMORY.md`，再跑 `node tools/sync-memory.mjs` 同步过来**（两份同源，不要只改一份）。',
].join('\n');

/** 母版正文：去掉第一行标题（副本自己带标题），其余原样保留 */
function bodyOf(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  const start = lines[0]?.startsWith('# ') ? 1 : 0;
  return lines.slice(start).join('\n').replace(/^\s*\n/, '');
}

if (!fs.existsSync(SRC)) {
  console.error(`找不到母版：${SRC}`);
  process.exit(1);
}

const source = fs.readFileSync(SRC, 'utf8');
const title = source.split(/\r?\n/)[0] || '# 招聘项目长期记忆';
const next = `${title}\n\n${HEADER}\n\n${bodyOf(source)}`;

const current = fs.existsSync(DEST) ? fs.readFileSync(DEST, 'utf8') : '';

if (CHECK) {
  const same = current.replace(/\r\n/g, '\n') === next.replace(/\r\n/g, '\n');
  console.log(same ? '✅ 副本与母版一致' : '❌ 副本与母版不一致，跑一次 node tools/sync-memory.mjs');
  process.exit(same ? 0 : 1);
}

if (current.replace(/\r\n/g, '\n') === next.replace(/\r\n/g, '\n')) {
  console.log('已是最新，无需改动。');
} else {
  fs.mkdirSync(path.dirname(DEST), { recursive: true });
  fs.writeFileSync(DEST, next, 'utf8');
  console.log(`已同步：_memory/MEMORY.md → ${path.relative(ROOT, DEST)}`);
}
