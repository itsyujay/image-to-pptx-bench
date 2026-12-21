// Convert slide images to .pptx with "Edit in PPT" by GPTSci (https://ppt.gptsci.com -> Streamlit app
// https://pptgpt.streamlit.app), signed-in free account (5 monthly credits), one image per conversion, normal UI.
//
// Mode: site defaults are kept: "Image to PPT" tab, AI model "Standard" (1 credit/slide; Pro 3, Max 5),
// "Auto-crop photos" on, template "WideScreen". Standard is also the mode that fits the most free pages (5).
// Flow: open app -> set file on the image uploader -> "Create PowerPoint Slide (1 Credit)" -> wait for the
// download button -> download. The app runs inside the Streamlit Cloud iframe (/~/+/).
// Stops on: logged-out session, monthly credits at 0, a button price other than 1 credit, CAPTCHA, limit notices.
//
// usage: node scripts/runners/gptsci_web.mjs <page-dir> <out-dir> <id> [id ...]
//   env STATE=path to Playwright storageState (default ~/.secrets/layerundo-bench-gptsci.state.json)
//   env SHOTS=dir for screenshots (default /tmp/web-runs2/gptsci)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'); // npm i playwright, or point PLAYWRIGHT_MODULE at an install
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const APP = 'https://pptgpt.streamlit.app/';
const MODE = 'Standard AI model (site default; 1 credit/slide), Auto-crop photos on (default), WideScreen template (default)';
const PAUSE_MS = 20000;
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
const STATE = process.env.STATE || path.join(os.homedir(), '.secrets/layerundo-bench-gptsci.state.json');
const SHOTS = process.env.SHOTS || '/tmp/web-runs2/gptsci';

const [inDir, outArg, ...ids] = process.argv.slice(2);
if (!inDir || !outArg || !ids.length) { console.error('usage: node gptsci_web.mjs <page-dir> <out-dir> <id> [id ...]'); process.exit(2); }
const outDir = path.resolve(outArg);
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const logPath = path.join(outDir, 'run-log.json');
const log = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : {};
const saveLog = () => fs.writeFileSync(logPath, JSON.stringify(log, null, 2) + '\n');

class Stop extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const findImage = (id) => ['.png', '.jpg', '.jpeg', '.webp'].map((e) => path.join(inDir, id + e)).find((f) => fs.existsSync(f));

function checkPptx(file) {
  const list = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
  if (!list.includes('ppt/slides/slide1.xml')) throw new Error('downloaded file has no ppt/slides/slide1.xml');
  return (list.match(/ppt\/slides\/slide\d+\.xml/g) || []).length;
}

async function openApp(page) {
  await page.goto(APP, { waitUntil: 'domcontentloaded', timeout: 90000 });
  for (let i = 0; i < 45; i++) {
    await sleep(2000);
    if (page.frames().some((f) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(f.url()))) throw new Stop('CAPTCHA/challenge frame shown');
    // a sleeping Streamlit Cloud app shows a wake-up button on the outer page
    await page.getByRole('button', { name: /get this app back up|wake/i }).click({ timeout: 500 }).catch(() => {});
    const f = page.frames().find((x) => x.url().includes('/~/+/'));
    if (!f) continue;
    const t = await f.evaluate(() => document.body?.innerText || '').catch(() => '');
    if (/Monthly Credits/.test(t) && await f.locator('input[type=file]').count() >= 2) { await sleep(3000); return f; }
    if (i > 15 && /Sign In[\s\S]*Create Account/.test(t)) throw new Stop('session logged out (sign-in form shown)');
  }
  throw new Error('app did not load');
}
const credits = async (f) => {
  const t = await f.evaluate(() => document.body.innerText);
  const n = (re) => { const m = t.match(re); return m ? +m[1] : null; };
  return { monthly: n(/Monthly Credits\s*(\d+)/), permanent: n(/Permanent Credits\s*(\d+)/), created: n(/Created Slides\s*(\d+)/) };
};

async function checkBlocked(page, f) {
  if (page.frames().some((x) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(x.url()))) throw new Stop('CAPTCHA/challenge frame shown');
  const txt = await f.evaluate(() => [...document.querySelectorAll('[data-testid=stAlert],[data-testid=stException],[role=dialog],[data-testid=stToast]')]
    .filter((e) => e.offsetParent).map((e) => e.innerText).join('\n')).catch(() => '');
  const m = txt.match(/captcha|too many requests|rate limit|limit reached|insufficient|not enough|no (more )?credits|purchase|sign in|log ?in|error|failed/i);
  if (m) throw new Stop(`notice: "${txt.slice(Math.max(0, m.index - 100), m.index + 150).replace(/\s+/g, ' ')}"`);
}

