import assert from 'node:assert/strict';
import { PDFDocument, StandardFonts, rgb, degrees } from 'pdf-lib';
import JSZip from 'jszip';
import {
  mergePdfs,
  splitPdfByRanges,
  splitPdfFixed,
  splitPdfAllPages,
  extractPages,
  rotatePdf,
  compressPdf,
  packageAsZip
} from '../src/js/pdf-engine.js';
import { parsePageExpression, formatPageExpression } from '../src/js/utils.js';

async function createSamplePdf(numPages, label = 'Doc') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (let i = 1; i <= numPages; i++) {
    const page = doc.addPage([595, 842]);
    page.drawText(`${label} - Page ${i}`, {
      x: 50,
      y: 760,
      size: 24,
      font,
      color: rgb(0.1, 0.1, 0.1)
    });
  }
  return await doc.save({ useObjectStreams: false });
}

async function runTests() {
  console.log('1. Testing page expression parser & formatter...');
  {
    const parsed = parsePageExpression('1, 3, 5-7, 7, 10-8', 12);
    assert.deepEqual(parsed.pages, [1, 3, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(parsed.invalidTokens, []);
    assert.equal(formatPageExpression(parsed.pages), '1, 3, 5-10');

    const bad = parsePageExpression('1, 99, abc, 0', 10);
    assert.deepEqual(bad.pages, [1]);
    assert.deepEqual(bad.invalidTokens, ['99', 'abc', '0']);
  }

  const pdfA = await createSamplePdf(3, 'Alpha');
  const pdfB = await createSamplePdf(4, 'Beta');
  const pdfC = await createSamplePdf(6, 'Gamma');

  console.log('2. Testing mergePdfs...');
  {
    const res = await mergePdfs([
      { name: 'alpha.pdf', bytes: pdfA },
      { name: 'beta.pdf', bytes: pdfB }
    ]);
    assert.equal(res.pageCount, 7);
    const loaded = await PDFDocument.load(res.bytes);
    assert.equal(loaded.getPageCount(), 7);
  }

  console.log('3. Testing splitPdfByRanges (separate & merged)...');
  {
    const separate = await splitPdfByRanges(
      pdfC,
      [
        { start: 1, end: 2 },
        { start: 4, end: 6 }
      ],
      { mergeIntoOne: false, baseName: 'informe.pdf' }
    );
    assert.equal(separate.length, 2);
    assert.equal(separate[0].name, 'informe_p1-2.pdf');
    assert.equal(separate[0].pageCount, 2);
    assert.equal(separate[1].name, 'informe_p4-6.pdf');
    assert.equal(separate[1].pageCount, 3);

    const merged = await splitPdfByRanges(
      pdfC,
      [
        { start: 1, end: 2 },
        { start: 5, end: 6 }
      ],
      { mergeIntoOne: true, baseName: 'informe.pdf' }
    );
    assert.equal(merged.length, 1);
    assert.equal(merged[0].pageCount, 4);
  }

  console.log('4. Testing splitPdfFixed & splitPdfAllPages...');
  {
    const fixed = await splitPdfFixed(pdfC, 2, { baseName: 'manual.pdf' });
    assert.equal(fixed.length, 3);
    assert.equal(fixed[0].pageCount, 2);
    assert.equal(fixed[2].pageCount, 2);

    const all = await splitPdfAllPages(pdfA, { baseName: 'hojas.pdf' });
    assert.equal(all.length, 3);
    assert.equal(all[0].name, 'hojas_pagina_1.pdf');
    assert.equal(all[2].pageCount, 1);
  }

  console.log('5. Testing extractPages (single & separate)...');
  {
    const single = await extractPages(pdfC, [2, 4, 6], {
      mergeIntoOne: true,
      baseName: 'contrato.pdf'
    });
    assert.equal(single.length, 1);
    assert.equal(single[0].pageCount, 3);
    const loaded = await PDFDocument.load(single[0].bytes);
    assert.equal(loaded.getPageCount(), 3);

    const sep = await extractPages(pdfC, [1, 5], {
      mergeIntoOne: false,
      baseName: 'contrato.pdf'
    });
    assert.equal(sep.length, 2);
    assert.equal(sep[0].name, 'contrato_hoja_1.pdf');
    assert.equal(sep[1].name, 'contrato_hoja_5.pdf');
  }

  console.log('6. Testing rotatePdf (single page, multiple pages, cumulative existing rotation)...');
  {
    // First rotate page 2 by +90 and page 4 by 180
    const r1 = await rotatePdf(pdfC, { 2: 90, 4: 180, 6: -90 });
    assert.equal(r1.rotatedCount, 3);
    const doc1 = await PDFDocument.load(r1.bytes);
    assert.equal(doc1.getPage(0).getRotation().angle, 0);
    assert.equal(doc1.getPage(1).getRotation().angle, 90);
    assert.equal(doc1.getPage(3).getRotation().angle, 180);
    assert.equal(doc1.getPage(5).getRotation().angle, 270);

    // Rotate page 2 again by +90 => should accumulate to 180
    const r2 = await rotatePdf(r1.bytes, { 2: 90 });
    const doc2 = await PDFDocument.load(r2.bytes);
    assert.equal(doc2.getPage(1).getRotation().angle, 180);
  }

  console.log('7. Testing compressPdf (structural optimization)...');
  {
    const c = await compressPdf(pdfC, { level: 'recommended' });
    assert.equal(c.pageCount, 6);
    assert.ok(c.finalSize <= c.originalSize, 'Compressed size must never exceed original');
    const loaded = await PDFDocument.load(c.bytes);
    assert.equal(loaded.getPageCount(), 6);
  }

  console.log('8. Testing packageAsZip...');
  {
    const all = await splitPdfAllPages(pdfA, { baseName: 'pack.pdf' });
    const zipBytes = await packageAsZip(all);
    const zip = await JSZip.loadAsync(zipBytes);
    assert.equal(Object.keys(zip.files).length, 3);
  }

  console.log('\nALL PDF ENGINE TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
