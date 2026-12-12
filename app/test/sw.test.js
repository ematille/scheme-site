// Scheme's service worker must only clear its own old caches: ematille.com hosts several tools on one origin.
const assert = require('assert'); const fs = require('fs'); const path = require('path'); const vm = require('vm');
const listeners = {}; const deleted = [];
const self = { addEventListener: (t, f) => { listeners[t] = f; }, clients: { claim: async () => {} }, skipWaiting: () => {} };
const caches = { keys: async () => ['scheme-app-v9', 'scheme-app-v10', 'imprint-v1', 'ematille-home-v1'], delete: async (k) => { deleted.push(k); return true; } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8'), { self, caches, fetch: () => {} });
let p; listeners.activate({ waitUntil: (x) => { p = x; } });
p.then(() => {
  assert.deepStrictEqual(deleted, ['scheme-app-v9']);
  console.log('sw tests passed');
}).catch((e) => { console.error(e); process.exit(1); });
