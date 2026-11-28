#!/usr/bin/env node
/**
 * 按 JSON 批量回写台账（状态/评级/备注），只动这三列，其余原样。
 * 用法: node tools/ledger-apply.mjs --file runtime/tmp/r7-verdict.json [--dry]
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const LEDGER = path.join(ROOT, '02-sourcing', 'dedup-ledger.csv');
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const FILE = path.resolve(ROOT, arg('--file'));
const DRY = argv.includes('--dry');

function parseLine(line) {
  const out = []; let cur = ''; let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false; } else cur += ch; }
    else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur) ; return out;
}
const q = (v) => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

const raw = fs.readFileSync(LEDGER, 'utf8').replace(/^\uFEFF/, '');
const lines = raw.split('\r\n').filter(Boolean);
const header = lines[0];
const rows = lines.slice(1).map(parseLine);

const plan = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const byName = new Map();
for (const r of rows) {
  const k = (r[1] || '').trim();
  if (!byName.has(k)) byName.set(k, []);
  byName.get(k).push(r);
}

let done = 0; const miss = [];
for (const p of plan) {
  const cands = (byName.get(p.name) || []).filter((r) => (r[5] || '').trim() === '待初筛');
  const row = cands[0];
  if (!row) { miss.push(p.name); continue; }
  if (p.status) row[5] = p.status;
  if (p.rating) row[4] = p.rating;
  if (p.note) row[8] = p.note;
  done++;
}

console.log(`回写 ${done}/${plan.length} 行`);
if (miss.length) console.log('未匹配到「待初筛」行：', miss.join('、'));
if (DRY) { console.log('[dry] 未写盘'); process.exit(0); }

fs.writeFileSync(LEDGER, '\uFEFF' + [header, ...rows.map((r) => r.map(q).join(','))].join('\r\n') + '\r\n', 'utf8');
const left = rows.filter((r) => (r[5] || '').trim() === '待初筛').map((r) => r[1]);
console.log('仍在「待初筛」：', left.length ? left.join('、') : '无（本批已走完）');
