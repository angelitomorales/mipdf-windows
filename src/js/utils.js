/**
 * Utility helpers for MiPDF: file formatting, page range parsing/serialization,
 * filename helpers, and Electron/browser file I/O abstraction.
 */

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIdx = 0;
  while (value >= 1024 && unitIdx < units.length - 1) {
    value /= 1024;
    unitIdx++;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIdx]}`;
}

export function stripExtension(filename) {
  return filename.replace(/\.pdf$/i, '');
}

export function sanitizeFilename(name) {
  return name.replace(/[<>:"/\\|?*]+/g, '_').trim() || 'documento';
}

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

/**
 * Parse a human page specification string like "1, 3, 5-8, 12" into sorted unique 1-indexed page numbers.
 * Returns { pages: number[], invalidTokens: string[] }
 */
export function parsePageExpression(expr, maxPage) {
  const pages = new Set();
  const invalidTokens = [];
  if (!expr || !expr.trim()) {
    return { pages: [], invalidTokens: [] };
  }

  const tokens = expr
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    const rangeMatch = token.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      let a = parseInt(rangeMatch[1], 10);
      let b = parseInt(rangeMatch[2], 10);
      if (a < 1 || b < 1 || a > maxPage || b > maxPage) {
        invalidTokens.push(token);
        continue;
      }
      if (a > b) [a, b] = [b, a];
      for (let p = a; p <= b; p++) pages.add(p);
    } else if (/^\d+$/.test(token)) {
      const p = parseInt(token, 10);
      if (p < 1 || p > maxPage) {
        invalidTokens.push(token);
      } else {
        pages.add(p);
      }
    } else {
      invalidTokens.push(token);
    }
  }

  return {
    pages: Array.from(pages).sort((a, b) => a - b),
    invalidTokens
  };
}

/**
 * Convert a sorted array or Set of 1-indexed page numbers into compact notation like "1, 3, 5-8, 12".
 */
export function formatPageExpression(pagesIterable) {
  const sorted = Array.from(new Set(pagesIterable))
    .filter((n) => Number.isInteger(n) && n >= 1)
    .sort((a, b) => a - b);

  if (!sorted.length) return '';

  const parts = [];
  let start = sorted[0];
  let prev = sorted[0];

  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    if (cur === prev + 1) {
      prev = cur;
    } else {
      parts.push(start === prev ? `${start}` : `${start}-${prev}`);
      start = cur;
      prev = cur;
    }
  }
  parts.push(start === prev ? `${start}` : `${start}-${prev}`);
  return parts.join(', ');
}

/**
 * Open PDF files using Electron native dialog (or browser <input type="file"> fallback).
 */
export async function pickPdfFiles({ multiple = true } = {}) {
  if (window.electronAPI?.isElectron) {
    return await window.electronAPI.openPdfFiles({ multiple });
  }

  return new Promise((resolve) => {
    const input = document.getElementById('fallback-pdf-input') || document.createElement('input');
    input.type = 'file';
    input.accept = '.pdf,application/pdf';
    input.multiple = multiple;
    input.value = '';
    if (!input.isConnected) {
      input.className = 'sr-only-input';
      document.body.appendChild(input);
    }

    const onChange = async () => {
      cleanup();
      const fileList = Array.from(input.files || []);
      const results = await readDomFiles(fileList);
      resolve(results);
    };

    const onCancel = () => {
      cleanup();
      resolve([]);
    };

    const cleanup = () => {
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
    };

    input.addEventListener('change', onChange, { once: true });
    input.addEventListener('cancel', onCancel, { once: true });
    input.click();
  });
}

/**
 * Read File objects (from drag-and-drop or <input type="file">) into uniform PDF descriptors.
 */
export async function readDomFiles(fileList) {
  const results = [];
  for (const file of fileList) {
    const isPdf =
      file.type === 'application/pdf' ||
      file.name.toLowerCase().endsWith('.pdf');
    if (!isPdf) continue;
    const buffer = await file.arrayBuffer();
    results.push({
      name: file.name,
      path: file.path || null,
      size: file.size,
      bytes: new Uint8Array(buffer)
    });
  }
  return results;
}

/**
 * Save a single file (PDF or ZIP) via Electron native Save dialog or browser download fallback.
 */
export async function saveSingleFile({ defaultName, bytes, fileType = 'pdf' }) {
  if (window.electronAPI?.isElectron) {
    return await window.electronAPI.saveFile({ defaultName, bytes, fileType });
  }

  const mime = fileType === 'zip' ? 'application/zip' : 'application/pdf';
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { canceled: false, filePath: null, browserDownloaded: true, size: bytes.byteLength };
}

/**
 * Save multiple PDFs into a user-chosen folder (Electron) or ZIP fallback (browser).
 */
export async function saveMultiplePdfs(files) {
  if (window.electronAPI?.isElectron) {
    return await window.electronAPI.saveMultipleFiles({ files });
  }
  return { canceled: false, browserFallbackNeeded: true };
}

export async function openSavedPath(filePath) {
  if (window.electronAPI?.isElectron && filePath) {
    return await window.electronAPI.openPath(filePath);
  }
}

export async function revealSavedPath(filePath) {
  if (window.electronAPI?.isElectron && filePath) {
    return await window.electronAPI.showInFolder(filePath);
  }
}
