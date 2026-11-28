// 从 BOSS 会话里取候选人自己发的「附件简历 PDF」，落盘归档。
// 原理：附件预览走 preview4boss 接口，返回的就是原始 PDF 字节流（非截图），
//       走预览通道不消耗「简历下载点数」。
// 落点（双写）：
//   桌面  C:\Users\Administrator\Desktop\面试简历\<面试日期>\姓名_岗位.pdf   给人看
//         未排期的进「待定」，定了时间再移
//   工作区 runtime/resumes/待面/姓名_岗位_归档日.pdf                        给看板读
//         （看板只允许读工作区内文件，这份不能省）
// 用法：
//   node tools/fetch-resumes.cjs --only "候选人E"            下载指定人
//   node tools/fetch-resumes.cjs --only "候选人E,候选人V" --dry  只探测不下
//   node tools/fetch-resumes.cjs --from-ledger              台账里所有面试阶段的人
//   --desk "D:/x" 改桌面根目录 | --no-desk 只写工作区 | --out 改工作区副目录
const { connectBoss } = require('./boss/_puppeteer.cjs');
const { ROOT, resumeDesk } = require('./_paths.cjs');
const { parseLine } = require('./_csv.cjs');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const args = process.argv.slice(2);
const arg = (k, d = null) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const flag = k => args.includes(k);

const OUT_DIR = path.resolve(ROOT, arg('--out', 'runtime/resumes/待面'));
const DESK_ROOT = path.resolve(arg('--desk', resumeDesk()));
const NO_DESK = flag('--no-desk');
const DRY = flag('--dry');
const TABS = ['已约面', '已获取简历', '全部'];

// 面试日期从台账备注里取：优先「2026-11-26(周四)15:00」，其次「11-26 16:00」；取不到即待定。
function interviewDateOf(name) {
  try {
    const csv = fs.readFileSync(path.join(ROOT, '02-sourcing/dedup-ledger.csv'), 'utf8').replace(/^\uFEFF/, '');
    for (const ln of csv.split(/\r?\n/)) {
      if (!ln.includes(name)) continue;
      const cells = parseLine(ln);
      if ((cells[1] || '').trim() !== name) continue;
      const note = cells[8] || '';
      const full = note.match(/(20\d{2})-(\d{2})-(\d{2})[^\d]{0,6}\d{1,2}:\d{2}/);
      if (full) return `${full[1]}-${full[2]}-${full[3]}`;
      const short = note.match(/(?<!\d)(\d{2})-(\d{2})\s+\d{1,2}:\d{2}/);
      if (short) return `${new Date().getFullYear()}-${short[1]}-${short[2]}`;
    }
  } catch (e) { /* 读不到就按待定 */ }
  return '待定';
}

function targetsFromLedger() {
  const csv = fs.readFileSync(path.join(ROOT, '02-sourcing/dedup-ledger.csv'), 'utf8').replace(/^\uFEFF/, '');
  const lines = csv.split(/\r?\n/).filter(Boolean);
  const head = parseLine(lines[0]);
  const iName = head.indexOf('姓名'), iRole = head.indexOf('应聘岗位'), iState = head.indexOf('状态');
  const out = [];
  for (const ln of lines.slice(1)) {
    const c = parseLine(ln);
    const st = (c[iState] || '').trim();
    if (!['待发邀约', '发出邀约', '已接受邀约', '已约谈'].includes(st)) continue;
    if ((c[iRole] || '').trim() !== 'AI实习生') continue;
    out.push({ name: (c[iName] || '').trim(), state: st, role: (c[iRole] || '').trim() });
  }
  return out;
}

async function clickTab(page, tab) {
  const ok = await page.evaluate(t => {
    const el = [...document.querySelectorAll('.chat-label-item')].find(e => (e.innerText || '').trim().startsWith(t));
    if (!el) return false;
    el.click(); return true;
  }, tab);
  await sleep(1800);
  return ok;
}

