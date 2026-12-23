// Runs BOTH the single-file build (dist/barcode-check.html via file://) AND the modular separate-imports dev source
// (src/index.html via local HTTP) in headless Chrome with made-up samples, mobile torch checks, and the SDK's fake UAT cards.
// Usage: node test-browser.js   (set CHROME to the browser path if not the default). Prints a JSON report.
const { spawn } = require("child_process");
const http = require("http");
const fs = require("fs"), path = require("path");

const P = __dirname.replace(/\\/g, "/");
const builtPage = [
  path.resolve(__dirname, "..", "dist", "barcode-check.html"),
  path.resolve(__dirname, "..", "public-prototype", "dist", "barcode-check.html")
].find(fs.existsSync);
if (!builtPage) throw new Error("Build the prototype before running browser tests.");
const builtPageUrl = builtPage.replace(/\\/g, "/");
const srcDir = path.resolve(__dirname, "src");
const V = require(P + "/test-fixtures/ca-uat-vectors.js");
const uatDid = fs.readFileSync(P + "/test-fixtures/did-uat.json", "utf8");
const prof = fs.mkdtempSync(path.join(require("os").tmpdir(), "bc-chrome-"));
const chrome = spawn(
  process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless=new", "--remote-debugging-port=9333", "--user-data-dir=" + prof, "--no-first-run", "--disable-extensions", "about:blank"],
  { stdio: "ignore" }
);
const sleep = ms => new Promise(r => setTimeout(r, ms));

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm"
};

function startDevServer() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const rel = (req.url || "/").split("?")[0].replace(/^\/+/, "") || "index.html";
      const target = path.resolve(srcDir, rel);
      if (!target.startsWith(srcDir) || !fs.existsSync(target) || fs.statSync(target).isDirectory()) {
        res.writeHead(404); res.end("not found"); return;
      }
      const ext = path.extname(target).toLowerCase();
      res.writeHead(200, { "content-type": MIME[ext] || "application/octet-stream" });
      fs.createReadStream(target).pipe(res);
    });
    srv.listen(0, "127.0.0.1", () => resolve(srv));
  });
}

