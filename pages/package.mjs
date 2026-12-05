import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const output = new URL('../dist/pages/', import.meta.url);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await cp(new URL('../dist/client/', import.meta.url), output, {
  recursive: true,
  filter: source => !source.endsWith('/.assetsignore'),
});
await cp(new URL('./_worker.js', import.meta.url), new URL('_worker.js', output));
const home = new URL('index.html', output);
const html = await readFile(home, 'utf8');
await writeFile(home, html.replace(
  /(<meta name="google-site-verification" content=")[^"]+("\s*\/?>)/,
  '$1rQHUl1InMsukaAm-OeHtybZyMwlBcYO8QL2JzHJCngs$2',
));
