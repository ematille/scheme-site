// Assembles windows/dist/ for the Windows app from the website's files, keeping their relative layout
// so app/index.html's "../engine.js" style paths still work. The service worker and tests stay out.
import { cpSync, rmSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), repo = join(here, '..'), dist = join(here, 'dist');
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'app'), { recursive: true });
for (const name of readdirSync(join(repo, 'app'))) {
  if (name === 'sw.js' || name === 'test') continue;
  cpSync(join(repo, 'app', name), join(dist, 'app', name), { recursive: true });
}
for (const name of ['engine.js', 'cmudict.bin', 'extras.json', 'icon.png', 'favicon-32.png', 'favicon.ico', 'apple-touch-icon.png', 'cmudict-LICENSE.txt']) {
  cpSync(join(repo, name), join(dist, name));
}
console.log('built ' + dist);