(async () => {
  const srv = await startDevServer();
  const port = srv.address().port;
  let ws, id = 0;
  const pend = {}, logs = [];
  // Wait up to 30 s for headless Chrome's DevTools endpoint (a cold CI runner can take more than 10 s), then fail clearly.
  for (let i = 0; i < 120; i++) {
    try {
      const t = await (await fetch("http://127.0.0.1:9333/json/list")).json();
      const pg = t.find(x => x.type === "page");
      if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; }
    } catch {}
    await sleep(250);
  }
  if (!ws) throw new Error("headless Chrome did not open its DevTools endpoint on port 9333 within 30 s (check CHROME and the sandbox flags)");
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === "Runtime.consoleAPICalled") logs.push("console." + m.params.type + ": " + m.params.args.map(a => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION: " + m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description || ""));
    if (m.method === "Log.entryAdded") logs.push("log." + m.params.entry.level + ": " + m.params.entry.text);
  };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails));
    return r.result.result.value;
  };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });

  async function runSuite(url) {
    logs.length = 0;
    await send("Page.navigate", { url });
    await sleep(2000);
    await ev(`window.__csp=[];document.addEventListener("securitypolicyviolation",e=>__csp.push(e.violatedDirective+" "+e.blockedURI));1`);
    const out = {};
    out.secureContext = await ev("window.isSecureContext");
    out.mobileScanControlVisible = await ev(`(()=>{const b=document.getElementById('scan').getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight&&getComputedStyle(document.querySelector('.actions')).position==='sticky'})()`);
    out.toolGuidanceCollapsedByDefault = await ev(`!document.querySelector('.tool-info').open`);
    out.sdkLoadedAtStart = await ev("typeof globalThis.cadmvVerify");

    await ev(`(()=>{
      window.__torchRequests=[];
      const track={getCapabilities:()=>({torch:true}),applyConstraints:c=>{const t=c.advanced.find(x=>'torch'in x);if(t)window.__torchRequests.push(t.torch);return Promise.resolve()},stop:()=>{}};
      Object.defineProperty(HTMLMediaElement.prototype,'srcObject',{configurable:true,get(){return this.__testStream},set(v){this.__testStream=v}});
      HTMLMediaElement.prototype.play=()=>Promise.resolve();
      Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:()=>Promise.resolve({getVideoTracks:()=>[track],getTracks:()=>[track]})}});
      __idTray.startCamera({skipDecode:true});
      return true;
    })()`);
    await sleep(200);
    out.torchEnabledOnCameraStart = await ev(`__torchRequests.includes(true)&&document.getElementById('torch').getAttribute('aria-pressed')==='true'`);
    out.torchButtonOffersOffAction = await ev(`document.getElementById('torch').textContent==='Turn torch off'`);
    await ev(`document.getElementById('torch').click()`);
    await sleep(50);
    out.torchCanBeTurnedOff = await ev(`__torchRequests.includes(false)&&document.getElementById('torch').getAttribute('aria-pressed')==='false'`);
    await ev(`__idTray.stopCamera()`);

    const rows = `Array.from(document.querySelectorAll('#out table:nth-of-type(2) tr')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())`;
    for (const s of ["good", "era", "future", "canada", "broken"]) {
      await ev(`(()=>{const e=document.getElementById('sample');e.value='${s}';e.dispatchEvent(new Event('change'));})()`);
      await sleep(200);
      out["sample_" + s] = await ev(`document.querySelector('.verdict').innerText`);
    }
    out.devPanelHiddenByDefault = await ev(`document.getElementById('dev').hidden`);
    out.useNativeDefaultChecked = await ev(`document.getElementById('useNative').checked`);
    await ev(`document.getElementById('devToggle').click()`);
    out.devPanelRevealedByButton = await ev(`!document.getElementById('dev').hidden && document.getElementById('dev').open`);
    await ev(`document.getElementById('raw').value=${JSON.stringify(V.valid)};document.getElementById('raw').dispatchEvent(new Event('input'));document.getElementById('skipCA').checked=true;__idTray.show();`);
    await sleep(400);
    out.ca_skipped_rows = (await ev(rows)).filter(r => /California/.test(r));
    out.sdkLoadedWhenSkipped = await ev("typeof globalThis.cadmvVerify");
    await ev(`(()=>{const c=document.getElementById('skipCA');c.checked=false;c.dispatchEvent(new Event('change'));})()`);
    await sleep(3000);
    out.sdkLoadedByDefault = await ev("typeof globalThis.cadmvVerify");
    out.ca_prod_rows = (await ev(rows)).filter(r => /California|Revocation/.test(r));
    await ev(`(()=>{const e=document.getElementById('sample');e.value='good';e.dispatchEvent(new Event('change'));})()`);
    await sleep(200);
    await ev(`(()=>{const d=document.getElementById('devToday');d.value='2040-01-01';d.dispatchEvent(new Event('change'));})()`);
    await sleep(200);
    out.devDate_banner = await ev(`(document.querySelector('#out p.err')||{}).innerText||''`);
    out.devDate_verdict = await ev(`document.querySelector('.verdict').innerText`);
    out.devDate_expired = (await ev(rows)).some(r => /EXPIRED/.test(r));
    await ev(`(()=>{const d=document.getElementById('devToday');d.value='';d.dispatchEvent(new Event('change'));})()`);
    await sleep(200);
    out.devDate_cleared_verdict = await ev(`document.querySelector('.verdict').innerText`);
    const UAT = `{mode:"uat",didUrl:"https://uat-credentials.dmv.ca.gov/.well-known/did.json",date:"2026-11-25"}`;
    out.uat_valid = await ev(`__idTray.caSigCheck(${JSON.stringify(V.valid)},${UAT},${JSON.stringify(uatDid)},globalThis.cadmvVerify).then(r=>r.map(x=>x.level+' '+x.what))`);
    out.uat_tampered = await ev(`__idTray.caSigCheck(${JSON.stringify(V.valid.replace("DACTOMTEST", "DACTOMTESX"))},${UAT},${JSON.stringify(uatDid)},globalThis.cadmvVerify).then(r=>r.map(x=>x.level+' '+x.what))`);
    out.fetchRestored = await ev("String(globalThis.fetch).includes('[native code]')");
    out.downloadButtonsPresent = await ev("Boolean(document.getElementById('dlReport') && document.getElementById('dlSession'))");
    out.csp = await ev("__csp");
    out.logs = logs.filter(l => !/DevTools/.test(l)).slice(0, 15);
    return out;
  }

  const singleFile = await runSuite("file:///" + builtPageUrl);
  const separateImports = await runSuite(`http://127.0.0.1:${port}/index.html`);

  const allOk = [singleFile, separateImports].every(r =>
    r.mobileScanControlVisible === true &&
    r.toolGuidanceCollapsedByDefault === true &&
    r.torchEnabledOnCameraStart === true &&
    r.torchButtonOffersOffAction === true &&
    r.torchCanBeTurnedOff === true &&
    r.downloadButtonsPresent === true &&
    r.sample_good === "NO DATA ISSUES" &&
    r.sample_era === "NO DATA ISSUES" &&
    r.sample_future === "LOOK CLOSER" &&
    r.sample_canada === "NO DATA ISSUES" &&
    r.sample_broken === "LOOK CLOSER" &&
    r.sdkLoadedAtStart === "undefined" &&
    r.sdkLoadedWhenSkipped === "undefined" &&
    r.sdkLoadedByDefault === "function" &&
    r.uat_valid.includes("OK California signature: valid") &&
    r.uat_tampered.includes("LOOK California signature: invalid") &&
    r.csp.length === 0 &&
    !r.logs.some(l => l.startsWith("EXCEPTION"))
  );

  console.log(JSON.stringify({ allOk, singleFile, separateImports }, null, 1));
  await send("Browser.close").catch(() => {});
  chrome.kill();
  srv.close();
  process.exit(allOk ? 0 : 1);
})().catch(e => { console.log("ERR", e.message); chrome.kill(); process.exit(1); });
