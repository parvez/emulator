// Runs every test file: tests/*.test.js and systems/<id>/tests/*.test.js.
// No dependencies: `npm test` or `node tests/run-tests.js`.
// Each test file exports  async function (t)  and uses
//   t.load('shell/files.js')   run a browser script once (window is the global object)
//   t.check(ok, message)       record a failure when ok is false
//   t.section(title)           print a heading
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
global.window = globalThis;
if (!globalThis.crypto) globalThis.crypto = require('crypto').webcrypto;

let failed = 0, checks = 0;
const loaded = new Set();
const t = {
  root: ROOT,
  load(rel) {
    if (loaded.has(rel)) return;
    loaded.add(rel);
    vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), 'utf8'), { filename: rel });
  },
  check(ok, message) { checks++; if (!ok) { failed++; console.log('  FAIL ' + message); } },
  section(title) { console.log(title); }
};

function testFiles() {
  const out = [];
  const add = dir => {
    if (!fs.existsSync(dir)) return;
    for (const f of fs.readdirSync(dir).sort()) if (f.endsWith('.test.js')) out.push(path.join(dir, f));
  };
  add(__dirname);
  const systems = path.join(ROOT, 'systems');
  for (const id of fs.readdirSync(systems).sort()) add(path.join(systems, id, 'tests'));
  return out;
}

(async () => {
  for (const file of testFiles()) {
    console.log('\n' + path.relative(ROOT, file));
    try { await require(file)(t); }
    catch (e) { failed++; console.log('  FAIL ' + (e && e.stack || e)); }
  }
  console.log(failed ? `\n${failed} of ${checks} checks failed` : `\nAll ${checks} checks passed`);
  process.exit(failed ? 1 : 0);
})();
