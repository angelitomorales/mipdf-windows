import { PDFDocument, PDFName, PDFNumber, PDFRawStream, degrees } from 'pdf-lib';
import JSZip from 'jszip';
import { sanitizeFilename, stripExtension } from './utils.js';

/**
 * Load a PDF document forgivingly.
 */
async function loadPdf(bytes) {
  return await PDFDocument.load(bytes, {
    ignoreEncryption: true,
    updateMetadata: false
  });
}

/**
 * 1. MERGE — Combine multiple PDF files into a single PDF document in the given order.
 */
export async function mergePdfs(pdfItems, onProgress = () => {}) {
  if (!pdfItems || pdfItems.length < 2) {
    throw new Error('Se necesitan al menos 2 archivos PDF para unir.');
  }

  const mergedDoc = await PDFDocument.create();
  let totalPages = 0;

  for (let i = 0; i < pdfItems.length; i++) {
    const item = pdfItems[i];
    onProgress({
      percent: Math.round((i / pdfItems.length) * 85),
      message: `Procesando "${item.name}" (${i + 1}/${pdfItems.length})...`
    });
    const srcDoc = await loadPdf(item.bytes);
    const indices = srcDoc.getPageIndices();
    const copiedPages = await mergedDoc.copyPages(srcDoc, indices);
    for (const page of copiedPages) {
      mergedDoc.addPage(page);
      totalPages++;
    }
  }

  onProgress({ percent: 94, message: 'Generando documento PDF final...' });
  const bytes = await mergedDoc.save({ useObjectStreams: true });
  onProgress({ percent: 100, message: '¡PDF unido con éxito!' });

  return {
    bytes,
    pageCount: totalPages,
    size: bytes.byteLength
  };
}

/**
 * 2A. SPLIT BY CUSTOM RANGES — ranges: [{ start, end }] (1-indexed inclusive)
 */
export async function splitPdfByRanges(
  sourceBytes,
  ranges,
  { mergeIntoOne = false, baseName = 'documento' } = {},
  onProgress = () => {}
) {
  if (!ranges || !ranges.length) {
    throw new Error('Define al menos un rango válido de páginas.');
  }

  const srcDoc = await loadPdf(sourceBytes);
  const totalPages = srcDoc.getPageCount();
  const cleanBase = sanitizeFilename(stripExtension(baseName));

  const normalizedRanges = ranges.map((r) => {
    const start = Math.max(1, Math.min(totalPages, parseInt(r.start, 10) || 1));
    const end = Math.max(1, Math.min(totalPages, parseInt(r.end, 10) || start));
    return start <= end ? { start, end } : { start: end, end: start };
  });

  if (mergeIntoOne) {
    const outDoc = await PDFDocument.create();
    let count = 0;
    for (let i = 0; i < normalizedRanges.length; i++) {
      const { start, end } = normalizedRanges[i];
      onProgress({
        percent: Math.round((i / normalizedRanges.length) * 85),
        message: `Añadiendo rango ${start}-${end}...`
      });
      const indices = [];
      for (let p = start; p <= end; p++) indices.push(p - 1);
      const copied = await outDoc.copyPages(srcDoc, indices);
      for (const page of copied) {
        outDoc.addPage(page);
        count++;
      }
    }
    const bytes = await outDoc.save({ useObjectStreams: true });
    onProgress({ percent: 100, message: '¡Listo!' });
    return [
      {
        name: `${cleanBase}_rangos.pdf`,
        bytes,
        pageCount: count,
        size: bytes.byteLength
      }
    ];
  }

  const outputs = [];
  for (let i = 0; i < normalizedRanges.length; i++) {
    const { start, end } = normalizedRanges[i];
    onProgress({
      percent: Math.round((i / normalizedRanges.length) * 90),
      message: `Creando archivo ${i + 1} de ${normalizedRanges.length} (págs. ${start}-${end})...`
    });
    const outDoc = await PDFDocument.create();
    const indices = [];
    for (let p = start; p <= end; p++) indices.push(p - 1);
    const copied = await outDoc.copyPages(srcDoc, indices);
    for (const page of copied) outDoc.addPage(page);

    const bytes = await outDoc.save({ useObjectStreams: true });
    const label = start === end ? `p${start}` : `p${start}-${end}`;
    outputs.push({
      name: `${cleanBase}_${label}.pdf`,
      bytes,
      pageCount: indices.length,
      size: bytes.byteLength
    });
  }

  onProgress({ percent: 100, message: '¡PDF dividido con éxito!' });
  return outputs;
}

