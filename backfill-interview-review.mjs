#!/usr/bin/env node
/**
 * 补齐面试审核事项：把台账里「待确认 / 观望」但 decisions 中还没有
 * interview-invite 条目的人，注册成 open 状态的事项。
 *
 * 用法:
 *   node backfill-interview-review.mjs --dry    只列名单，不写文件
 *   node backfill-interview-review.mjs          真正写入
 */
import path from 'node:path';
import { readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readLedger } = require('./tools/_csv.cjs');
const { applyDecisionCommand, listDecisions } = await import('./skills/recruit-board/scripts/decisions.mjs');

const ROOT = path.resolve(import.meta.dirname);
const DRY = process.argv.includes('--dry');
const KEY = 'interview-invite';

// 来源轮次：优先用命令行传入的 --run，否则取已有的最新 run 记录
const runArg = process.argv.find(arg => arg.startsWith('--run='));
const RUN_ID = runArg
  ? runArg.slice('--run='.length)
  : (await readdir(path.join(ROOT, 'runtime', 'recruit-board', 'runs')))
      .filter(name => name.endsWith('.json'))
      .sort()
      .pop()
      ?.replace(/\.json$/, '');
if (!RUN_ID) throw new Error('找不到可用的 run 记录，请用 --run=<runId> 指定');

const ledger = readLedger(path.join(ROOT, '02-sourcing', 'dedup-ledger.csv'));
const pending = ledger.rows.filter(row => ['待确认', '观望'].includes((row[5] || '').trim()));

const { items: existing } = await listDecisions(ROOT);
const have = new Set(
  existing
    .filter(item => item.identity?.questionKey === KEY)
    .map(item => item.identity.subjectKey)
);

const todo = pending.filter(row => {
  const key = JSON.stringify([row[1].trim(), row[2].trim()]);
  return !have.has(key);
});

console.log(`台账待决策: ${pending.length} 人`);
console.log(`已有事项  : ${have.size} 人`);
console.log(`待补登记  : ${todo.length} 人`);
console.log(DRY ? '\n[DRY-RUN] 以下名单不会写入：' : '\n开始写入：');

if (!todo.length) process.exit(0);

for (const row of todo) {
  const name = row[1].trim();
  const role = row[2].trim();
  const subjectKey = JSON.stringify([name, role]);
  const rating = (row[4] || '').trim();
  if (DRY) {
    console.log(`  #${String(row[0]).padStart(3)} ${name.padEnd(6)} ${role.padEnd(8)} ${rating}`);
    continue;
  }
  const result = await applyDecisionCommand(ROOT, 'register', {
    requestId: `backfill-${row[0]}-${Date.now()}`,
    expectedRevision: 0,
    identity: { subjectKey, questionKey: KEY, scope: '面试邀约' },
    title: '[未询问时间] 待人工排期',
    source: { runId: RUN_ID },
    context: { scope: 'candidate', candidateId: subjectKey, role }
  });
  console.log(`  写入 #${row[0]} ${name} → ${result?.id ?? 'ok'}`);
}

if (!DRY) console.log('\n完成。');
