const R = require('../app/rhythm.js'); const assert = require('assert');
assert.strictEqual(R.count([{ adlib: false }, { adlib: true }, { adlib: false }]), 2);
assert.strictEqual(R.dots([{ stress: 1 }, { stress: 0 }, { stress: 2 }, { stress: 1, adlib: true }]), '● · ●');
assert.strictEqual(R.bars(12, 4, 3), 1); assert.strictEqual(R.bars(6, 4, 3), 0.5); assert.strictEqual(R.bars(5, 0, 3), 0);
assert.strictEqual(R.barSeconds(90, 4), 60 / 90 * 4); assert.strictEqual(R.barSeconds(0, 4), 0);
assert.strictEqual(R.tapTempo([0]), null); assert.strictEqual(R.tapTempo([0, 500, 1000, 1500]), 120);
assert.strictEqual(R.tapTempo([0, 500, 5000, 5667]), 90); // gap resets the count
assert.strictEqual(R.clampBpm(10), 40); assert.strictEqual(R.clampBpm(999), 240); assert.strictEqual(R.clampBpm('abc'), 90);
console.log('rhythm tests passed');
