import * as pdfjsLib from 'pdfjs-dist';
import pdfjsWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsWorkerUrl;

/**
 * Wrapper around a loaded PDF.js document with lazy thumbnail rendering
 * and automatic concurrency control so large PDFs remain snappy.
 */
export class PdfDocumentViewer {
  constructor(pdfDoc) {
    this.pdfDoc = pdfDoc;
    this.numPages = pdfDoc.numPages;
    this.thumbCache = new Map();
    this.pageMetaCache = new Map();
    this.queue = [];
    this.activeCount = 0;
    this.maxConcurrent = 3;
    this.destroyed = false;
  }

  static async load(bytes) {
    // Pass a copy because PDF.js transfers the ArrayBuffer to its Web Worker
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const loadingTask = pdfjsLib.getDocument({
      data: copy,
      useSystemFonts: true,
      disableFontFace: false
    });
    const pdfDoc = await loadingTask.promise;
    return new PdfDocumentViewer(pdfDoc);
  }

  async getPageInfo(pageNum) {
    if (this.pageMetaCache.has(pageNum)) {
      return this.pageMetaCache.get(pageNum);
    }
    const page = await this.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1 });
    const info = {
      width: viewport.width,
      height: viewport.height,
      rotation: page.rotate || 0,
      isLandscape: viewport.width > viewport.height
    };
    this.pageMetaCache.set(pageNum, info);
    return info;
  }

  /**
   * Render a page thumbnail onto a canvas or return cached DataURL.
   */
  renderThumbnail(pageNum, maxWidth = 220) {
    const cacheKey = `${pageNum}@${maxWidth}`;
    if (this.thumbCache.has(cacheKey)) {
      return Promise.resolve(this.thumbCache.get(cacheKey));
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ pageNum, maxWidth, cacheKey, resolve, reject });
      this._drainQueue();
    });
  }

  _drainQueue() {
    if (this.destroyed) return;
    while (this.activeCount < this.maxConcurrent && this.queue.length > 0) {
      const task = this.queue.shift();
      this.activeCount++;
      this._renderTask(task)
        .then((result) => {
          this.thumbCache.set(task.cacheKey, result);
          task.resolve(result);
        })
        .catch((err) => task.reject(err))
        .finally(() => {
          this.activeCount--;
          this._drainQueue();
        });
    }
  }

  async _renderTask({ pageNum, maxWidth }) {
    if (this.destroyed) throw new Error('Viewer destroyed');
    const page = await this.pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (maxWidth / Math.max(baseViewport.width, 1)) * dpr;
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    const result = {
      dataUrl,
      width: baseViewport.width,
      height: baseViewport.height,
      isLandscape: baseViewport.width > baseViewport.height
    };
    this.pageMetaCache.set(pageNum, {
      width: baseViewport.width,
      height: baseViewport.height,
      rotation: page.rotate || 0,
      isLandscape: baseViewport.width > baseViewport.height
    });
    // Release canvas memory
    canvas.width = 0;
    canvas.height = 0;
    return result;
  }

  /**
   * Render a page at specific scale to JPEG bytes (used for optional deep rasterization compression).
   */
  async renderPageToJpegBytes(pageNum, scale = 1.5, quality = 0.72) {
    const page = await this.pdfDoc.getPage(pageNum);
    const baseViewport = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport }).promise;

    const blob = await new Promise((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/jpeg', quality)
    );
    const buf = await blob.arrayBuffer();
    canvas.width = 0;
    canvas.height = 0;

    return {
      jpegBytes: new Uint8Array(buf),
      widthPt: baseViewport.width,
      heightPt: baseViewport.height
    };
  }

  destroy() {
    this.destroyed = true;
    this.queue = [];
    this.thumbCache.clear();
    this.pageMetaCache.clear();
    if (this.pdfDoc) {
      this.pdfDoc.destroy().catch(() => {});
      this.pdfDoc = null;
    }
  }
}

/**
 * Convenience helper to render just the first page thumbnail & page count of a PDF (great for Merge/Compress cards).
 */
export async function getPdfSummary(bytes, maxWidth = 180) {
  const viewer = await PdfDocumentViewer.load(bytes);
  try {
    const pageCount = viewer.numPages;
    const firstThumb = await viewer.renderThumbnail(1, maxWidth);
    return {
      pageCount,
      thumbnail: firstThumb.dataUrl,
      width: firstThumb.width,
      height: firstThumb.height
    };
  } finally {
    viewer.destroy();
  }
}