async function openConversation(page, name) {
  for (const tab of TABS) {
    if (!(await clickTab(page, tab))) continue;
    await page.evaluate(() => { const ul = document.querySelector('.user-list'); if (ul) ul.scrollTop = 0; });
    await sleep(700);
    let lastN = 0;
    for (let i = 0; i < 20; i++) {
      const snap = await page.evaluate(nm => {
        const ul = document.querySelector('.user-list');
        if (!ul) return { err: 'no-list' };
        const wraps = [...ul.querySelectorAll('.geek-item-wrap')];
        const hit = wraps.find(w => (w.innerText || '').includes(nm));
        if (hit) { hit.click(); return { hit: true, via: 'visible' }; }
        const before = ul.scrollTop;
        ul.scrollTop = before + ul.clientHeight * 0.9;
        return { hit: false, n: wraps.length, moved: ul.scrollTop > before, bottom: ul.scrollTop + ul.clientHeight >= ul.scrollHeight - 4 };
      }, name);
      if (snap.hit) { await sleep(2600); return { ok: true, tab }; }
      if (!snap.moved && snap.bottom && snap.n === lastN) break;
      lastN = snap.n || lastN;
      await sleep(800);
    }
  }
  return { ok: false, reason: 'list-not-found' };
}

async function whoIsOpen(page) {
  return page.evaluate(() => {
    const sel = ['.name-contet', '.base-info-item .name-contet', '.chat-conversation .name', '.geek-name', '.name-box'];
    for (const s of sel) {
      const el = document.querySelector(s);
      const t = (el?.innerText || '').trim();
      if (t) return t;
    }
    return (document.querySelector('.chat-conversation')?.innerText || '').replace(/\s+/g, ' ').slice(0, 60);
  });
}

// 聊天记录懒加载：打开会话只渲染最近几条，早先发的附件不在 DOM 里。
// 必须先把消息区往上滚，把历史拉出来，否则会误判「没发过简历」。
// 注意：滚动容器是 .conversation-message（overflow:auto）。不要用泛化选择器按高度排序，
// 那样会选中左侧 .user-list（会话列表），滚了也白滚——2026-11-26 踩过。
async function loadHistory(page, rounds = 16) {
  let prevSh = -1, stable = 0;
  for (let i = 0; i < rounds; i++) {
    const r = await page.evaluate(() => {
      const box = document.querySelector('.conversation-message') || document.querySelector('.chat-message-list') || document.querySelector('.chat-record');
      if (!box) return null;
      // 先拉到底再拉到顶，且主动派发 scroll：只在"已经在顶部"时设 scrollTop=0 不会产生滚动事件，
      // 平台就不会继续加载更早的消息。
      box.scrollTop = box.scrollHeight;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
      box.scrollTop = 0;
      box.dispatchEvent(new Event('scroll', { bubbles: true }));
      return { sh: box.scrollHeight, cards: document.querySelectorAll('.message-card-wrap').length };
    });
    if (!r) break;
    if (r.sh === prevSh) { if (++stable >= 3) break; } else stable = 0;
    prevSh = r.sh;
    await sleep(800);
  }
  await sleep(400);
}

async function clickPreview(page) {
  return page.evaluate(() => {
    const cards = [...document.querySelectorAll('.message-card-wrap')].filter(c => /\.pdf/i.test(c.innerText || ''));
    if (!cards.length) {
      const any = [...document.querySelectorAll('.message-card-wrap')].length;
      return { ok: false, reason: 'no-pdf-card', cardCount: any };
    }
    const card = cards[cards.length - 1];
    const fname = (card.innerText || '').split('\n').map(s => s.trim()).find(s => /\.pdf/i.test(s)) || '';
    const btn = [...card.querySelectorAll('.card-btn, button, a')].find(b => /预览|附件简历/.test(b.innerText || ''));
    if (!btn) return { ok: false, reason: 'no-preview-btn', filename: fname };
    try { card.scrollIntoView({ block: 'center' }); } catch (e) {}
    btn.click();
    return { ok: true, filename: fname };
  });
}

async function waitIframe(page, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const src = await page.evaluate(() => {
      const f = document.querySelector('iframe.attachment-iframe');
      return f && f.src && f.offsetWidth > 100 ? f.src : '';
    });
    if (src) return src;
    await sleep(350);
  }
  return '';
}

async function closeDialog(page) {
  await page.evaluate(() => {
    const btns = [...document.querySelectorAll('.boss-dialog__close, .dialog-close, [class*="close-icon"], [class*="closeIcon"]')];
    const b = btns.find(x => x.offsetParent !== null);
    if (b) b.click();
  });
  await sleep(400);
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(400);
}

