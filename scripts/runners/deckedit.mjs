// Convert slide images to .pptx with DeckEdit (https://deckedit.com), one image per conversion.
//
// DeckEdit runs OCR in the browser and needs WebGPU (no WASM fallback: without an adapter it stops with
// "Chrome did not give DeckEdit access to your graphics chip"). Headless Chromium only exposes WebGPU with
// --enable-unsafe-webgpu; on a machine without a GPU that is SwiftShader (software), which is slow
// (~7 min per page here). The engine DeckEdit reports is logged per page.
//
// Default settings of the site: ".pptx Conversion" mode (preselected), upload -> "Convert to PPTX" ->
// "Download PPTX". Pages run one at a time with a pause in between. Stops on any CAPTCHA / limit notice.
//
// usage: node scripts/runners/deckedit.mjs <image-dir> [outdir=outputs/deckedit] [--only id,id] [--jobs 1|2] [--headed]
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright'); // npm i playwright, or point PLAYWRIGHT_MODULE at an install
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const URL = 'https://deckedit.com/';
const PAUSE_MS = 5000;
const PAGE_TIMEOUT_MS = +(process.env.DECKEDIT_TIMEOUT_MIN || 45) * 60 * 1000; // SwiftShader WebGPU: 8-20+ min per page
const PROFILE = '/tmp/deckedit-profile'; // keeps DeckEdit's cached models between pages and runs

const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); if (i < 0) return null; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const only = flag('--only')?.split(',');
const jobs = Math.min(2, Math.max(1, +(flag('--jobs') || 1)));
const headed = argv.includes('--headed'); if (headed) argv.splice(argv.indexOf('--headed'), 1);
const [inDir, outArg] = argv;
if (!inDir) { console.error('usage: node deckedit.mjs <image-dir> [outdir] [--only id,id]'); process.exit(2); }
const outDir = path.resolve(outArg || path.join(ROOT, 'outputs/deckedit'));
fs.mkdirSync(outDir, { recursive: true });
const logPath = path.join(outDir, 'run-log.json');
const log = fs.existsSync(logPath) ? JSON.parse(fs.readFileSync(logPath, 'utf8')) : {};
const saveLog = () => fs.writeFileSync(logPath, JSON.stringify(log, null, 2) + '\n');

const images = fs.readdirSync(inDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort()
  .filter((f) => !only || only.includes(path.parse(f).name));

class Blocked extends Error {}
class CrashError extends Error {}
const BLOCK_RE = /captcha|are you human|verify you are|too many requests|rate limit|daily limit|limit reached|quota|upgrade to|sign in to continue|log in to continue/i;

async function checkBlocked(page) {
  const frames = page.frames().map((f) => f.url()).filter((u) => /recaptcha|hcaptcha|turnstile|challenges\.cloudflare/i.test(u));
  if (frames.length) throw new Blocked(`challenge frame: ${frames[0]}`);
  // only look at the converter area + any dialogs, not the FAQ copy below (it mentions limits)
  const txt = await page.evaluate(() => [...document.querySelectorAll('[role=dialog], [role=alert], [class*=modal], [class*=toast]')]
    .map((e) => e.innerText).join('\n')).catch(() => '');
  const m = txt.match(BLOCK_RE);
  if (m) throw new Blocked(`limit/challenge text: "${txt.slice(Math.max(0, m.index - 80), m.index + 120).replace(/\s+/g, ' ')}"`);
}

async function convert(ctx, file, outPath, rec) {
  const stage = () => {};
  const page = await ctx.newPage();
  const consoleLines = [];
  page.on('console', (m) => { const t = m.text(); if (/RapidOCR\]|ComputeCapability|PipelineError/.test(t)) consoleLines.push(t.slice(0, 300)); });
  // a crashed tab (e.g. renderer OOM-killed) makes later Playwright calls hang, so fail fast on 'crash'
  const crashed = new Promise((_, rej) => page.on('crash', () => rej(new CrashError('tab crashed (renderer killed, e.g. out of memory)'))));
  crashed.catch(() => {});
  try {
    await Promise.race([crashed, (async () => {
    stage('load');
    await page.goto(URL, { waitUntil: 'networkidle', timeout: 120000 });
    rec.deckedit_version = await page.locator('meta[name="deckedit-version"]').getAttribute('content').catch(() => null);
    await checkBlocked(page);
    // default mode must be ".pptx Conversion"; click it only if the site ever changes the default
    stage('upload');
    await page.setInputFiles('input[type=file]', file);
    const convertBtn = page.locator('button:visible', { hasText: 'Convert to PPTX' }).first();
    await convertBtn.waitFor({ state: 'visible', timeout: 60000 });
    const t0 = Date.now();
    await convertBtn.click();
    stage('converting');
    // the site renders some buttons twice (one hidden); always pick the visible one
    const dlBtn = page.locator('button:visible', { hasText: 'Download PPTX' }).first();
    const retryBtn = page.locator('button:visible', { hasText: /^\s*Retry\s*$/ }).first();
    let lastShot = 0;
    while (true) {
      if (await dlBtn.isVisible().catch(() => false)) break;
      if (await retryBtn.isVisible().catch(() => false)) {
        const err = consoleLines.filter((l) => /PipelineError|failed/i.test(l)).slice(-1)[0] || 'DeckEdit showed an error (Retry button)';
        throw new Error(err);
      }
      await checkBlocked(page);
      if (Date.now() - t0 > PAGE_TIMEOUT_MS) throw new Error(`timeout after ${PAGE_TIMEOUT_MS / 1000}s`);
      if (Date.now() - lastShot > 60000) { lastShot = Date.now(); await page.screenshot({ path: '/tmp/deckedit-dev/runner-progress.png' }).catch(() => {}); }
      await page.waitForTimeout(3000);
    }
    stage('download');
    rec.convert_seconds = +((Date.now() - t0) / 1000).toFixed(1);
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), dlBtn.click()]);
    const tmp = outPath + '.part';
    await dl.saveAs(tmp);
    fs.renameSync(tmp, outPath);
    rec.download_name = dl.suggestedFilename();
    const done = consoleLines.filter((l) => /Recognition completed|Sessions created|Provider decision|ComputeCapability/.test(l));
    rec.engine = done.find((l) => /Recognition completed/.test(l))?.match(/ms \((.+)\) - /)?.[1] || null;
    rec.engine_notes = done.slice(-4);
    })()]);
  } finally {
    await page.close().catch(() => {});
  }
}

