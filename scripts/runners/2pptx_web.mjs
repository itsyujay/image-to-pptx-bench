// Convert slide images to .pptx with the 2pptx.com web app (signed-in free account), one image per conversion.
//
// Mode: the site preselects "Full-element" ($0.40/page; a new account gets 2 free trial pages, then it is paid).
// The free mode is "Standard" ("Free forever", "does not spend your premium clean or full-element balance"),
// so this runner selects Standard and leaves "More options" at their defaults (font Microsoft YaHei,
// remove NotebookLM watermark on, paragraph merging off, original-quality background off).
// Flow: open https://2pptx.com/ -> click Standard -> set file -> "Start conversion" -> poll the task -> download.
// Stops on: logged-out session, a non-zero price for the conversion, CAPTCHA/limit notices.
// Free Standard allowance seen 2026-12-21: 20 files per day ("Not enough free files today ... resets at midnight
// Beijing time (UTC+8)"), shown as a dialog after "Start conversion".
//
// usage: node scripts/runners/2pptx_web.mjs <page-dir> <out-dir> <id> [id ...]
//   env STATE=path to Playwright storageState (default ~/.secrets/layerundo-bench-2pptx.state.json)
//   env SHOTS=dir for screenshots (default /tmp/web-runs/2pptx)
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'); // npm i playwright, or point PLAYWRIGHT_MODULE at an install
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const BASE = 'https://2pptx.com/';
const PAUSE_MS = 5000;
const TASK_TIMEOUT_MS = 10 * 60 * 1000;
const STATE = process.env.STATE || path.join(os.homedir(), '.secrets/layerundo-bench-2pptx.state.json');
const SHOTS = process.env.SHOTS || '/tmp/web-runs/2pptx';

const [inDir, outArg, ...ids] = process.argv.slice(2);
if (!inDir || !outArg || !ids.length) { console.error('usage: node 2pptx_web.mjs <page-dir> <out-dir> <id> [id ...]'); process.exit(2); }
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
  const slides = (list.match(/ppt\/slides\/slide\d+\.xml/g) || []).length;
  if (!list.includes('ppt/slides/slide1.xml')) throw new Error('downloaded file has no ppt/slides/slide1.xml');
  return slides;
}

async function readAllowance(page) {
  const t = await page.evaluate(() => document.body.innerText);
  const bits = [];
  const free = t.match(/(\d+) free [\w-]+ pages? available/i); if (free) bits.push(free[0]);
  const bal = t.match(/([\w -]+) available balance: \$[\d.]+/i); if (bal) bits.push(bal[0].trim());
  return bits.join('; ') || null;
}

async function checkBlocked(page) {
  if (page.frames().some((f) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(f.url()))) throw new Stop('CAPTCHA/challenge frame shown');
  const txt = await page.evaluate(() => [...document.querySelectorAll('dialog,[role=dialog],[role=alertdialog],[role=alert],[class*=modal],[class*=dialog],[class*=toast]')]
    .filter((e) => e.offsetParent).map((e) => e.innerText).join('\n')).catch(() => '');
  const m = txt.match(/captcha|verify you are|too many requests|rate limit|daily limit|limit reached|free files|insufficient|not enough|top up|sign in|log in/i);
  if (m) throw new Stop(`notice: "${txt.slice(Math.max(0, m.index - 80), m.index + 120).replace(/\s+/g, ' ')}"`);
}

