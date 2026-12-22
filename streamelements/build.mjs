// Bundles streamelements/src/main.js into the single IIFE streamelements/widget.js (paste into the SE JS tab).
// Equivalent to: esbuild streamelements/src/main.js --bundle --format=iife --target=es2020 --outfile=streamelements/widget.js
// plus the cheat-sheet comment at the top of src/main.js, emitted as a banner (esbuild drops normal comments).
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const entry = path.join(dir, 'src', 'main.js');
const header = /^\/\*[\s\S]*?\*\//.exec(readFileSync(entry, 'utf8'));

await build({
  entryPoints: [entry],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: path.join(dir, 'widget.js'),
  banner: { js: header ? header[0] : '' },
  logLevel: 'warning'
});