(async () => {
  let list;
  if (flag('--from-ledger')) list = targetsFromLedger();
  else list = (arg('--only', '') || '').split(',').map(s => s.trim()).filter(Boolean).map(n => ({ name: n, state: '', role: 'AI实习生' }));
  if (!list.length) { console.error('没有目标人。用 --only "姓名" 或 --from-ledger'); process.exit(2); }

  if (!DRY) { fs.mkdirSync(OUT_DIR, { recursive: true }); if (!NO_DESK) fs.mkdirSync(DESK_ROOT, { recursive: true }); }
  const { browser, page } = await connectBoss({ match: p => p.url().includes('zhipin.com/web/chat') });
  if (!page) { console.error('找不到 BOSS 聊天页，请先打开 zhipin.com/web/chat'); process.exit(3); }

  const results = [];
  for (const t of list) {
    const rec = { name: t.name, state: t.state };
    try {
      const open = await openConversation(page, t.name);
      if (!open.ok) { rec.status = 'skip'; rec.reason = open.reason; results.push(rec); await sleep(600); continue; }
      rec.tab = open.tab;
      const who = await whoIsOpen(page);
      rec.openedAs = (who || '').slice(0, 20);
      if (who && !who.includes(t.name)) { rec.status = 'warn-name-mismatch'; results.push(rec); await sleep(600); continue; }

      let pre = await clickPreview(page);
      if (!pre.ok) {
        // 历史没加载全时附件卡不在 DOM 里，拉一轮历史再试一次
        await loadHistory(page);
        pre = await clickPreview(page);
      }
      if (!pre.ok) { rec.status = 'no-pdf'; rec.reason = pre.reason; rec.cardCount = pre.cardCount; results.push(rec); await sleep(600); continue; }
      rec.sourceFilename = pre.filename;

      const src = await waitIframe(page);
      if (!src) { rec.status = 'no-preview'; results.push(rec); await closeDialog(page); continue; }
      const inner = decodeURIComponent((src.split('url=')[1] || '').split('&')[0] || '');
      rec.previewPath = inner.slice(0, 80);

      if (DRY) { rec.status = 'preview-ok'; results.push(rec); await closeDialog(page); continue; }

      const got = await page.evaluate(async p => {
        try {
          const r = await fetch(p, { credentials: 'include' });
          if (!r.ok) return { err: 'http ' + r.status };
          const buf = await r.arrayBuffer();
          const bytes = new Uint8Array(buf);
          let s = '';
          for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
          return { b64: btoa(s), len: bytes.length, ct: r.headers.get('content-type') };
        } catch (e) { return { err: e.message }; }
      }, inner);
      await closeDialog(page);

      if (got.err) { rec.status = 'fetch-fail'; rec.reason = got.err; results.push(rec); continue; }
      const buf = Buffer.from(got.b64, 'base64');
      if (buf.subarray(0, 5).toString() !== '%PDF-') { rec.status = 'not-pdf'; rec.reason = buf.subarray(0, 20).toString('latin1'); results.push(rec); continue; }

      const today = new Date().toISOString().slice(0, 10);
      const role = t.role || 'AI实习生';
      const ivDate = interviewDateOf(t.name);
      // 工作区副本：看板只认工作区内的路径，这份不能省
      const fname = `${t.name}_${role}_${today}.pdf`;
      const abs = path.join(OUT_DIR, fname);
      fs.writeFileSync(abs, buf);
      rec.bytes = buf.length;
      rec.file = path.relative(ROOT, abs).replace(/\\/g, '/');
      rec.interviewDate = ivDate;
      // 桌面主存：按面试日期分目录，未排期的进「待定」
      if (!NO_DESK) {
        const deskDir = path.join(DESK_ROOT, ivDate);
        fs.mkdirSync(deskDir, { recursive: true });
        const deskAbs = path.join(deskDir, `${t.name}_${role}.pdf`);
        fs.writeFileSync(deskAbs, buf);
        rec.deskFile = deskAbs.replace(/\\/g, '/');
      }
      rec.status = 'ok';
      results.push(rec);
    } catch (e) {
      rec.status = 'error'; rec.reason = e.message; results.push(rec);
      await closeDialog(page).catch(() => {});
    }
    await sleep(700);
  }
  await browser.disconnect();
  console.log(JSON.stringify(results, null, 1));
})().catch(e => { console.error('FATAL', e.message); process.exit(1); });
