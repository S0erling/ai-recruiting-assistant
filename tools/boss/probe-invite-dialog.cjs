const { connectBoss } = require('./_puppeteer.cjs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const { browser, page } = await connectBoss();
  await page.bringToFront();
  await page.keyboard.press('Escape');
  await sleep(800);
  const who = await page.evaluate(() => (document.querySelector('.name-contet')?.innerText || '').trim());
  console.log('当前会话:', who);
  const opened = await page.evaluate(() => {
    const tip = [...document.querySelectorAll('.chat-tooltip-custom')].find(e => (e.textContent || '').trim() === '约面试');
    if (!tip) return 'NO_TIP';
    let btn = tip.parentElement;
    while (btn && !btn.classList.contains('operate-btn')) btn = btn.parentElement;
    if (!btn) return 'NO_BTN';
    btn.classList.remove('mini-hide');
    const r = btn.getBoundingClientRect();
    window.__y = { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
    return 'READY';
  });
  console.log('OPEN:', opened);
  if (opened === 'READY') {
    const p = await page.evaluate(() => window.__y);
    await page.mouse.click(p.x, p.y);
    await sleep(2500);
  }
  const dlg = await page.evaluate(() => {
    const box = document.querySelector('.boss-popup__content');
    if (!box) return { err: 'no dialog' };
    const inputs = [...box.querySelectorAll('input,textarea')].map(i => ({ ph: i.placeholder, val: i.value, type: i.type, cls: (i.className||'').slice(0,40) }));
    const buttons = [...box.querySelectorAll('button, .btn, [class*="btn"]')].map(b => ({ t: (b.innerText||'').trim().slice(0,20), cls: (b.className||'').toString().slice(0,50) })).filter(b => b.t);
    return { text: (box.innerText||'').replace(/\n{2,}/g,'\n').slice(0, 700), inputs, buttons };
  });
  console.log(JSON.stringify(dlg, null, 1));
  await page.screenshot({ path: 'runtime/tmp/invite-dialog.png' });
  await browser.disconnect();
})().catch(e => { console.log('ERR', e.message); process.exit(1); });