/**
 * 2B. SPLIT BY FIXED INTERVAL — Split every `step` pages.
 */
export async function splitPdfFixed(
  sourceBytes,
  step,
  { baseName = 'documento' } = {},
  onProgress = () => {}
) {
  const srcDoc = await loadPdf(sourceBytes);
  const totalPages = srcDoc.getPageCount();
  const safeStep = Math.max(1, Math.min(totalPages, parseInt(step, 10) || 1));

  const ranges = [];
  for (let start = 1; start <= totalPages; start += safeStep) {
    ranges.push({
      start,
      end: Math.min(totalPages, start + safeStep - 1)
    });
  }

  return await splitPdfByRanges(
    sourceBytes,
    ranges,
    { mergeIntoOne: false, baseName },
    onProgress
  );
}

/**
 * 2C. SPLIT ALL PAGES — Every single page becomes an individual PDF.
 */
export async function splitPdfAllPages(
  sourceBytes,
  { baseName = 'documento' } = {},
  onProgress = () => {}
) {
  const srcDoc = await loadPdf(sourceBytes);
  const totalPages = srcDoc.getPageCount();
  const cleanBase = sanitizeFilename(stripExtension(baseName));
  const padWidth = String(totalPages).length;

  const outputs = [];
  for (let p = 1; p <= totalPages; p++) {
    onProgress({
      percent: Math.round(((p - 1) / totalPages) * 92),
      message: `Separando página ${p} de ${totalPages}...`
    });
    const outDoc = await PDFDocument.create();
    const [copied] = await outDoc.copyPages(srcDoc, [p - 1]);
    outDoc.addPage(copied);
    const bytes = await outDoc.save({ useObjectStreams: true });
    outputs.push({
      name: `${cleanBase}_pagina_${String(p).padStart(padWidth, '0')}.pdf`,
      bytes,
      pageCount: 1,
      size: bytes.byteLength
    });
  }

  onProgress({ percent: 100, message: '¡Todas las páginas separadas!' });
  return outputs;
}

/**
 * 3. EXTRACT SPECIFIC PAGES — pageNumbers: 1-indexed array of chosen pages.
 */
export async function extractPages(
  sourceBytes,
  pageNumbers,
  { mergeIntoOne = true, baseName = 'documento' } = {},
  onProgress = () => {}
) {
  if (!pageNumbers || !pageNumbers.length) {
    throw new Error('Selecciona al menos una hoja para extraer.');
  }

  const srcDoc = await loadPdf(sourceBytes);
  const totalPages = srcDoc.getPageCount();
  const validPages = pageNumbers
    .map((n) => parseInt(n, 10))
    .filter((n) => Number.isInteger(n) && n >= 1 && n <= totalPages);

  if (!validPages.length) {
    throw new Error('Ninguna de las páginas seleccionadas es válida.');
  }

  const cleanBase = sanitizeFilename(stripExtension(baseName));

  if (mergeIntoOne) {
    onProgress({ percent: 30, message: `Extrayendo ${validPages.length} hojas...` });
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(
      srcDoc,
      validPages.map((p) => p - 1)
    );
    for (const page of copied) outDoc.addPage(page);

    onProgress({ percent: 85, message: 'Guardando PDF extraído...' });
    const bytes = await outDoc.save({ useObjectStreams: true });
    onProgress({ percent: 100, message: '¡Hojas extraídas con éxito!' });

    return [
      {
        name: `${cleanBase}_extraidas.pdf`,
        bytes,
        pageCount: validPages.length,
        size: bytes.byteLength
      }
    ];
  }

  const padWidth = String(totalPages).length;
  const outputs = [];
  for (let i = 0; i < validPages.length; i++) {
    const p = validPages[i];
    onProgress({
      percent: Math.round((i / validPages.length) * 90),
      message: `Extrayendo hoja ${p} (${i + 1}/${validPages.length})...`
    });
    const outDoc = await PDFDocument.create();
    const [copied] = await outDoc.copyPages(srcDoc, [p - 1]);
    outDoc.addPage(copied);
    const bytes = await outDoc.save({ useObjectStreams: true });
    outputs.push({
      name: `${cleanBase}_hoja_${String(p).padStart(padWidth, '0')}.pdf`,
      bytes,
      pageCount: 1,
      size: bytes.byteLength
    });
  }

  onProgress({ percent: 100, message: '¡Hojas extraídas con éxito!' });
  return outputs;
}

/**
 * 4. ROTATE PAGE & SPECIFIC PAGES — rotationsMap: { [pageNum1Indexed]: deltaDegrees }
 */
