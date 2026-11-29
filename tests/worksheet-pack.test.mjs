import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import pdfLib from '../dist/assets/vendor/pdf-lib.min.js';
const { PDFDocument } = pdfLib;
import { resourcesHTML } from '../dist/resources.mjs';

test('The resource page offers six complete pages in both advertised paper sizes', async () => {
  const links = [...resourcesHTML.matchAll(/href="\.\/(assets\/resources\/[^"]+\.pdf)" download>([^<]+)/g)];
  assert.equal(links.length, 2);
  const expected = { 'Download US Letter PDF': [612, 792], 'Download A4 PDF': [595.28, 841.89] };
  assert.deepEqual(links.map(link => link[2]).sort(), Object.keys(expected).sort());
  for (const [, path, label] of links) {
    const bytes = await readFile(new URL('../dist/' + path, import.meta.url));
    const doc = await PDFDocument.load(bytes);
    assert.equal(doc.getPageCount(), 6);
    const [width, height] = expected[label];
    for (const page of doc.getPages()) {
      assert.ok(Math.abs(page.getWidth() - width) < 0.1 && Math.abs(page.getHeight() - height) < 0.1, label);
    }
  }
});
