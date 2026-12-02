// Bundles the shared backend logic into a single Code.js for Google Apps Script.
import { build } from 'esbuild';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const outDir = 'dist-apps-script';
mkdirSync(outDir, { recursive: true });

const result = await build({
  entryPoints: ['src/server/appsScript.ts'],
  bundle: true,
  format: 'iife',
  globalName: 'EkkamBackend',
  target: 'es2019',
  write: false,
});

// Apps Script only sees top-level functions, so expose the entry points.
const code = `${result.outputFiles[0].text}
function doGet(e) { return EkkamBackend.doGet(e); }
function doPost(e) { return EkkamBackend.doPost(e); }
function setup() { return EkkamBackend.setup(); }
function loadDemoData() { return EkkamBackend.loadDemoData(); }
`;
writeFileSync(`${outDir}/Code.js`, code);
writeFileSync(`${outDir}/appsscript.json`, readFileSync('apps-script/appsscript.json'));
console.log(`Wrote ${outDir}/Code.js (${(code.length / 1024).toFixed(1)} KB)`);