export async function rotatePdf(sourceBytes, rotationsMap, onProgress = () => {}) {
  onProgress({ percent: 20, message: 'Cargando documento PDF...' });
  const pdfDoc = await loadPdf(sourceBytes);
  const pages = pdfDoc.getPages();
  let rotatedCount = 0;

  for (let i = 0; i < pages.length; i++) {
    const pageNum = i + 1;
    const delta = rotationsMap[pageNum] || 0;
    if (delta % 360 !== 0) {
      const page = pages[i];
      const existing = page.getRotation().angle || 0;
      const finalAngle = (((existing + delta) % 360) + 360) % 360;
      page.setRotation(degrees(finalAngle));
      rotatedCount++;
    }
  }

  onProgress({ percent: 80, message: 'Aplicando rotaciones y guardando...' });
  const bytes = await pdfDoc.save({ useObjectStreams: true });
  onProgress({ percent: 100, message: '¡Rotación completada!' });

  return {
    bytes,
    pageCount: pages.length,
    rotatedCount,
    size: bytes.byteLength
  };
}

/**
 * Helper: Recompress a JPEG byte buffer using browser Canvas/createImageBitmap (in Electron/browser).
 */
async function recompressJpegInBrowser(jpegBytes, maxDim, quality) {
  if (typeof document === 'undefined' || typeof createImageBitmap === 'undefined') {
    return null;
  }

  const blob = new Blob([jpegBytes], { type: 'image/jpeg' });
  let bitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    return null;
  }

  try {
    let targetW = bitmap.width;
    let targetH = bitmap.height;
    const maxCurrent = Math.max(targetW, targetH);

    if (maxCurrent > maxDim) {
      const ratio = maxDim / maxCurrent;
      targetW = Math.max(1, Math.round(targetW * ratio));
      targetH = Math.max(1, Math.round(targetH * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);

    const outBlob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    canvas.width = 0;
    canvas.height = 0;

    if (!outBlob) return null;
    const outBytes = new Uint8Array(await outBlob.arrayBuffer());
    return { bytes: outBytes, width: targetW, height: targetH };
  } finally {
    bitmap.close();
  }
}

/**
 * 5. COMPRESS PDF
 * Level presets:
 *  - 'low':         High quality, subtle optimization (preserves text/vectors, JPEG q=0.84, max 2200px)
 *  - 'recommended': Balanced quality & savings (preserves text/vectors, JPEG q=0.66, max 1500px)
 *  - 'extreme':     Maximum reduction (JPEG q=0.45, max 1050px, optional deep rasterization)
 */
const COMPRESS_PRESETS = {
  low: {
    maxDim: 2200,
    jpegQuality: 0.84,
    rasterScale: 1.75,
    rasterQuality: 0.82
  },
  recommended: {
    maxDim: 1500,
    jpegQuality: 0.66,
    rasterScale: 1.4,
    rasterQuality: 0.68
  },
  extreme: {
    maxDim: 1050,
    jpegQuality: 0.45,
    rasterScale: 1.05,
    rasterQuality: 0.5
  }
};

export async function compressPdf(
  sourceBytes,
  { level = 'recommended', deepRasterize = false, viewerLoader = null } = {},
  onProgress = () => {}
) {
  const preset = COMPRESS_PRESETS[level] || COMPRESS_PRESETS.recommended;
  const originalSize = sourceBytes.byteLength;

  onProgress({ percent: 10, message: 'Analizando estructura e imágenes del PDF...' });

  // Pass 1: Structural optimization + In-place JPEG XObject recompression (keeps text 100% crisp & selectable)
  const pdfDoc = await loadPdf(sourceBytes);

  // Strip non-essential metadata bloat
  try {
    pdfDoc.setProducer('MiPDF');
    pdfDoc.setCreator('');
    pdfDoc.setKeywords([]);
  } catch {
    // Ignore metadata issues
  }

  let optimizedImages = 0;
  const indirectObjects = pdfDoc.context.enumerateIndirectObjects();
  const imageTargets = [];

  for (const [ref, obj] of indirectObjects) {
    if (!(obj instanceof PDFRawStream)) continue;
    const dict = obj.dict;
    const subtype = dict.get(PDFName.of('Subtype'));
    if (subtype !== PDFName.of('Image')) continue;

    // Skip images with alpha masks or transparency masks to prevent visual artifacts
    if (
      dict.get(PDFName.of('SMask')) ||
      dict.get(PDFName.of('Mask')) ||
      dict.get(PDFName.of('ImageMask'))
    ) {
      continue;
    }

    const filter = dict.get(PDFName.of('Filter'));
    const isJpeg = filter === PDFName.of('DCTDecode');
    // Only recompress JPEG streams larger than 18 KB
    if (isJpeg && obj.contents && obj.contents.byteLength > 18 * 1024) {
      imageTargets.push({ ref, obj, dict });
    }
  }

  for (let i = 0; i < imageTargets.length; i++) {
    const { ref, obj, dict } = imageTargets[i];
    onProgress({
      percent: 15 + Math.round(((i + 1) / Math.max(1, imageTargets.length)) * 45),
      message: `Optimizando imagen ${i + 1} de ${imageTargets.length}...`
    });

    const res = await recompressJpegInBrowser(
      obj.contents,
      preset.maxDim,
      preset.jpegQuality
    );

    if (res && res.bytes.byteLength < obj.contents.byteLength * 0.95) {
      dict.set(PDFName.of('Width'), PDFNumber.of(res.width));
      dict.set(PDFName.of('Height'), PDFNumber.of(res.height));
      dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
      dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
      dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
      dict.set(PDFName.of('Length'), PDFNumber.of(res.bytes.byteLength));
      dict.delete(PDFName.of('DecodeParms'));

      const newStream = PDFRawStream.of(dict, res.bytes);
      pdfDoc.context.assign(ref, newStream);
      optimizedImages++;
    }
  }

  onProgress({ percent: 68, message: 'Reempaquetando flujos de objetos...' });

  // Copy into a clean document to drop orphaned / unused objects from PDF history!
  const cleanDoc = await PDFDocument.create();
  const copiedPages = await cleanDoc.copyPages(pdfDoc, pdfDoc.getPageIndices());
  for (const page of copiedPages) cleanDoc.addPage(page);
  cleanDoc.setProducer('MiPDF');

  const structuralBytes = await cleanDoc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 100
  });

  let bestBytes = structuralBytes;
  let methodUsed = optimizedImages > 0 ? 'imagenes-y-estructura' : 'estructura';

  // Pass 2: Optional Deep Rasterization (when explicitly enabled by user for maximum compression)
  if (deepRasterize && typeof viewerLoader === 'function') {
    onProgress({ percent: 72, message: 'Aplicando compresión profunda por página...' });
    const viewer = await viewerLoader(sourceBytes);
    try {
      const rasterDoc = await PDFDocument.create();
      const total = viewer.numPages;

      for (let p = 1; p <= total; p++) {
        onProgress({
          percent: 72 + Math.round(((p - 1) / total) * 24),
          message: `Optimizando página ${p} de ${total} (modo profundo)...`
        });
        const { jpegBytes, widthPt, heightPt } = await viewer.renderPageToJpegBytes(
          p,
          preset.rasterScale,
          preset.rasterQuality
        );
        const embedded = await rasterDoc.embedJpg(jpegBytes);
        const page = rasterDoc.addPage([widthPt, heightPt]);
        page.drawImage(embedded, {
          x: 0,
          y: 0,
          width: widthPt,
          height: heightPt
        });
      }

      const rasterBytes = await rasterDoc.save({ useObjectStreams: true });
      if (rasterBytes.byteLength < bestBytes.byteLength) {
        bestBytes = rasterBytes;
        methodUsed = 'profunda';
      }
    } finally {
      viewer.destroy();
    }
  }

  // Never return a larger file than the original
  let keptOriginal = false;
  if (bestBytes.byteLength >= originalSize) {
    bestBytes = sourceBytes;
    keptOriginal = true;
  }

  const finalSize = bestBytes.byteLength;
  const savedBytes = Math.max(0, originalSize - finalSize);
  const savedPercent = originalSize > 0 ? Math.round((savedBytes / originalSize) * 100) : 0;

  onProgress({ percent: 100, message: '¡Compresión completada!' });

  return {
    bytes: bestBytes,
    originalSize,
    finalSize,
    savedBytes,
    savedPercent,
    optimizedImages,
    methodUsed,
    keptOriginal,
    pageCount: pdfDoc.getPageCount()
  };
}

/**
 * Bundle multiple generated PDF files into a single ZIP archive.
 */
export async function packageAsZip(files, onProgress = () => {}) {
  const zip = new JSZip();
  for (const file of files) {
    zip.file(file.name, file.bytes);
  }
  const bytes = await zip.generateAsync(
    {
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 }
    },
    (meta) => {
      onProgress({
        percent: Math.round(meta.percent),
        message: 'Empaquetando archivo ZIP...'
      });
    }
  );
  return bytes;
}
