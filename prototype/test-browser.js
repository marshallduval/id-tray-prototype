// Runs barcode-check.html in headless Chrome (file:// page) with the made-up samples and the SDK's fake UAT cards.
// Usage: node test-browser.js   (set CHROME to the browser path if not the default). Prints a JSON report.
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const P = __dirname.replace(/\\/g, "/");
const builtPage = [
  path.resolve(__dirname, "..", "dist", "barcode-check.html"),
  path.resolve(__dirname, "..", "public-prototype", "dist", "barcode-check.html")
].find(fs.existsSync);
if (!builtPage) throw new Error("Build the prototype before running browser tests.");
const builtPageUrl = builtPage.replace(/\\/g, "/");
const V = require(P + "/test-fixtures/ca-uat-vectors.js");
const uatDid = fs.readFileSync(P + "/test-fixtures/did-uat.json", "utf8");
const prof = fs.mkdtempSync(path.join(require("os").tmpdir(), "bc-chrome-"));
const chrome = spawn(process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe",
  ["--headless=new", "--remote-debugging-port=9333", "--user-data-dir=" + prof, "--no-first-run", "--disable-extensions", "about:blank"], { stdio: "ignore" });
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  let ws, id = 0; const pend = {}, logs = [];
  for (let i = 0; i < 40; i++) { try { const t = await (await fetch("http://127.0.0.1:9333/json/list")).json(); const pg = t.find(x => x.type === "page"); if (pg) { ws = new WebSocket(pg.webSocketDebuggerUrl); break; } } catch {} await sleep(250); }
  await new Promise(r => ws.onopen = r);
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend[m.id]) { pend[m.id](m); delete pend[m.id]; }
    if (m.method === "Runtime.consoleAPICalled") logs.push("console." + m.params.type + ": " + m.params.args.map(a => a.value ?? a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") logs.push("EXCEPTION: " + m.params.exceptionDetails.text + " " + (m.params.exceptionDetails.exception?.description || ""));
    if (m.method === "Log.entryAdded") logs.push("log." + m.params.entry.level + ": " + m.params.entry.text); };
  const send = (method, params = {}) => new Promise(r => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => { const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails)); return r.result.result.value; };
  await send("Runtime.enable"); await send("Log.enable"); await send("Page.enable");
  await send("Emulation.setDeviceMetricsOverride", { width:390, height:844, deviceScaleFactor:1, mobile:true });
  await send("Page.navigate", { url: "file:///" + builtPageUrl }); await sleep(2500);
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
    pickDecoder=()=>Promise.resolve();tick=()=>{};
    startCamera();
    return true;
  })()`);
  await sleep(200);
  out.torchEnabledOnCameraStart = await ev(`__torchRequests.includes(true)&&document.getElementById('torch').getAttribute('aria-pressed')==='true'`);
  out.torchButtonOffersOffAction = await ev(`document.getElementById('torch').textContent==='Turn torch off'`);
  await ev(`document.getElementById('torch').click()`);
  await sleep(50);
  out.torchCanBeTurnedOff = await ev(`__torchRequests.includes(false)&&document.getElementById('torch').getAttribute('aria-pressed')==='false'`);
  await ev("stopCamera()");
  const rows = `Array.from(document.querySelectorAll('#out table:nth-of-type(2) tr')).map(r=>r.innerText.replace(/\\s+/g,' ').trim())`;
  for (const s of ["good","era","future","canada","broken"]) {
    await ev(`(()=>{const e=document.getElementById('sample');e.value='${s}';e.dispatchEvent(new Event('change'));})()`); await sleep(200);
    out["sample_" + s] = await ev(`document.querySelector('.verdict').innerText`);
  }
  // Developer panel hidden by default, native reader enabled by default
  out.devPanelHiddenByDefault = await ev(`document.getElementById('dev').hidden`);
  out.useNativeDefaultChecked = await ev(`document.getElementById('useNative').checked`);
  // Toggle button reveals developer options
  await ev(`document.getElementById('devToggle').click()`);
  out.devPanelRevealedByButton = await ev(`!document.getElementById('dev').hidden && document.getElementById('dev').open`);
  // California UAT card with "Skip" ticked: SDK must stay unloaded
  await ev(`document.getElementById('raw').value=${JSON.stringify(V.valid)};document.getElementById('raw').dispatchEvent(new Event('input'));document.getElementById('skipCA').checked=true;show();1`); await sleep(500);
  out.ca_skipped_rows = (await ev(rows)).filter(r => /California/.test(r));
  out.sdkLoadedWhenSkipped = await ev("typeof globalThis.cadmvVerify");
  // Default (Skip unticked): SDK loads; production snapshot cannot verify a UAT card -> could not check
  await ev(`(()=>{const c=document.getElementById('skipCA');c.checked=false;c.dispatchEvent(new Event('change'));})()`); await sleep(4000);
  out.sdkLoadedByDefault = await ev("typeof globalThis.cadmvVerify");
  out.ca_prod_rows = (await ev(rows)).filter(r => /California|Revocation/.test(r));
  // Developer date: same barcode, checked as of 2040 -> expired
  await ev(`(()=>{const e=document.getElementById('sample');e.value='good';e.dispatchEvent(new Event('change'));})()`); await sleep(200);
  await ev(`(()=>{const d=document.getElementById('devToday');d.value='2040-01-01';d.dispatchEvent(new Event('change'));})()`); await sleep(300);
  out.devDate_banner = await ev(`(document.querySelector('#out p.err')||{}).innerText||''`);
  out.devDate_verdict = await ev(`document.querySelector('.verdict').innerText`);
  out.devDate_expired = (await ev(rows)).some(r => /EXPIRED/.test(r));
  await ev(`(()=>{const d=document.getElementById('devToday');d.value='';d.dispatchEvent(new Event('change'));})()`); await sleep(300);
  out.devDate_cleared_verdict = await ev(`document.querySelector('.verdict').innerText`);  // Browser path with the UAT key list (test only): valid and tampered
  const UAT = `{mode:"uat",didUrl:"https://uat-credentials.dmv.ca.gov/.well-known/did.json",date:"2026-11-25"}`;
  out.uat_valid = await ev(`caSigCheck(${JSON.stringify(V.valid)},${UAT},${JSON.stringify(uatDid)},globalThis.cadmvVerify).then(r=>r.map(x=>x.level+' '+x.what))`);
  out.uat_tampered = await ev(`caSigCheck(${JSON.stringify(V.valid.replace("DACTOMTEST","DACTOMTESX"))},${UAT},${JSON.stringify(uatDid)},globalThis.cadmvVerify).then(r=>r.map(x=>x.level+' '+x.what))`);
  out.fetchRestored = await ev("String(globalThis.fetch).includes('[native code]')");
  out.csp = await ev("__csp");
  out.logs = logs.filter(l => !/DevTools/.test(l)).slice(0, 15);
  console.log(JSON.stringify(out, null, 1));
  await send("Browser.close").catch(() => {}); chrome.kill();
  process.exit(0);
})().catch(e => { console.log("ERR", e.message); chrome.kill(); process.exit(1); });