// One fresh browser per page (a long run otherwise dies with the browser); each worker has its own profile
// so DeckEdit's cached models survive between pages. --jobs N (max 2) runs N pages at once; conversion runs
// in our browser, so the site only serves the page and (first time per profile) the models.
async function runOne(worker, f) {
  const id = path.parse(f).name;
  const outPath = path.join(outDir, `${id}.pptx`);
  const rec = { ok: false, seconds: null, error: null, deckedit_version: null, timestamp: new Date().toISOString() };
  const t0 = Date.now();
  const say = (m) => console.log(`[w${worker}] ${id}: ${m}`);
  say('start');
  try {
    for (let attempt = 1; ; attempt++) {
      let ctx = null, timer;
      // hard watchdog: Playwright calls can hang if the tab's main thread is stuck, so race the whole page
      const watchdog = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`watchdog: no result after ${PAGE_TIMEOUT_MS / 1000}s`)), PAGE_TIMEOUT_MS + 180000); });
      try {
        ctx = await chromium.launchPersistentContext(`${PROFILE}-w${worker}`, {
          executablePath: '/usr/bin/chromium', headless: !headed, acceptDownloads: true,
          viewport: { width: 1400, height: 1000 }, args: ['--enable-unsafe-webgpu'],
        });
        const closed = new Promise((_, rej) => ctx.on('close', () => rej(new CrashError('browser closed/crashed'))));
        closed.catch(() => {});
        await Promise.race([convert(ctx, path.resolve(inDir, f), outPath, rec), watchdog, closed]);
        break;
      } catch (e) {
        const crash = e instanceof CrashError || /has been closed|crashed|Target closed/i.test(String(e.message));
        if (!crash || attempt >= 2) throw e;
        rec.retries = attempt; say(`crashed (${e.message}), retrying`);
      } finally {
        clearTimeout(timer);
        if (ctx) await ctx.close().catch(() => {});
      }
      await new Promise((r) => setTimeout(r, PAUSE_MS));
    }
    rec.ok = true;
  } catch (e) {
    rec.error = String(e.message || e).split('\n')[0].slice(0, 500);
    if (e instanceof Blocked) stopped = rec.error;
  }
  rec.seconds = +((Date.now() - t0) / 1000).toFixed(1);
  log[id] = rec; saveLog();
  say(rec.ok ? `ok ${rec.seconds}s (${rec.engine})` : `FAILED ${rec.seconds}s: ${rec.error}`);
}

let stopped = null;
const queue = images.filter((f) => {
  const done = fs.existsSync(path.join(outDir, `${path.parse(f).name}.pptx`));
  if (done) console.log(`skip ${path.parse(f).name} (exists)`);
  return !done;
});
async function worker(n) {
  let first = true;
  while (queue.length && !stopped) {
    const f = queue.shift();
    if (!first) await new Promise((r) => setTimeout(r, PAUSE_MS));
    first = false;
    await runOne(n, f);
  }
}
if (jobs > 1) console.log(`${queue.length} pages, ${jobs} workers`);
await Promise.all(Array.from({ length: jobs }, (_, n) => worker(n + 1)));
if (stopped) console.error(`STOPPED: ${stopped}`);
process.exit(stopped ? 3 : 0);
