#!/usr/bin/env node
/**
 * 建档：把「新招呼」里今日的 AI实习生 新投递登记进台账，状态一律 `未处理`。
 * 只登记，不读简历、不评级、不发消息。
 *
 * 用法:
 *   node tools/enroll-new.mjs --limit 40 [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { parseLine } = require('./_csv.cjs');

const ROOT = path.resolve(import.meta.dirname, '..');
const LEDGER = path.join(ROOT, '02-sourcing', 'dedup-ledger.csv');
const SRC = path.join(ROOT, 'runtime', 'tmp', 'new-greet-today.json');
const ROLE = 'AI实习生';
const ROUND = process.env.ROUND || 'R7';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const LIMIT = Number(arg('--limit', '40'));
const DRY = argv.includes('--dry');

const q = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

const raw = fs.readFileSync(LEDGER, 'utf8').replace(/^\uFEFF/, '');
const lines = raw.split('\r\n').filter(Boolean);
const header = lines[0];
const rows = lines.slice(1).map((l) => parseLine(l));

// 第 10 列「最后动作」：新建档行写今天，供 sync-stale-status.mjs 判断沉淀。
// 老台账（九列）在写入时统一补这一列，避免行宽不一致。
const TODAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());
const HAS_LAST_ACTION = header.split(',').length >= 10;

// 已有姓名 → 当前状态
const existing = new Map();
for (const r of rows) existing.set((r[1] || '').trim(), { status: (r[5] || '').trim(), round: (r[6] || '').trim(), row: r });
let seq = 0;
for (const r of rows) { const n = parseInt(r[0], 10); if (n > seq) seq = n; }

const data = JSON.parse(fs.readFileSync(SRC, 'utf8'));
const isToday = (t) => /^\d{1,2}:\d{2}$/.test(t);

// 今日 AI实习生，按列表顺序（时间倒序），跳过已在流程中的人
const pool = data.todayAi.filter((r) => isToday(r.time));
const skipActive = new Set(['初筛通过', '第一轮沟通', '第二轮沟通', '第三轮沟通', '待确认', '观望', '待沟通',
  '信息不全', '待发邀约', '发出邀约', '已接受邀约', '面试中', '面试结束', '待初筛', '未处理']);

const picked = [];
const skipped = [];
for (const r of pool) {
  if (picked.length >= LIMIT) break;
  const prev = existing.get(r.name);
  if (prev && skipActive.has(prev.status)) { skipped.push(`${r.name}（台账${prev.status}，跳过）`); continue; }
  picked.push({ ...r, prev });
}

const out = [];
for (const p of picked) {
  seq += 1;
  const bg = p.msg.replace(/\s+/g, ' ').slice(0, 90);
  const note = p.prev
    ? `${p.time} ${ROUND} 重复投递建档（台账第 ${p.prev.row[0]} 行原为 ${p.prev.status}，前次未实质评估，本次重新走流程）；原话：${bg}`
    : `${p.time} ${ROUND} 新招呼建档（未读简历、未评级）；原话：${bg}`;
  out.push([seq, p.name, ROLE, bg, '待评', '未处理', ROUND, '', note, TODAY].map(q).join(','));
}

console.log(`候选池 ${pool.length} 人；本轮建档 ${out.length} 人（上限 ${LIMIT}）`);
if (skipped.length) console.log(`跳过 ${skipped.length}：${skipped.join('；')}`);
console.log('\n=== 本轮建档名单 ===');
picked.forEach((p, i) => console.log(`${String(i + 1).padStart(2)}. ${p.time} ${p.name}${p.prev ? '  ← 重复投递(原' + p.prev.status + ')' : ''}`));

if (DRY) { console.log('\n[dry] 未写盘'); process.exit(0); }

// 老台账（九列）逐行补上「最后动作」，否则新老行宽不一致
const outHeader = HAS_LAST_ACTION ? header : `${header},最后动作`;
const body = lines.slice(1).map(line => HAS_LAST_ACTION ? line : `${line},${TODAY}`);
fs.writeFileSync(LEDGER, '\uFEFF' + outHeader + '\r\n' + body.join('\r\n') + (body.length ? '\r\n' : '') + out.join('\r\n') + '\r\n', 'utf8');
console.log(`\n已写入台账，新增 ${out.length} 行，序号 ${seq - out.length + 1}–${seq}`);
