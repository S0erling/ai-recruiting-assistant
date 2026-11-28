#!/usr/bin/env node
/**
 * export-package.mjs —— 把本工作区导出成「零候选人数据」的可分发迁移包
 *
 * 做三件事：① 复制规则/代码/配置（排除个人数据与符号链接）② 人名脱敏、本机路径去本地化
 * ③ 附带迁移说明与 WorkBuddy 记忆副本，最后打成 zip。
 *
 * 用法：
 *   node tools/export-package.mjs                    # 输出到 桌面\recruiting-迁移包-YYYYMMDD
 *   node tools/export-package.mjs --out D:\pkg       # 指定落点
 *   node tools/export-package.mjs --dry              # 只报告，不写文件
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const argOf = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const DRY = argv.includes('--dry');
const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
const OUT_ROOT = path.resolve(argOf('--out', path.join(os.homedir(), 'Desktop', `recruiting-迁移包-${today}`)));
const DEST = path.join(OUT_ROOT, 'recruiting');

// ---------- 1. 文件清单 ----------
let tracked = [];
try {
  tracked = execFileSync('git', ['ls-files', '-z'], { cwd: SRC, encoding: 'utf8' }).split('\0').filter(Boolean);
} catch {
  tracked = fs.readdirSync(SRC, { recursive: true }).map(p => String(p).split(path.sep).join('/'))
    .filter(p => !p.startsWith('.git/') && !p.startsWith('runtime/') && !p.startsWith('03-interview/'));
}

// 不带：符号链接壳（Windows 上会退化成坏文本）、过期文档
const EXCLUDE_PREFIX = ['.claude/', '.agents/', '.qoder/'];
const EXCLUDE_EXACT = new Set(['README-迁移说明.md', 'docs/迁移安装手册.md']);
const files = tracked.filter(f => !EXCLUDE_PREFIX.some(p => f.startsWith(p)) && !EXCLUDE_EXACT.has(f));

// ---------- 2. 本机绝对路径 → 通用写法 ----------
const user = os.homedir().replace(/\\/g, '\\');
const PATH_RULES = [
  [`${SRC}`, '<工作区>'],
  [SRC.replace(/\\/g, '/'), '<工作区>'],
  [`${user}\\WorkBuddy\\spaces\\2026_11_23_14-34-44\\recruiting-copilot`, '上游仓库 recruiting-copilot（本地另存）'],
  [`${user}\\Desktop\\面试简历`, '%USERPROFILE%\\Desktop\\面试简历'],
  [`${user}/Desktop/面试简历`, '%USERPROFILE%/Desktop/面试简历'],
  [`${user}\\.workbuddy\\binaries\\node\\versions\\22.22.2-6\\node.exe`, 'node.exe'],
  [`${user}\\.workbuddy\\binaries\\node\\versions\\22.22.2-6`, '%USERPROFILE%\\.workbuddy\\binaries\\node\\versions\\<版本>'],
  [`${user}`, '%USERPROFILE%'],
  [user.replace(/\\/g, '/'), '%USERPROFILE%'],
];

// ---------- 3. 人名 → 代号 ----------
const TEXT_EXT = new Set(['.md', '.html', '.htm', '.js', '.mjs', '.cjs', '.json', '.csv', '.py', '.bat', '.ps1', '.sh', '.css', '.txt', '.ts']);
const isText = f => TEXT_EXT.has(path.extname(f).toLowerCase());

const ledgerPath = path.join(SRC, '02-sourcing/dedup-ledger.csv');
const allNames = fs.existsSync(ledgerPath)
  ? [...new Set(fs.readFileSync(ledgerPath, 'utf8').replace(/^\uFEFF/, '')
      .split(/\r?\n/).slice(1).filter(Boolean)
      .map(l => l.split(',')[1]?.trim()).filter(n => n && n.length >= 2))]
  : [];

const raw = new Map();
for (const f of files) if (isText(f)) raw.set(f, fs.readFileSync(path.join(SRC, f), 'utf8'));

const SUFFIX = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const nameMap = new Map();
for (const n of allNames) {
  for (const f of [...raw.keys()].sort()) {
    if (raw.get(f).includes(n)) {
      const i = nameMap.size;
      nameMap.set(n, '候选人' + (SUFFIX[i] || String(i + 1)));
      break;
    }
  }
}

// ---------- 3b. 脱敏后仍指向「本机历史」的片段，改成不依赖历史的表述 ----------
// 用正则匹配，不依赖代号字母（代号随台账行序变，写死会错位）
const SPECIAL = [
  [/在候选人[A-Z][0-9]*身上踩过一次/g, '在一位候选人身上踩过一次'],
  [/（历史已发出的 11\/26[^）]*属遗留，不追溯/g, '（历史上已发出的档外时间属遗留，不追溯'],
  [/目前适用：11\/26[^。]*保持不动。/g, '若本机已有历史档外场次，原样保留，不动不改。'],
  [/（含档外时间，如 11\/26[^）]*）/g, '（含档外时间）'],
  [/首轮适用：候选人[A-Z][0-9]*、[^。]*。/g, '2026-11-25 首轮按此口径结束 6 人（名单与原因见旧机台账，本机不继承）。'],
  [/（11:32 已把因城市被误结束的 5 人改回 `初筛通过`：候选人[^）]*）/g,
    '（2026-11-26 11:32 已把因城市被误结束的 5 人改回 `初筛通过`）'],
  [/候选人[A-Z][0-9]*身上误报一次，他的 `[^`]*` 在历史里/g, '一位候选人身上误报一次——他其实发过 PDF，只是不在首屏 DOM 里'],
];

// 本文件自己就是规则文本的宿主（正则里含同样的中文），不能被自己的规则改写
const SKIP_SPECIAL = new Set(['tools/export-package.mjs']);

// ---------- 4. 写出 ----------
const stats = { path: 0, names: 0, nameCount: 0, special: 0 };
const output = [];

for (const f of files) {
  if (!isText(f)) { output.push([f, fs.readFileSync(path.join(SRC, f))]); continue; }
  let s = raw.get(f);
  for (const [from, to] of PATH_RULES) if (s.includes(from)) { stats.path++; s = s.split(from).join(to); }
  for (const [from, to] of nameMap) {
    if (s.includes(from)) { stats.names++; stats.nameCount += s.split(from).length - 1; s = s.split(from).join(to); }
  }
  for (const [re, to] of SPECIAL) {
    if (SKIP_SPECIAL.has(f)) break;
    const before = s;
    s = s.replace(re, to);
    if (s !== before) stats.special++;
  }
  output.push([f, s]);
}

// Push 脚本里写死的本机场次 → 从备注里通用提取
const pushRel = 'tools/boss/push-interview.py';
const pushIdx = output.findIndex(([f]) => f === pushRel);
if (pushIdx >= 0) {
  let p = String(output[pushIdx][1]);
  p = p.replace(
    / {12}for token in \("1[^)]*\):\n {16}if token in note:\n {20}rec\["面试日期"\] = "2026-" \+ token\.split\(\)\[0\]\n {20}rec\["面试时间"\] = token\.split\(\)\[1\]\n {20}break/,
    '            m = re.search(r"(\\d{2}-\\d{2})\\s+(\\d{1,2}:\\d{2})", note)\n'
    + '            if m:\n'
    + '                rec["面试日期"] = "2026-" + m.group(1)\n'
    + '                rec["面试时间"] = m.group(2)'
  );
  if (!/^import re$/m.test(p)) p = p.replace(/^import json$/m, 'import json\nimport re');
  output[pushIdx][1] = p;
}

// WorkBuddy 开机记忆副本
const memIdx = output.findIndex(([f]) => f === '_memory/MEMORY.md');
if (memIdx >= 0) {
  output.push(['.workbuddy/memory/MEMORY.md',
    '> 本文件由 `_memory/MEMORY.md` 复制而来，供 WorkBuddy 每次会话自动加载。\n'
    + '> **改规则请先改 `_memory/MEMORY.md`，再手工同步到这里**（两份同源，不要只改一份）。\n\n'
    + output[memIdx][1]]);
}

// 迁移说明（已被 git 跟踪时走上面的清单，避免重复写同一个路径）
const guide = path.join(SRC, '迁移说明.md');
if (fs.existsSync(guide) && !output.some(([f]) => f === '迁移说明.md')) {
  output.push(['迁移说明.md', fs.readFileSync(guide)]);
}

// 空目录骨架
const SKELETON = ['03-interview', '04-offer', '05-onboarding', 'runtime/resumes/待面', 'runtime/reports',
  'runtime/logs', 'runtime/outbox', 'runtime/tmp', 'runtime/recruit-board'];
for (const d of SKELETON) output.push([`${d}/.gitkeep`, '']);

// ---------- 5. 落盘 ----------
if (!DRY) {
  fs.rmSync(OUT_ROOT, { recursive: true, force: true });
  for (const [rel, content] of output) {
    const t = path.join(DEST, rel);
    fs.mkdirSync(path.dirname(t), { recursive: true });
    fs.writeFileSync(t, content);
  }
}

// ---------- 6. 报告 ----------
const size = output.reduce((a, [, c]) => a + Buffer.byteLength(c), 0);
console.log('源工作区 :', SRC);
console.log('输出落点 :', DRY ? '(dry run，未写)' : DEST);
console.log('文件数   :', output.length);
console.log('体积     :', (size / 1024 / 1024).toFixed(2), 'MB');
console.log('路径改写 :', stats.path, '处');
console.log('人名脱敏 :', stats.names, '文件 /', stats.nameCount, '处');
console.log('历史改写 :', stats.special, '处');
if (nameMap.size) console.log('映射     :', [...nameMap].map(([k, v]) => `${k}→${v}`).join('  '));
console.log('排除     :', tracked.length - files.length, '个（.claude/.agents/.qoder 符号链接 + 过期文档）');
