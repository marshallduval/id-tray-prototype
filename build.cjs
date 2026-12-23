// Builds the Pages artifact: the prototype (prototype/tools/build.cjs, unchanged) and then the demo app under app/.
// Runs from the public mirror root (`node build.cjs`) or from the research repo (`node site-public/build.cjs --root .`).
const fs = require("node:fs");
const path = require("node:path");
const i = process.argv.indexOf("--root");
const root = i >= 0 ? path.resolve(process.argv[i + 1]) : __dirname;
require(path.join(root, "prototype", "tools", "build.cjs")).build(root);
const demo = path.join(root, "scripts", "build-demo-data.cjs");
if (fs.existsSync(path.join(root, "demo", "src"))) {
  require(demo).buildSite({ root, log: m => console.log(m) });
}
