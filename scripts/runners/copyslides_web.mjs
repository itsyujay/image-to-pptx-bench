// Convert slide images to .pptx with the CopySlides web app (https://copyslides.com, signed-in free account),
// one image per conversion.
//
// Mode: the image workspace preselects "Pro" (2 credits per slide: editable text + split images/icons);
// "Basic" costs 1 credit per slide (editable text + one flat background). There is no credit-free mode:
// a free account gets a few signup credits (3 seen on 2026-12-21). This runner keeps the default (Pro)
// and stops when the credits left are fewer than the cost of a slide.
// Flow: /en/workspace?mode=image -> set file -> "Convert" -> wait for result -> download .pptx.
// Stops on: logged-out session, too few credits, CAPTCHA/limit/payment notices.
//
// usage: node scripts/runners/copyslides_web.mjs <page-dir> <out-dir> <id> [id ...]
//   env STATE=path to Playwright storageState (default ~/.secrets/layerundo-bench-copyslides.state.json)
//   env SHOTS=dir for screenshots (default /tmp/web-runs/copyslides)
//   env MODE=Pro|Basic (default: leave the site's default, which is Pro)
//   env FROM_HISTORY=1: convert nothing, download each id's earlier result from My History
//   env DRY=1: stop right before clicking Convert
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'); // npm i playwright, or point PLAYWRIGHT_MODULE at an install
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const BASE = 'https://copyslides.com';
const WS = `${BASE}/en/workspace?mode=image`;
const PAUSE_MS = 5000;
const TASK_TIMEOUT_MS = 15 * 60 * 1000;
const COST = { Pro: 2, Basic: 1 };
const STATE = process.env.STATE || path.join(os.homedir(), '.secrets/layerundo-bench-copyslides.state.json');
const SHOTS = process.env.SHOTS || '/tmp/web-runs/copyslides';
const FORCE_MODE = process.env.MODE || null;

const [inDir, outArg, ...ids] = process.argv.slice(2);
if (!inDir || !outArg || !ids.length) { console.error('usage: node copyslides_web.mjs <page-dir> <out-dir> <id> [id ...]'); process.exit(2); }
const outDir = path.resolve(outArg);
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const logPath = path.join(outDir, 'run-log.json');
const log = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : {};
const saveLog = () => fs.writeFileSync(logPath, JSON.stringify(log, null, 2) + '\n');
const apiLog = fs.createWriteStream(path.join(SHOTS, 'api.log'), { flags: 'a' }); // URLs + status only

class Stop extends Error {}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const findImage = (id) => ['.png', '.jpg', '.jpeg', '.webp'].map((e) => path.join(inDir, id + e)).find((f) => fs.existsSync(f));

function checkPptx(file) {
  const list = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
  if (!list.includes('ppt/slides/slide1.xml')) throw new Error('downloaded file has no ppt/slides/slide1.xml');
  return (list.match(/ppt\/slides\/slide\d+\.xml/g) || []).length;
}

async function credits(page) {
  const r = await page.request.get(`${BASE}/api/credits/check`).catch(() => null);
  const j = r && r.ok() ? await r.json().catch(() => null) : null;
  return j?.data ? { left: j.data.leftCredits, freeUsesLeft: j.data.freeUsesLeft, plan: j.data.currentPlan } : null;
}

async function checkBlocked(page) {
  if (page.frames().some((f) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(f.url()))) throw new Stop('CAPTCHA/challenge frame shown');
  const txt = await page.evaluate(() => [...document.querySelectorAll('dialog,[role=dialog],[role=alertdialog],[role=alert],[class*=modal],[class*=toast],[data-sonner-toast]')]
    .filter((e) => e.offsetParent || e.getClientRects().length).map((e) => e.innerText).join('\n')).catch(() => '');
  const m = txt.match(/captcha|verify you are|too many requests|rate limit|limit reached|insufficient|not enough|out of credits|no credits|buy credits|purchase|subscribe|checkout|sign in|log in/i);
  if (m) throw new Stop(`notice: "${txt.slice(Math.max(0, m.index - 100), m.index + 140).replace(/\s+/g, ' ')}"`);
}

const visibleButtons = (page) => page.evaluate(() => [...document.querySelectorAll('button,a')]
  .filter((e) => e.offsetParent).map((e) => (e.innerText || e.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)).filter(Boolean));

