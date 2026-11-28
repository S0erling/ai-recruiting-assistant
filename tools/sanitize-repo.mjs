#!/usr/bin/env node
/**
 * sanitize-repo.mjs —— 把「已跟踪文件」里的真人姓名替换成代号
 *
 * 为什么需要：台账和简历被 .gitignore 挡住了，但文档里「拿某人举例」的说明句
 * 仍然带真名（CONTEXT.md、docs/、tools/ 注释里都有）。这些文件要进仓库，就得换名。
 *
 * 设计要点：
 *   1. 姓名清单**只从本地台账读**（02-sourcing/dedup-ledger.csv，不进仓库），
 *      所以本脚本本身不含任何真人姓名，可以安全提交。
 *   2. 代号沿用已有映射（--map），保证「同一代号全文指同一人」；新名字从已有代号之后续排。
 *   3. 只给**真的出现在文件里**的名字分配代号，不给整本台账编号。
 *   4. 先按名字长度降序替换，避免「张甲」把「张甲乙」拆坏。
 *   5. 默认只报告，加 --apply 才落盘。
 *
 * 用法：
 *   node tools/sanitize-repo.mjs                        # 只报告会改哪些文件、改多少处
 *   node tools/sanitize-repo.mjs --apply                # 真正改写
 *   node tools/sanitize-repo.mjs --map <json> --apply   # 沿用已有代号（补新文件时用）
 *   node tools/sanitize-repo.mjs --report               # 额外把映射写到 runtime/tmp/（已被 gitignore）
 *
 * 关于 --map：此前已经脱敏过的文件里，某人是「候选人E」，补新文件时必须沿用同一个代号，
 * 否则「同一代号全文指同一人」这句承诺就破了。映射文件含真名，只能放 runtime/tmp（已 gitignore）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LEDGER = path.join(ROOT, '02-sourcing', 'dedup-ledger.csv');
const REPORT_PATH = path.join(ROOT, 'runtime', 'tmp', 'sanitize-map.json');

const argv = process.argv.slice(2);
const APPLY = argv.includes('--apply');
const WANT_REPORT = argv.includes('--report');
const MAP_PATH = (() => {
  const i = argv.indexOf('--map');
  return i >= 0 ? path.resolve(ROOT, argv[i + 1] || '') : null;
})();

/** 二进制/资源文件不参与替换 */
const SKIP_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.ico', '.pdf', '.woff', '.woff2', '.ttf', '.zip']);

/** 姓名只从本地台账取；台账不在仓库里，脚本因此可以安全提交 */
function readNames() {
  if (!fs.existsSync(LEDGER)) {
    console.error(`找不到台账：${LEDGER}\n这个脚本依赖本地台账提供姓名清单（台账不进仓库）。`);
    process.exit(1);
  }
  const raw = fs.readFileSync(LEDGER, 'utf8').replace(/^\uFEFF/, '');
  const rows = raw.split(/\r?\n/).filter(l => l.trim());
  const names = [];
  for (const line of rows.slice(1)) {
    const name = (line.split(',')[1] || '').trim();
    if (name.length >= 2 && !names.includes(name)) names.push(name);
  }
  return names;
}

/** 候选人A..Z，之后 Excel 式进位 AA/AB —— 保持短、可读、稳定 */
function codeOf(index) {
  let n = index;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return `候选人${s}`;
}

/** 已跟踪文件（只动 git 认得的东西，不碰 runtime / 简历） */
function trackedFiles() {
  const out = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' });
  return out.split('\0').filter(Boolean);
}

// ---------------------------------------------------------------- 1. 先把文件读进内存
const docs = [];
for (const rel of trackedFiles()) {
  if (SKIP_EXT.has(path.extname(rel).toLowerCase())) continue;
  const abs = path.join(ROOT, rel);
  try {
    docs.push({ rel, abs, text: fs.readFileSync(abs, 'utf8') });
  } catch { /* 读不了的跳过 */ }
}

// ---------------------------------------------------------------- 2. 找出真正出现的名字
const names = readNames();
const present = new Set();
for (const name of names) {
  if (docs.some(d => d.text.includes(name))) present.add(name);
}

// ---------------------------------------------------------------- 3. 代号分配：先沿用，再续排
let preset = new Map();
if (MAP_PATH) {
  if (!fs.existsSync(MAP_PATH)) {
    console.error(`映射文件不存在：${MAP_PATH}`);
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(MAP_PATH, 'utf8'));
  preset = new Map(Object.entries(raw.mapping ?? raw));
  console.log(`沿用已有映射 ${preset.size} 条`);
}

const usedCodes = new Set(preset.values());
let nextIdx = 0;
while (usedCodes.has(codeOf(nextIdx))) nextIdx++;

const mapping = new Map();
const fresh = [];
for (const name of names) {
  if (!present.has(name)) continue;
  if (preset.has(name)) mapping.set(name, preset.get(name));
  else fresh.push(name);
}
for (const name of fresh) mapping.set(name, codeOf(nextIdx++));
if (fresh.length) console.log(`新分配代号 ${fresh.length} 个：${fresh.map(n => mapping.get(n)).join('、')}`);
console.log('');

// ---------------------------------------------------------------- 4. 替换（长名优先）
const ordered = [...mapping.keys()].sort((a, b) => b.length - a.length);
const overlaps = [];
for (const a of mapping.keys()) {
  for (const b of mapping.keys()) {
    if (a !== b && b.includes(a)) overlaps.push(`${a} ⊂ ${b}`);
  }
}
if (overlaps.length) {
  console.log('注意：存在包含关系的姓名，已按长度降序替换，请复核：');
  for (const o of overlaps) console.log(`  - ${o}`);
  console.log('');
}

let totalHits = 0;
const touched = [];
for (const doc of docs) {
  let next = doc.text;
  let hits = 0;
  for (const name of ordered) {
    const parts = next.split(name);
    const n = parts.length - 1;
    if (n > 0) {
      hits += n;
      next = parts.join(mapping.get(name));
    }
  }
  if (hits > 0) {
    totalHits += hits;
    touched.push({ rel: doc.rel, hits });
    if (APPLY) fs.writeFileSync(doc.abs, next, 'utf8');
  }
}

touched.sort((a, b) => b.hits - a.hits);
if (!touched.length) {
  console.log('已跟踪文件里没有命中任何台账姓名，无需脱敏。');
} else {
  console.log(`${APPLY ? '已改写' : '待改写'} ${touched.length} 个文件，共 ${totalHits} 处：`);
  for (const t of touched) console.log(`  ${String(t.hits).padStart(4)}  ${t.rel}`);
}

if (WANT_REPORT) {
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify({
    _note: '含真实姓名，仅存本机，勿提交',
    generatedAt: new Date().toISOString(),
    mapping: Object.fromEntries(mapping),
    touched,
  }, null, 2), 'utf8');
  console.log(`\n映射已写入 ${path.relative(ROOT, REPORT_PATH)}（gitignore 已挡住，勿提交）`);
}

if (!APPLY && touched.length) console.log('\n以上为预览。确认无误后加 --apply 落盘。');
