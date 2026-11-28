// 按台账里的面试日期，重排桌面「面试简历」文件夹里的 PDF。
// 场景：候选人先在「待定」，后来约上了面试 —— 文件要跟着日期走。
// 用法：
//   node tools/reflow-resumes.cjs           只报告会怎么动，不动文件（默认）
//   node tools/reflow-resumes.cjs --apply   实际移动
// 只动文件名形如「姓名_岗位.pdf」的文件；对不上台账的一律不碰。
const fs = require('fs');
const path = require('path');
const { ROOT, resumeDesk } = require('./_paths.cjs');
const { parseLine } = require('./_csv.cjs');

const argv = process.argv.slice(2);
const deskArg = argv.indexOf('--desk');
const DESK = path.resolve(deskArg >= 0 ? argv[deskArg + 1] : resumeDesk());
const PENDING = '待定';
const apply = argv.includes('--apply');

// 从台账备注里取面试日期（与 fetch-resumes.cjs 同一套规则）
function loadLedger() {
  const csv = fs.readFileSync(path.join(ROOT, '02-sourcing/dedup-ledger.csv'), 'utf8').replace(/^\uFEFF/, '');
  const lines = csv.split(/\r?\n/).filter(l => l.trim());
  const map = new Map();
  for (const ln of lines.slice(1)) {
    const cells = parseLine(ln);
    const name = (cells[1] || '').trim();
    if (!name) continue;
    const note = cells[8] || '';
    let date = PENDING;
    const full = note.match(/(20\d{2})-(\d{2})-(\d{2})[^\d]{0,6}\d{1,2}:\d{2}/);
    if (full) date = `${full[1]}-${full[2]}-${full[3]}`;
    else {
      const short = note.match(/(?<!\d)(\d{2})-(\d{2})\s+\d{1,2}:\d{2}/);
      if (short) date = `${new Date().getFullYear()}-${short[1]}-${short[2]}`;
    }
    const prev = map.get(name);
    // 同一个人出现多行时，有明确日期的优先
    if (!prev || (prev === PENDING && date !== PENDING)) map.set(name, date);
  }
  return map;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (/\.pdf$/i.test(e.name)) out.push(p);
  }
  return out;
}

const ledger = loadLedger();
const files = walk(DESK);
const moves = [], stays = [], unknown = [];

for (const abs of files) {
  const base = path.basename(abs);
  const name = base.replace(/_[^_]+\.pdf$/i, '').replace(/\.pdf$/i, '');
  const curDir = path.relative(DESK, path.dirname(abs)).replace(/\\/g, '/');
  if (!ledger.has(name)) { unknown.push({ file: curDir + '/' + base, reason: '台账无此人' }); continue; }
  const want = ledger.get(name);
  if (curDir === want) { stays.push(curDir + '/' + base); continue; }
  const target = path.join(DESK, want, base);
  moves.push({ name, from: curDir || '(根)', to: want, src: abs, dst: target });
}

if (!moves.length) {
  console.log(`无需移动。桌面共 ${files.length} 份 PDF，均已在正确目录。`);
} else {
  console.log(`${apply ? '执行' : '计划'}移动 ${moves.length} 份：`);
  for (const m of moves) console.log(`  ${m.name}: ${m.from} → ${m.to}`);
  if (apply) {
    for (const m of moves) {
      fs.mkdirSync(path.dirname(m.dst), { recursive: true });
      fs.renameSync(m.src, m.dst);
      console.log(`  已移动 ${m.name} → ${m.to}/`);
    }
    // 清掉空的日期目录（待定 保留）
    for (const e of fs.readdirSync(DESK, { withFileTypes: true })) {
      if (!e.isDirectory() || e.name === PENDING) continue;
      const p = path.join(DESK, e.name);
      if (fs.readdirSync(p).length === 0) { fs.rmdirSync(p); console.log(`  清理空目录 ${e.name}/`); }
    }
  }
}
if (unknown.length) {
  console.log(`\n跳过 ${unknown.length} 份（无法匹配台账）：`);
  for (const u of unknown) console.log(`  ${u.file}  ← ${u.reason}`);
}
if (stays.length) console.log(`\n已在正确位置 ${stays.length} 份。`);
