// Shell: hash router, JSON loader, rendering, focus management. All view markup comes from views.js.
import { parseRoute, dataPath, renderList, renderListResults, filterIssuers, renderIssuer, renderEra, renderFeature, renderSource, renderReview, flagText, renderGuide, renderElement, renderThreat, renderNotFound, renderLater, renderNotSaved, renderNoScan, legend, footer } from "./views.js";

const main = document.getElementById("main");
const live = document.getElementById("live");
const cache = new Map();

// One loader. A single-file bundle (phase 4) will place the same JSON in <script type="application/json" id="data-...">.
export async function loadJson(path) {
  const inline = document.getElementById("data-" + path.replace(/[^a-z0-9]+/gi, "-"));
  if (inline) return JSON.parse(inline.textContent);
  if (cache.has(path)) return cache.get(path);
  const res = await fetch(path);
  if (!res.ok) { const e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
  const data = await res.json();
  cache.set(path, data);
  return data;
}

let listState = { query: "", country: "all" };
let unmountScan = null;

function titleOf(route, data) {
  if (route.name === "list") return "Issuers";
  if (["issuer", "era", "feature", "source", "review"].includes(route.name) && !data) return "Not found";
  if (route.name === "feature") return data.feature.requirement_id;
  if (route.name === "source") return data.source.source_id;
  if (route.name === "review") return "Needs review";
  if (route.name === "scan") return "Scan";
  if (route.name === "guide") return "Guide";
  if (route.name === "element") return (data.elements[route.id] || {}).plain_name || "Not found";
  if (route.name === "threat") return route.id + " " + ((data.threats.find(t => t.id === route.id) || {}).name || "");
  if (route.name === "issuer") return data.issuer.name;
  if (route.name === "era") return `${data.era.design_name || "Era"}, ${data.issuer.name}`;
  return route.name === "later" ? "Not built yet" : "Not found";
}

async function show() {
  const route = parseRoute(location.hash);
  // Leaving #/scan stops the camera and clears the decoded text.
  if (unmountScan) { const u = unmountScan; unmountScan = null; u(); }
  let html, data = null, notSaved = false;
  try {
    if (route.name === "list") { data = await loadJson("data/index.json"); html = renderList(data, listState); }
    else if (route.name === "issuer") { data = await loadJson(dataPath(route)[0]); html = renderIssuer(data); }
    else if (route.name === "era") { data = await loadJson(dataPath(route)[0]); html = renderEra(data); }
    else if (route.name === "feature") { data = await loadJson(dataPath(route)[0]); html = renderFeature(data); }
    else if (route.name === "source") { data = await loadJson(dataPath(route)[0]); html = renderSource(data); }
    else if (route.name === "review") { data = await loadJson(dataPath(route)[0]); html = renderReview(data); }
    else if (route.name === "guide") { data = await loadJson(dataPath(route)[0]); html = renderGuide(data); }
    else if (route.name === "element") { data = await loadJson(dataPath(route)[0]); html = renderElement(data, route.id); }
    else if (route.name === "threat") { data = await loadJson(dataPath(route)[0]); html = renderThreat(data, route.id); }
    else if (route.name === "scan") {
      // The single-file copy sets globalThis.__BUNDLE__ at build time (esbuild define), which removes the
      // import below from it: a page opened from a file cannot load the decoder.
      if (globalThis.__BUNDLE__) html = renderNoScan();
      else {
        const m = await import("./scan.js");
        unmountScan = await m.mount(main, { loadJson, live });
        data = {}; html = null;
      }
    }
    else if (route.name === "later") html = renderLater(route);
    else html = renderNotFound();
  } catch (err) {
    const missing = err && err.status === 404;
    if (missing) html = renderNotFound();
    else { notSaved = true; html = renderNotSaved(dataPath(route)[0] || ""); live.textContent = "Could not load this view."; }
  }
  if (html !== null) main.innerHTML = html;
  document.title = (notSaved ? "Not saved for offline use" : titleOf(route, data)) + " | ID design data";
  const h = document.getElementById("view-heading");
  if (h) h.focus({ preventScroll: false });
  window.scrollTo(0, 0);
  live.textContent = h ? h.textContent : "";
  const retry = document.getElementById("retry");
  if (retry) retry.addEventListener("click", show);
  if (route.name === "list" && data) wireFilters(data);
  main.querySelectorAll("[data-copy]").forEach(b => b.addEventListener("click", () => copy(b.dataset.copy)));
  if (route.name === "review" && data) wireFlag();
}

// Clipboard is the only output. If the browser blocks it, the text is selected for a manual copy.
async function copy(text, field) {
  const status = main.querySelector("[data-copy-status]");
  try { await navigator.clipboard.writeText(text); if (status) status.textContent = "Copied."; }
  catch { if (field) { field.focus(); field.select(); } if (status) status.textContent = "Copy blocked by the browser. The text is selected."; }
}

function wireFlag() {
  const row = document.getElementById("flag-row"), reason = document.getElementById("flag-reason"), out = document.getElementById("flag-out");
  const update = () => { out.value = flagText(row.value, reason.value); };
  row.addEventListener("change", update); reason.addEventListener("input", update);
  document.getElementById("flag-form").addEventListener("submit", e => e.preventDefault());
  document.getElementById("flag-copy").addEventListener("click", () => copy(out.value, out));
  update();
}

function wireFilters(index) {
  const q = document.getElementById("q"), c = document.getElementById("country"), out = document.getElementById("results");
  const update = () => {
    listState = { query: q.value, country: c.value };
    out.innerHTML = renderListResults(filterIssuers(index.issuers, listState.query, listState.country), index.issuers.length);
  };
  document.getElementById("filters").addEventListener("submit", e => e.preventDefault());
  q.addEventListener("input", update);
  c.addEventListener("change", update);
}

// View menu (section 21): text (less or more) and colours (light or dark), each remembered on the device under one key.
// Never any card data. Defaults: text by screen width; colours from the host scheme, else dark on phones, light on desktops.
const TEXT_KEY = "iddata.text", THEME_KEY = "iddata.theme";
const narrow = () => Boolean(window.matchMedia && window.matchMedia("(max-width: 599px)").matches);
const mq = q => (window.matchMedia ? window.matchMedia(q) : { matches: false, addEventListener() {} });
const read = k => { try { return localStorage.getItem(k); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
export function hostScheme() { return mq("(prefers-color-scheme: dark)").matches ? "dark" : mq("(prefers-color-scheme: light)").matches ? "light" : null; }
function initViewMenu() {
  const btn = document.getElementById("view-toggle"), menu = document.getElementById("view-menu"), root = document.documentElement;
  let text = read(TEXT_KEY); if (text !== "less" && text !== "more") text = narrow() ? "less" : "more";
  let theme = read(THEME_KEY); if (theme !== "light" && theme !== "dark") theme = null;
  const apply = () => {
    document.body.classList.toggle("text-less", text === "less");
    const host = hostScheme();
    // CSS follows the host scheme by itself; data-theme carries a saved choice, or the fallback when the host reports none.
    if (theme) root.dataset.theme = theme; else if (!host) root.dataset.theme = narrow() ? "dark" : "light"; else delete root.dataset.theme;
    const shown = theme || host || root.dataset.theme;
    menu.querySelectorAll("[data-text]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.text === text)));
    menu.querySelectorAll("[data-theme]").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.theme === shown)));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", getComputedStyle(root).getPropertyValue("--accent").trim() || "#1d3557");
  };
  const close = () => { menu.hidden = true; btn.setAttribute("aria-expanded", "false"); };
  btn.addEventListener("click", e => { e.stopPropagation(); const open = menu.hidden; menu.hidden = !open; btn.setAttribute("aria-expanded", String(open)); if (open) (menu.querySelector('[aria-pressed="true"]') || menu.querySelector("button")).focus(); });
  menu.addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.text) { text = b.dataset.text; save(TEXT_KEY, text); }
    if (b.dataset.theme) { theme = b.dataset.theme; save(THEME_KEY, theme); }
    apply(); close(); btn.focus();
  });
  document.addEventListener("click", e => { if (!menu.hidden && !menu.contains(e.target) && e.target !== btn) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !menu.hidden) { close(); btn.focus(); } });
  mq("(prefers-color-scheme: dark)").addEventListener("change", () => { if (!theme) apply(); });
  apply();
}

