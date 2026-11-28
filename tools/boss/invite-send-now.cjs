const { connectBoss } = require('./_puppeteer.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { browser, page } = await connectBoss();
  await page.bringToFront();
  await sleep(600);
  const pre = await page.evaluate(() => {
    const box = document.querySelector('.boss-popup__content');
    if (!box) return { err: 'no-dialog' };
    const q = s => (box.querySelector(s) || {}).value;
    return { date: q('input[placeholder="选择日期"]'), time: q('input[placeholder="选择开始时间"]'), who: (document.querySelector('.name-contet')?.innerText || '').trim() };
  });
  console.log('PRE', JSON.stringify(pre));
  if (pre.err || !pre.date || !pre.time) { console.log('表单未就绪，放弃发送'); await browser.disconnect(); return; }
  const btn = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.boss-popup__content button, .boss-popup__content .btn-v2')].find(e => (e.innerText || '').trim() === '发送');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  console.log('BTN', JSON.stringify(btn));
  if (!btn) { await browser.disconnect(); return; }
  await page.mouse.click(btn.x, btn.y);
  await sleep(3000);
  const after = await page.evaluate(() => ({
    dialogGone: !document.querySelector('.boss-popup__content'),
    toast: [...document.querySelectorAll('[class*="toast"], [class*="tip"]')].map(e => (e.innerText || '').trim()).filter(t => t && t.length < 60).slice(0, 4)
  }));
  console.log('AFTER', JSON.stringify(after));
  await page.screenshot({ path: 'runtime/tmp/invite-sent.png' });
  await browser.disconnect();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
