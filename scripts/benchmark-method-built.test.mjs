import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'parse5';

const benchmarks = JSON.parse(readFileSync('data/pg-cache/benchmarks.json', 'utf8'));
const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const all = (node, match) => [...(match(node) ? [node] : []), ...(node.childNodes ?? []).flatMap((child) => all(child, match))];
const text = (node) => (node.value ?? (node.childNodes ?? []).map(text).join('')).replace(/\s+/g, ' ').trim();

test('every built benchmark page has one complete method panel', () => {
  let unknown = 0;
  for (const { id } of benchmarks) {
    const file = path.join('dist', 'benchmarks', id, 'index.html');
    assert.ok(existsSync(file), file);
    const panels = all(parse(readFileSync(file, 'utf8')), (n) => attr(n, 'data-method-panel') !== undefined);
    assert.equal(panels.length, 1, id);
    assert.deepEqual(
      all(panels[0], (n) => attr(n, 'data-method-group')).map((n) => attr(n, 'data-method-group')),
      ['Calibration', 'Robustness', 'Cost', 'Comparison limits'], id,
    );
    for (const value of all(panels[0], (n) => n.nodeName === 'dd').map(text)) {
      assert.ok(value && !/null|undefined|NaN|Invalid Date/.test(value), `${id}: "${value}"`);
      if (value === 'Unknown') unknown++;
    }
    for (const box of all(panels[0], (n) => attr(n, 'data-method-verdict'))) {
      if (attr(box, 'data-method-verdict') === 'not-comparable') assert.match(text(box), /^Not comparable ?Different /, id);
    }
  }
  console.log(`${benchmarks.length} pages checked; ${unknown} fields shown as Unknown`);
});
