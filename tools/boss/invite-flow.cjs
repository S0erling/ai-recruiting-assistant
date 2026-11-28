const { connectBoss } = require('./_puppeteer.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const SEND = process.argv.includes('--send');
const log = (...a) => console.log('[s]', ...a);

(async () => {
  const { browser, page } = await connectBoss();
  await page.bringToFront();
  await sleep(600);

  const who = await page.evaluate(() => (document.querySelector('.name-contet')?.innerText || '').trim());
  log('会话对象', who);

  // 打开约面试弹窗
  const pos = await page.evaluate(() => {
    const tip = [...document.querySelectorAll('.chat-tooltip-custom')].find(e => (e.textContent || '').trim() === '约面试');
    if (!tip) return null;
    let btn = tip.parentElement;
    while (btn && !btn.classList.contains('operate-btn')) btn = btn.parentElement;
    if (!btn) return null;
    btn.classList.remove('mini-hide');
    const r = btn.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  if (!pos) { log('未找到约面试按钮'); await browser.disconnect(); return; }
  await page.mouse.click(pos.x, pos.y);
  await sleep(2600);
  const opened = await page.evaluate(() => !!document.querySelector('.boss-popup__content'));
  log('弹窗', opened ? '已打开' : '未打开');
  if (!opened) { await page.screenshot({ path: 'runtime/tmp/invite-step0.png' }); await browser.disconnect(); return; }

  // 选日期
  const dp = await page.evaluate(() => {
    const inp = document.querySelector('.boss-popup__content input[placeholder="选择日期"]');
    if (!inp) return null;
    inp.scrollIntoView({ block: 'center' });
    const r = inp.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  log('日期框', JSON.stringify(dp));
  if (dp) {
    await page.mouse.click(dp.x, dp.y);
    await sleep(1400);
    const cell = await page.evaluate(() => {
      const panel = document.querySelector('.datepicker-pannel.datepicker-day');
      if (!panel) return { err: 'no-panel' };
      const cells = [...panel.querySelectorAll('.cell.day')].map(e => ({ t: (e.textContent || '').trim(), cls: e.className }));
      const target = [...panel.querySelectorAll('.cell.day')].find(e => (e.textContent || '').trim() === '27' && !/disabled/.test(e.className));
      if (!target) return { err: 'no-27', sample: cells.slice(0, 40) };
      const r = target.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), cls: target.className };
    });
    log('日期格', JSON.stringify(cell).slice(0, 300));
    if (cell && !cell.err) { await page.mouse.click(cell.x, cell.y); await sleep(1200); }
  }

  // 选时间
  const tp = await page.evaluate(() => {
    const inp = document.querySelector('.boss-popup__content input[placeholder="选择开始时间"]');
    if (!inp) return null;
    const r = inp.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  log('时间框', JSON.stringify(tp));
  if (tp) {
    await page.mouse.click(tp.x, tp.y);
    await sleep(1400);
    const lists = await page.evaluate(() => [...document.querySelectorAll('.time-container .time-select-ul')].map(ul => [...ul.querySelectorAll('li')].map(li => (li.textContent || '').trim()).slice(0, 30)));
    log('时间列表', JSON.stringify(lists).slice(0, 400));
    for (const [ci, label] of [[0, '14'], [1, '30']]) {
      const hit = await page.evaluate((ci, lb) => {
        const ul = document.querySelectorAll('.time-container .time-select-ul')[ci];
        if (!ul) return null;
        const li = [...ul.querySelectorAll('li')].find(e => (e.textContent || '').trim() === lb);
        if (!li) return null;
        li.scrollIntoView({ block: 'center' });
        const r = li.getBoundingClientRect();
        return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
      }, ci, label);
      log(`选 ${label}`, JSON.stringify(hit));
      if (hit) { await page.mouse.click(hit.x, hit.y); await sleep(900); }
    }
  }

  const vals = await page.evaluate(() => {
    const box = document.querySelector('.boss-popup__content');
    const q = s => (box?.querySelector(s) || {}).value;
    return {
      role: q('.job-select input') ?? q('input.input'),
      date: q('input[placeholder="选择日期"]'),
      time: q('input[placeholder="选择开始时间"]'),
      addr: q('.interview-address input'),
      contact: (box?.querySelector('.interview-contact, .contact-select')?.innerText || '').slice(0, 40),
      dialogText: (box?.innerText || '').replace(/\n{2,}/g, '\n').slice(0, 400)
    };
  });
  log('表单值', JSON.stringify(vals, null, 1));
  await page.screenshot({ path: 'runtime/tmp/invite-filled.png' });

  if (SEND) {
    const btn = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.boss-popup__content button, .boss-popup__content .btn-v2')].find(e => (e.innerText || '').trim() === '发送');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    });
    log('发送按钮', JSON.stringify(btn));
    if (btn) {
      await page.mouse.click(btn.x, btn.y);
      await sleep(2600);
      const after = await page.evaluate(() => ({
        dialogGone: !document.querySelector('.boss-popup__content'),
        toast: [...document.querySelectorAll('[class*="toast"], [class*="message-tip"]')].map(e => (e.innerText || '').trim()).filter(Boolean).slice(0, 3)
      }));
      log('发送后', JSON.stringify(after));
      await page.screenshot({ path: 'runtime/tmp/invite-sent.png' });
    }
  } else {
    log('未点发送（加 --send 才发）');
  }

  await browser.disconnect();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