async function convert(ctx, id, file, rec, version) {
  const page = await ctx.newPage();
  let queryCode = null;
  page.on('response', async (r) => {
    if (r.request().method() === 'POST' && /\/api\/tasks$/.test(r.url())) {
      try { queryCode = (await r.json()).query_code; } catch {}
    }
  });
  try {
    await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(3000);
    const sess = await (await page.request.get(new URL('/api/account/session', BASE).href)).json().catch(() => ({}));
    if (!sess?.user?.email) throw new Stop('session logged out (no user in /api/account/session)');
    if (!version.v) version.v = await page.evaluate(() => [...document.scripts].map((s) => s.src).find((s) => /app\.mjs\?v=/.test(s))?.split('v=')[1] || null);
    rec.credits_before = await readAllowance(page);
    await page.getByRole('button', { name: 'Keep off' }).click({ timeout: 2000 }).catch(() => {});
    await page.locator('button').filter({ hasText: /^\s*Standard/ }).first().click();
    await page.waitForTimeout(800);
    await page.locator('input[type=file]').first().setInputFiles(file);
    const start = page.locator('button').filter({ hasText: /^\s*Start conversion/ }).first();
    await start.waitFor({ timeout: 30000 });
    const main = await page.evaluate(() => document.body.innerText);
    const total = main.match(/Standard\s*·\s*Total\s*\$([\d.]+)/);
    if (!total || +total[1] !== 0 || !/Standard conversion is free/.test(main)) throw new Stop(`Standard conversion not shown as free (total: ${total?.[1] ?? '?'})`);
    await page.screenshot({ path: path.join(SHOTS, `${id}-1-ready.png`) });
    await checkBlocked(page);
    const t0 = Date.now();
    await start.click();
    let task = null;
    while (Date.now() - t0 < TASK_TIMEOUT_MS) {
      await sleep(3000);
      await checkBlocked(page);
      if (!queryCode) continue;
      task = await (await page.request.get(new URL(`/api/tasks/${queryCode}`, BASE).href)).json().catch(() => null);
      if (task && ['completed', 'failed', 'error', 'expired', 'cancelled'].includes(task.status)) break;
    }
    rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
    rec.task = queryCode;
    if (!task) throw new Error('no task status (timeout)');
    rec.server_processing_seconds = task.processing_time != null ? +(+task.processing_time).toFixed(2) : null;
    if (task.status !== 'completed') throw new Error(`task ${task.status}: ${task.error_message || task.progress || ''}`);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(SHOTS, `${id}-2-done.png`) });
    const outPath = path.join(outDir, `${id}.pptx`);
    // download through the result page's "Download PPTX" button, else the task's signed download URL (same file)
    await page.goto(new URL(`/result/${queryCode}`, BASE).href, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await page.waitForTimeout(4000);
    const btn = page.locator('a,button').filter({ hasText: /^\s*Download PPTX/ }).first();
    let saved = false;
    if (await btn.count()) {
      try {
        const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), btn.click()]);
        await dl.saveAs(outPath); saved = true; rec.download = 'button';
      } catch {}
    }
    if (!saved) {
      const r = await page.request.get(task.download_url, { timeout: 120000 });
      if (!r.ok()) throw new Error(`download HTTP ${r.status()}`);
      fs.writeFileSync(outPath, await r.body()); rec.download = 'task download_url';
    }
    rec.slides = checkPptx(outPath);
    rec.bytes = fs.statSync(outPath).size;
    rec.download_name = task.download_name;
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
const version = {};
let prev = null;
try {
  for (const [i, id] of ids.entries()) {
    const file = findImage(id);
    const rec = { ok: false, seconds: null, error: null, mode: 'Standard (free; site default is Full-element, paid after 2 trial pages)', timestamp: new Date().toISOString() };
    if (!file) { rec.error = 'input image not found'; log[id] = rec; saveLog(); continue; }
    if (i) await sleep(PAUSE_MS);
    let stop = null;
    try { await convert(ctx, id, file, rec, version); }
    catch (e) { rec.error = String(e.message || e).slice(0, 400); if (e instanceof Stop) stop = e; }
    rec.tool_version = version.v ? `2pptx.com frontend v=${version.v}` : null;
    if (prev) prev.credits_after = rec.credits_before;
    log[id] = rec; saveLog(); prev = rec;
    console.log(`${id}: ${rec.ok ? 'ok' : 'FAIL'} ${rec.seconds ?? '-'}s ${rec.ok ? `slides=${rec.slides}` : rec.error}`);
    await ctx.storageState({ path: STATE });
    if (stop) { console.log('stopping: ' + stop.message); break; }
  }
  if (prev && prev.credits_after === undefined) {
    const p = await ctx.newPage();
    await p.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
    await p.waitForTimeout(3000);
    prev.credits_after = await readAllowance(p).catch(() => null);
    saveLog();
  }
} finally {
  await ctx.storageState({ path: STATE }).catch(() => {});
  await browser.close();
}
