// node build.mjs  ->  TapasShield_simulation.html, one file that runs offline with a double click.
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync } from 'node:fs';
const here = new URL('.', import.meta.url).pathname;
const { outputFiles } = await esbuild.build({
  entryPoints: [here + 'src/main.js'], bundle: true, minify: true, format: 'esm', write: false,
  loader: { '.json': 'json' }, legalComments: 'inline', nodePaths: [process.env.NODE_PATH || here + 'node_modules'],
});
const js = outputFiles[0].text.replace(/<\/script/g, '<\\/script');
const models = JSON.stringify(Object.fromEntries(['device', 'boiler', 'instruments'].map((n) => [n, readFileSync(`${here}assets/${n}.glb`).toString('base64')])));
const fonts = [400, 600, 800].map((w) => `@font-face{font-family:Archivo;font-weight:${w};src:url(data:font/woff2;base64,${
  readFileSync(`${here}assets/archivo-latin-${w}-normal.woff2`).toString('base64')}) format('woff2')}`).join('');
const page = readFileSync(here + 'src/page.html', 'utf8')
  .replace('<style>', () => '<style>' + fonts)
  .replace('</body>', () => `<script>window.MODELS=${models};</script>\n<script type="module">${js}</script>\n</body>`);
writeFileSync(here + 'TapasShield_simulation.html', page);
console.log('TapasShield_simulation.html', (page.length / 1e6).toFixed(1), 'MB');
