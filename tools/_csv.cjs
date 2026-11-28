/**
 * 台账 CSV 的引号感知读写（RFC4180）。
 * 台账第 9 列「备注」常含英文逗号，必须用引号包裹；裸 split(',') 会被截断并破坏整行。
 *
 * CJS 用法:  const { parseLine, stringifyRow, readLedger } = require('./_csv.cjs');
 * ESM 用法:  import { createRequire } from 'node:module'; const { readLedger } = createRequire(import.meta.url)('./_csv.cjs');
 */
const fs = require('fs');
const path = require('path');

/** 解析单个 CSV 行，支持 "" 转义 */
function parseLine(line) {
  const out = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQ = false;
      } else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/** 单字段按需加引号 */
const q = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

/** 行数组 -> CSV 行文本 */
const stringifyRow = (cells) => cells.map(q).join(',');

/** 读全表：返回 { header, rows, trailer }，rows 为二维数组 */
function readLedger(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const bom = raw.startsWith('\uFEFF');
  const body = raw.replace(/^\uFEFF/, '');
  const lines = body.split('\r\n');
  const trailer = lines.length && lines[lines.length - 1] === '' ? 1 : 0;
  const data = lines.filter((l, i) => !(trailer && i === lines.length - 1)).filter(Boolean);
  return { bom, header: parseLine(data[0]), rows: data.slice(1).map(parseLine), lineCount: data.length };
}

/** 写全表（保持 BOM + CRLF + 末尾换行） */
function writeLedger(file, header, rows) {
  const out = '\uFEFF' + [header, ...rows.map(stringifyRow)].join('\r\n') + '\r\n';
  fs.writeFileSync(file, out, 'utf8');
}

const LEDGER_PATH = path.resolve(__dirname, '..', '02-sourcing', 'dedup-ledger.csv');

module.exports = { parseLine, q, stringifyRow, readLedger, writeLedger, LEDGER_PATH };
