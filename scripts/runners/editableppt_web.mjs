// Convert slide images to .pptx with the EditablePPT web app (https://editableppt.com), signed-in free account,
// one image per conversion, through the normal UI.
//
// Mode: the site preselects "Advanced" (80 credits/image). A new account gets 100 credits, so this runner picks
// "Standard" (40 credits/image, "Separate text and images") to fit the most pages (2). "Enhance source" is not used.
// Flow: open / -> set file -> check Standard radio -> "Convert to editable layers" -> poll the conversion
// (GET /api/image-conversions?id=...) -> /conversions?task=<id> -> "Download PPTX".
// Stops on: logged-out session, balance below the Standard price, CAPTCHA/challenge frame, limit/payment notices.
//
// usage: node scripts/runners/editableppt_web.mjs <page-dir> <out-dir> <id> [id ...]
//   env STATE=path to Playwright storageState (default ~/.secrets/layerundo-bench-editableppt.state.json)
//   env SHOTS=dir for screenshots (default /tmp/web-runs2/editableppt)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'); // npm i playwright, or point PLAYWRIGHT_MODULE at an install
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const BASE = 'https://editableppt.com/';
const PRICE = 40;
const MODE = 'Standard (40 credits/image; site default is Advanced at 80, free 100 credits fit only 1 Advanced vs 2 Standard)';
const PAUSE_MS = 20000;
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
const STATE = process.env.STATE || path.join(os.homedir(), '.secrets/layerundo-bench-editableppt.state.json');
const SHOTS = process.env.SHOTS || '/tmp/web-runs2/editableppt';

const [inDir, outArg, ...ids] = process.argv.slice(2);
if (!inDir || !outArg || !ids.length) { console.error('usage: node editableppt_web.mjs <page-dir> <out-dir> <id> [id ...]'); process.exit(2); }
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
const api = async (page, p) => (await page.request.get(new URL(p, BASE).href)).json().catch(() => null);
const balance = async (page) => (await api(page, '/api/credits'))?.data?.balance ?? null;

async function checkBlocked(page) {
  if (page.frames().some((f) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(f.url()))) throw new Stop('CAPTCHA/challenge frame shown');
  const txt = await page.evaluate(() => [...document.querySelectorAll('[role=dialog],[role=alert],[class*=modal],[class*=toast]')]
    .filter((e) => e.offsetParent).map((e) => e.innerText).join('\n')).catch(() => '');
  const m = txt.match(/captcha|verify you are|too many requests|rate limit|daily limit|limit reached|insufficient|not enough credits|top up|upgrade|sign in|log in/i);
  if (m) throw new Stop(`notice: "${txt.slice(Math.max(0, m.index - 80), m.index + 120).replace(/\s+/g, ' ')}"`);
}

async function convert(ctx, id, file, rec) {
  const page = await ctx.newPage();
  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(4000);
    const sess = await api(page, '/api/auth/get-session');
    if (!sess?.user?.email) throw new Stop('session logged out (no user in /api/auth/get-session)');
    rec.credits_before = await balance(page);
    if (rec.credits_before == null || rec.credits_before < PRICE) throw new Stop(`free credits used up (balance ${rec.credits_before}, Standard costs ${PRICE})`);
    await page.locator('input[type=file]').first().setInputFiles(file);
    await page.waitForTimeout(2500);
    const std = page.locator('input[type=radio][value=standard]');
    await std.check({ force: true });
    await page.waitForTimeout(800);
    if (!(await std.isChecked())) throw new Stop('could not select Standard mode');
    const txt = await page.evaluate(() => document.body.innerText);
    if (!/Standard\s*40 credits \/ image/.test(txt)) throw new Stop('Standard price is no longer shown as 40 credits/image');
    await page.screenshot({ path: path.join(SHOTS, `${id}-1-ready.png`) });
    await checkBlocked(page);
    const created = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/image-conversions\?/.test(r.url()), { timeout: 120000 });
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Convert to editable layers' }).click();
    const cr = await created;
    let taskId = null;
    try { const j = await cr.json(); taskId = j?.data?.id || j?.id || null; } catch {}
    let task = null;
    while (Date.now() - t0 < TASK_TIMEOUT_MS) {
      await sleep(4000);
      await checkBlocked(page);
      if (!taskId) { const m = page.url().match(/task=([\w-]+)/); if (m) taskId = m[1]; else continue; }
      task = (await api(page, `/api/image-conversions?id=${taskId}`))?.data;
      if (task && !['processing', 'pending', 'queued'].includes(task.status)) break;
    }
    rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
    rec.task = taskId;
    if (!task) throw new Error('no task status (timeout)');
    if (task.status !== 'success') throw new Error(`task ${task.status}: ${task.stage || ''} ${task.error || task.message || ''}`);
    rec.charged_credits = task.chargedCredits ?? null;
    rec.mode_server = task.mode;
    await page.goto(new URL(`/conversions?task=${taskId}`, BASE).href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(8000);
    await page.screenshot({ path: path.join(SHOTS, `${id}-2-done.png`) });
    const layers = (await page.evaluate(() => document.body.innerText)).match(/Completed · (\d+) editable layers/);
    rec.layers = layers ? +layers[1] : null;
    const outPath = path.join(outDir, `${id}.pptx`);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 180000 }), page.getByRole('button', { name: 'Download PPTX' }).first().click()]);
    await dl.saveAs(outPath);
    rec.download_name = dl.suggestedFilename();
    rec.slides = checkPptx(outPath);
    rec.bytes = fs.statSync(outPath).size;
    rec.ok = true;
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
    if (!stop || rec.credits_before != null) {
      const p = await ctx.newPage();
      await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
      rec.credits_after = await balance(p).catch(() => null);
      await p.close();
    }
    if (stop && !rec.task) { console.log(`${id}: not run — ${stop.message}`); await ctx.storageState({ path: STATE }); break; }
    log[id] = rec; saveLog();
    console.log(`${id}: ${rec.ok ? 'ok' : 'FAIL'} ${rec.seconds ?? '-'}s ${rec.ok ? `slides=${rec.slides} credits ${rec.credits_before}->${rec.credits_after}` : rec.error}`);
    await ctx.storageState({ path: STATE });
    if (stop) { console.log('stopping: ' + stop.message); break; }
  }
} finally {
  await ctx.storageState({ path: STATE }).catch(() => {});
  await browser.close();
}
