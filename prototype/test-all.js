// Runs every prototype test in order. Usage: node test-all.js   (add --browser to include headless Chrome)
const { spawnSync } = require("child_process");
const tests = ["test-barcode-check.js", "test-decoder.js", "test-ca-signature.js"];
if (process.argv.includes("--browser")) tests.push("test-browser.js");
let bad = 0;
for (const t of tests) {
  const r = spawnSync(process.execPath, [t], { cwd: __dirname, encoding: "utf8" });
  const last = (r.stdout || "").trim().split("\n").pop();
  console.log((r.status === 0 ? "ok  " : "FAIL") + "  " + t + "  " + (t === "test-browser.js" ? "(see JSON report)" : last));
  if (r.status !== 0) { bad++; process.stdout.write(r.stdout + r.stderr); }
}
process.exit(bad ? 1 : 0);
