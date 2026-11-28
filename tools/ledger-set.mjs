#!/usr/bin/env node
/**
 * 台账批量改状态（只改第 6 列「状态」，其余字段原样保留）。
 *
 * 用法:
 *   node tools/ledger-set.mjs pick --role AI实习生 --from 未处理 --to 待初筛 --limit 20 [--newest]
 *   node tools/ledger-set.mjs set --names "张三,李四" --to 沟通中
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LEDGER = path.join(ROOT, '02-sourcing', 'dedup-ledger.csv');

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const mode = argv[0];

function parseLine(line) {
  const out = []; let cur = ''; let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; }
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
const q = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

const raw = fs.readFileSync(LEDGER, 'utf8').replace(/^\uFEFF/, '');
const lines = raw.split('\r\n').filter(Boolean);
const header = lines[0];
const rows = lines.slice(1).map(parseLine);

const to = arg('--to');
if (!to) { console.error('缺少 --to'); process.exit(2); }

let targets = [];
if (mode === 'pick') {
  const role = arg('--role');
  const from = arg('--from');
  const limit = Number(arg('--limit', '20'));
  const newest = argv.includes('--newest');
  let pool = rows.filter((r) => (r[5] || '').trim() === from && (!role || (r[2] || '').trim() === role));
  if (newest) pool = [...pool].sort((a, b) => Number(b[0]) - Number(a[0]));
  targets = pool.slice(0, limit).map((r) => r[1]);
} else if (mode === 'set') {
  targets = (arg('--names', '') || '').split(',').map((s) => s.trim()).filter(Boolean);
} else {
  console.error('用法: pick | set'); process.exit(2);
}

if (!targets.length) { console.log('没有匹配记录，未改动'); process.exit(0); }
const set = new Set(targets);
const fromStatus = arg('--from');
let n = 0;
const done = [];
for (const r of rows) {
  if (!set.has((r[1] || '').trim())) continue;
  if (mode === 'pick' && (r[5] || '').trim() !== fromStatus) continue;
  if ((r[5] || '').trim() === to) continue;
  r[5] = to; n++;
  done.push(r[1]);
}

fs.writeFileSync(LEDGER, '\uFEFF' + [header, ...rows.map((r) => r.map(q).join(','))].join('\r\n') + '\r\n', 'utf8');
console.log(`已改 ${n} 行 → ${to}`);
console.log(targets.join('、'));
