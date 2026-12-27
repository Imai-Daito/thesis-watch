import { mkdir, readFile, writeFile, cp, rm } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const root = process.cwd();
const dist = path.join(root, 'dist');
await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
const clientJs = path.join(dist, 'client.js');
await build({
  entryPoints: [path.join(root, 'src/ui/main.tsx')],
  outfile: clientJs,
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  minify: true,
  logLevel: 'info'
});
let html = await readFile(path.join(root, 'index.html'), 'utf8');
const js = await readFile(clientJs, 'utf8');
const css = await readFile(path.join(dist, 'client.css'), 'utf8');
html = html.replace(/\s*<link rel="stylesheet" href="\/styles\.css"\s*\/>/, '');
html = html.replace('</head>', `<style>${css.replaceAll('</style', '<\\/style')}</style>\n  </head>`);
html = html.replace('<script type="module" src="/src/ui/main.tsx"></script>', `<script>${js.replaceAll('</script', '<\\/script')}</script>`);
await writeFile(path.join(root, 'worker/client.generated.js'), `export const CLIENT_HTML = ${JSON.stringify(html)};\n`);

const output = path.join(dist, 'server');
await mkdir(output, { recursive: true });
await build({
  entryPoints: [path.join(root, 'worker/index.js')],
  outfile: path.join(output, 'index.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  sourcemap: false,
  logLevel: 'info'
});
await cp(path.join(root, '.openai/hosting.json'), path.join(dist, '.openai/hosting.json'));
await cp(path.join(root, 'drizzle'), path.join(dist, '.openai/drizzle'), { recursive: true });
console.log('Built the Thesis Watch Worker and embedded client.');