// The finished .pptx is also listed under My History (/en/my-history, "<id>.pptx", Download link).
async function fromHistory(ctx, id, outPath, rec) {
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/en/my-history`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(5000);
    const row = page.locator('tr').filter({ hasText: `${id}.pptx` }).first();
    if (!(await row.count())) throw new Error(`no "${id}.pptx" row in My History`);
    rec.history_row = (await row.innerText()).replace(/\s+/g, ' ').trim();
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), row.locator('a,button').filter({ hasText: /^\s*Download\s*$/ }).first().click()]);
    await dl.saveAs(outPath);
    rec.download_name = dl.suggestedFilename();
    rec.download = 'My History';
  } finally { await page.close().catch(() => {}); }
}

async function convert(ctx, id, file, rec) {
  const page = await ctx.newPage();
  page.on('response', (r) => { if (/\/api\//.test(r.url())) apiLog.write(`${new Date().toISOString()} ${id} ${r.request().method()} ${r.status()} ${r.url().split('?')[0]}\n`); });
  let shot = 0;
  const snap = (tag) => page.screenshot({ path: path.join(SHOTS, `${id}-${String(++shot).padStart(2, '0')}-${tag}.png`) }).catch(() => {});
  try {
    await page.goto(WS, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
    const sess = await (await page.request.get(`${BASE}/api/auth/session`)).json().catch(() => null);
    if (!sess?.user?.email) throw new Stop('session logged out (no user in /api/auth/session)');
    const before = await credits(page);
    rec.credits_before = before ? before.left : null;
    await page.locator('input[type=file]').first().setInputFiles(file);
    const convertBtn = page.getByRole('button', { name: 'Convert', exact: true });
    await convertBtn.waitFor({ timeout: 60000 });
    await page.waitForTimeout(2000);
    if (FORCE_MODE) { await page.getByRole('button', { name: FORCE_MODE, exact: true }).click(); await page.waitForTimeout(1000); }
    // which mode pill is active: the selected one has a white background in the toggle
    const mode = await page.evaluate(() => {
      const bs = [...document.querySelectorAll('button')].filter((b) => /^(Basic|Pro)$/.test(b.innerText.trim()));
      const sel = bs.find((b) => b.getAttribute('aria-pressed') === 'true' || b.getAttribute('data-state') === 'on' || b.getAttribute('aria-selected') === 'true')
        || bs.find((b) => { const c = getComputedStyle(b).backgroundColor; return c === 'rgb(255, 255, 255)'; });
      return sel ? sel.innerText.trim() : null;
    });
    rec.mode = `${mode || '?'}${FORCE_MODE ? ' (forced)' : ' (site default)'}; ${mode ? COST[mode] : '?'} credit(s)/slide`;
    await snap('ready');
    if (process.env.DRY) throw new Stop('dry run (DRY=1), nothing converted');
    if (before && mode && before.left < COST[mode]) throw new Stop(`not enough credits: ${before.left} left, ${mode} needs ${COST[mode]}`);
    await checkBlocked(page);
    const t0 = Date.now();
    await convertBtn.click();
    let dl = null;
    const outPath = path.join(outDir, `${id}.pptx`);
    let lastShot = 0;
    while (Date.now() - t0 < TASK_TIMEOUT_MS) {
      await sleep(3000);
      await checkBlocked(page);
      if (Date.now() - lastShot > 20000) { lastShot = Date.now(); await snap('wait'); }
      // a download control for the result (exact wording unknown before the first run)
      const btn = page.locator('button,a').filter({ hasText: /^\s*(Download( all| PPTX| PowerPoint| \.pptx)?|Export( PPTX)?)\s*$/i }).first();
      if (await btn.count() && await btn.isVisible() && await btn.isEnabled()) {
        rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
        await snap('done');
        try {
          [dl] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), btn.click()]);
          rec.download = 'workspace button';
        } catch {
          await snap('no-download');
          dl = 'history';
        }
        break;
      }
    }
    if (!dl) { rec.seconds = +((Date.now() - t0) / 1000).toFixed(1); rec.buttons_seen = (await visibleButtons(page)).slice(0, 40); throw new Error('no download control appeared (timeout)'); }
    if (dl === 'history') await fromHistory(ctx, id, outPath, rec);
    else { await dl.saveAs(outPath); rec.download_name = dl.suggestedFilename(); }
    rec.slides = checkPptx(outPath);
    rec.bytes = fs.statSync(outPath).size;
    const after = await credits(page);
    rec.credits_after = after ? after.left : null;
    rec.ok = true;
  } catch (e) {
    await snap('error');
    if (rec.credits_after === undefined) { const a = await credits(page).catch(() => null); rec.credits_after = a ? a.left : null; }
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
    const rec = { ok: false, seconds: null, error: null, mode: null, timestamp: new Date().toISOString() };
    if (!file) { rec.error = 'input image not found'; log[id] = rec; saveLog(); continue; }
    if (i) await sleep(PAUSE_MS);
    let stop = null;
    try {
      if (process.env.FROM_HISTORY) { // no new conversion: fetch an earlier result of this id from My History
        Object.assign(rec, log[id] || {}, { ok: false, error: null });
        const outPath = path.join(outDir, `${id}.pptx`);
        await fromHistory(ctx, id, outPath, rec);
        rec.slides = checkPptx(outPath); rec.bytes = fs.statSync(outPath).size; rec.ok = true;
      } else await convert(ctx, id, file, rec);
    }
    catch (e) { rec.error = String(e.message || e).slice(0, 400); if (e instanceof Stop) stop = e; }
    log[id] = rec; saveLog();
    console.log(`${id}: ${rec.ok ? 'ok' : 'FAIL'} ${rec.seconds ?? '-'}s ${rec.ok ? `slides=${rec.slides}` : rec.error} credits ${rec.credits_before}->${rec.credits_after}`);
    await ctx.storageState({ path: STATE });
    if (stop) { console.log('stopping: ' + stop.message); break; }
  }
} finally {
  await ctx.storageState({ path: STATE }).catch(() => {});
  await browser.close();
  apiLog.end();
}