async function convert(ctx, id, file, rec) {
  const page = await ctx.newPage();
  try {
    const f = await openApp(page);
    const c0 = await credits(f);
    rec.credits_before = c0;
    if (!(c0.monthly + (c0.permanent || 0) >= 1)) throw new Stop(`free credits used up (${JSON.stringify(c0)})`);
    if (c0.permanent) throw new Stop('account has permanent (paid) credits; refusing to run');
    const idx = await f.evaluate(() => [...document.querySelectorAll('input[type=file]')].findIndex((e) => /\.png/i.test(e.accept)));
    if (idx < 0) throw new Error('image uploader not found');
    await f.locator('input[type=file]').nth(idx).setInputFiles(file);
    const btn = f.getByRole('button', { name: /^Create PowerPoint Slide/ });
    await btn.waitFor({ timeout: 90000 });
    await sleep(3000);
    const label = (await btn.innerText()).trim();
    if (!/\(1 Credit\)/.test(label)) throw new Stop(`unexpected button price: "${label}"`);
    const model = await f.evaluate(() => [...document.querySelectorAll('input[type=radio]')].filter((e) => e.checked && e.offsetParent).map((e) => e.closest('label')?.innerText?.trim()).join(' | '));
    if (!/^Standard/.test(model)) throw new Stop(`default model is not Standard: "${model}"`);
    rec.model_checked = model || null;
    await btn.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(SHOTS, `${id}-1-ready.png`) });
    await checkBlocked(page, f);
    const t0 = Date.now();
    await btn.click();
    let dlBtn = null;
    while (Date.now() - t0 < TASK_TIMEOUT_MS) {
      await sleep(4000);
      await checkBlocked(page, f);
      // result shows "Please download the PPTX file to see the details." + a "Download PowerPoint Slide" button
      for (const fr of page.frames()) {
        const cand = fr.locator('button, a').filter({ hasText: /^\s*Download PowerPoint/i });
        if (await cand.count().catch(() => 0)) { dlBtn = cand.first(); break; }
      }
      if (dlBtn) break;
    }
    rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
    if (!dlBtn) throw new Error('no download button (timeout)');
    await sleep(2000);
    await dlBtn.scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(SHOTS, `${id}-2-done.png`) });
    const outPath = path.join(outDir, `${id}.pptx`);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), dlBtn.click()]);
    await dl.saveAs(outPath);
    rec.download_name = dl.suggestedFilename();
    rec.slides = checkPptx(outPath);
    rec.bytes = fs.statSync(outPath).size;
    rec.ok = true;
    await sleep(3000);
    // credits_after: read from a fresh app load (the sidebar counter here does not refresh)
  } catch (e) {
    await page.screenshot({ path: path.join(SHOTS, `${id}-9-error.png`) }).catch(() => {});
    throw e;
  } finally {
    await page.close().catch(() => {});
  }
}

const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', headless: true, args: ['--disable-dev-shm-usage'] });
const ctx = await browser.newContext({ storageState: STATE, viewport: { width: 1400, height: 1000 }, acceptDownloads: true, locale: 'en-US' });
try {
  for (const [i, id] of ids.entries()) {
    const file = findImage(id);
    const rec = { ok: false, seconds: null, error: null, mode: MODE, credits_before: null, credits_after: null, timestamp: new Date().toISOString() };
    if (!file) { rec.error = 'input image not found'; log[id] = rec; saveLog(); continue; }
    if (i) await sleep(PAUSE_MS);
    let stop = null;
    try { await convert(ctx, id, file, rec); }
    catch (e) { rec.error = String(e.message || e).slice(0, 400); if (e instanceof Stop) stop = e; }
    if (stop && rec.seconds == null) { console.log(`${id}: not run — ${stop.message}`); break; }
    if (!rec.credits_after) {
      const p = await ctx.newPage();
      try { rec.credits_after = await credits(await openApp(p)); } catch {}
      await p.close();
    }
    log[id] = rec; saveLog();
    console.log(`${id}: ${rec.ok ? 'ok' : 'FAIL'} ${rec.seconds ?? '-'}s ${rec.ok ? `slides=${rec.slides}` : rec.error} credits ${JSON.stringify(rec.credits_before)} -> ${JSON.stringify(rec.credits_after)}`);
    await ctx.storageState({ path: STATE });
    if (stop) { console.log('stopping: ' + stop.message); break; }
  }
} finally {
  await ctx.storageState({ path: STATE }).catch(() => {});
  await browser.close();
}