async function boot() {
  initViewMenu();
  document.getElementById("legend").innerHTML = legend();
  let info = null;
  try { info = await loadJson("data/build-info.json"); } catch { /* shown as "not loaded" */ }
  document.getElementById("footer").innerHTML = footer(info);
  window.addEventListener("hashchange", show);
  await show();
  if (info) checkForNewData(info);
}

// The shell carries its build id in a meta tag. If the network serves a newer build, offer a reload.
async function checkForNewData(shown) {
  if (globalThis.__BUNDLE__) return; // the single-file copy has no network (its CSP blocks fetch)
  const mine = document.querySelector('meta[name="built-from"]')?.content;
  try {
    const res = await fetch("data/build-info.json", { cache: "no-store" });
    if (!res.ok) return;
    const latest = await res.json();
    if (mine && latest.built_from !== mine) {
      document.getElementById("update").hidden = false;
      document.getElementById("reload").addEventListener("click", reloadToNewBuild);
    }
  } catch { /* offline: keep what is shown */ }
}

// Ask the worker to fetch the new sw.js, wait until the new worker controls the page, then reload.
// The new worker deletes the old cache on activate (sw.js). Falls back to a plain reload after 4 seconds.
async function reloadToNewBuild() {
  const done = () => location.reload();
  if (!("serviceWorker" in navigator) || !navigator.serviceWorker.controller) return done();
  navigator.serviceWorker.addEventListener("controllerchange", done, { once: true });
  setTimeout(done, 4000);
  try { const reg = await navigator.serviceWorker.getRegistration(); if (reg) await reg.update(); } catch { done(); }
}

// Install is always offered. With a browser prompt it installs; otherwise it says where the browser keeps the option.
// Hidden only when the app already runs installed.
let installPrompt = null;
const installBtn = document.getElementById("install"), installHelp = document.getElementById("install-help");
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
window.addEventListener("appinstalled", () => { installPrompt = null; installBtn.hidden = true; installHelp.hidden = true; });
if (matchMedia("(display-mode: standalone)").matches || navigator.standalone) installBtn.hidden = true;
installBtn.addEventListener("click", async () => {
  if (installPrompt) { const p = installPrompt; installPrompt = null; p.prompt(); try { await p.userChoice; } catch { /* dismissed */ } return; }
  installHelp.textContent = "To install, use your browser menu: Install app or Add to Home Screen. Some browsers only offer it after you have used the page for a moment.";
  installHelp.hidden = !installHelp.hidden;
});
if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
  navigator.serviceWorker.register("sw.js").catch(() => { /* the app works without it */ });
}
boot();
