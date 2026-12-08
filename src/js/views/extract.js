import { ICONS } from '../icons.js';
import { PdfDocumentViewer } from '../pdf-viewer.js';
import { extractPages, packageAsZip } from '../pdf-engine.js';
import {
  formatBytes,
  formatPageExpression,
  openSavedPath,
  parsePageExpression,
  pickPdfFiles,
  revealSavedPath,
  sanitizeFilename,
  saveMultiplePdfs,
  saveSingleFile,
  stripExtension
} from '../utils.js';

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function mountExtractView(container, app, options = {}) {
  const state = {
    file: null,
    viewer: null,
    numPages: 0,
    selected: new Set(),
    lastClickedPage: null,
    mergeIntoOne: true,
    exportMode: 'folder', // 'folder' | 'zip'
    outputName: '',
    exprError: '',
    lastResult: null
  };

  let observer = null;
  let destroyed = false;

  function cleanupViewer() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    if (state.viewer) {
      state.viewer.destroy();
      state.viewer = null;
    }
  }

  async function loadFile(rawFile) {
    if (!rawFile) return;
    cleanupViewer();
    state.lastResult = null;
    state.selected.clear();
    state.lastClickedPage = null;
    state.exprError = '';
    app.showProgress('Cargando PDF...', `Leyendo "${rawFile.name}"`);

    try {
      const viewer = await PdfDocumentViewer.load(rawFile.bytes);
      if (destroyed) {
        viewer.destroy();
        return;
      }
      state.file = rawFile;
      state.viewer = viewer;
      state.numPages = viewer.numPages;
      state.outputName = `${sanitizeFilename(stripExtension(rawFile.name))}_extraidas.pdf`;
      app.hideProgress();
      render();
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast('No se pudo abrir el archivo PDF.', 'error');
    }
  }

  async function handlePick() {
    const files = await pickPdfFiles({ multiple: false });
    if (files.length) await loadFile(files[0]);
  }

  function syncSelectionUI({ updateInput = true } = {}) {
    container.querySelectorAll('.page-card[data-page]').forEach((card) => {
      const p = parseInt(card.dataset.page, 10);
      card.classList.toggle('selected', state.selected.has(p));
    });

    if (updateInput) {
      const input = container.querySelector('#extract-expr-input');
      if (input) input.value = formatPageExpression(state.selected);
    }

    const countEl = container.querySelector('#extract-selected-count');
    if (countEl) countEl.textContent = `${state.selected.size} de ${state.numPages}`;

    const errEl = container.querySelector('#extract-expr-error');
    if (errEl) {
      errEl.textContent = state.exprError;
      errEl.classList.toggle('hidden', !state.exprError);
    }

    const btn = container.querySelector('#btn-run-extract');
    if (btn) {
      const count = state.selected.size;
      btn.disabled = count === 0;
      btn.innerHTML = `${ICONS.extract} Extraer ${count} ${count === 1 ? 'hoja' : 'hojas'}`;
    }
  }

  function togglePage(pageNum, shiftKey) {
    state.exprError = '';
    state.lastResult = null;

    if (shiftKey && state.lastClickedPage !== null) {
      const start = Math.min(state.lastClickedPage, pageNum);
      const end = Math.max(state.lastClickedPage, pageNum);
      const shouldSelect = !state.selected.has(pageNum);
      for (let p = start; p <= end; p++) {
        if (shouldSelect) state.selected.add(p);
        else state.selected.delete(p);
      }
    } else {
      if (state.selected.has(pageNum)) state.selected.delete(pageNum);
      else state.selected.add(pageNum);
    }

    state.lastClickedPage = pageNum;
    syncSelectionUI({ updateInput: true });
  }

  async function handleExtract() {
    const sorted = Array.from(state.selected).sort((a, b) => a - b);
    if (!sorted.length) {
      app.toast('Selecciona al menos una hoja para extraer.', 'error');
      return;
    }

    try {
      app.showProgress('Extrayendo hojas...', `Procesando ${sorted.length} páginas...`);
      const outputs = await extractPages(
        state.file.bytes,
        sorted,
        { mergeIntoOne: state.mergeIntoOne, baseName: state.file.name },
        (p) => app.updateProgress(p.percent, p.message)
      );

      if (outputs.length === 1) {
        app.hideProgress();
        let outName = sanitizeFilename(state.outputName || outputs[0].name);
        if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';

        const saved = await saveSingleFile({
          defaultName: outName,
          bytes: outputs[0].bytes,
          fileType: 'pdf'
        });
        if (saved.canceled) return;

        state.lastResult = {
          type: 'single',
          filePath: saved.filePath,
          detail: `${outName} · ${outputs[0].pageCount} ${outputs[0].pageCount === 1 ? 'hoja' : 'hojas'} · ${formatBytes(outputs[0].size)}`
        };
        app.toast(`Se extrajeron ${outputs[0].pageCount} hojas correctamente.`, 'success');
        renderSidebarResult();
        return;
      }

      const wantZip = state.exportMode === 'zip' || !window.electronAPI?.isElectron;
      const cleanBase = sanitizeFilename(stripExtension(state.file.name));

      if (wantZip) {
        app.updateProgress(92, 'Empaquetando ZIP...');
        const zipBytes = await packageAsZip(outputs);
        app.hideProgress();
        const zipName = `${cleanBase}_hojas_extraidas.zip`;
        const saved = await saveSingleFile({
          defaultName: zipName,
          bytes: zipBytes,
          fileType: 'zip'
        });
        if (saved.canceled) return;
        state.lastResult = {
          type: 'zip',
          filePath: saved.filePath,
          detail: `${zipName} (${outputs.length} PDF · ${formatBytes(zipBytes.byteLength)})`
        };
        app.toast(`${outputs.length} hojas guardadas en ZIP.`, 'success');
        renderSidebarResult();
      } else {
        app.hideProgress();
        const saved = await saveMultiplePdfs(outputs);
        if (saved.canceled) return;
        state.lastResult = {
          type: 'folder',
          filePath: saved.savedPaths?.[0] || saved.folderPath,
          detail: `${saved.count} PDF individuales guardados en "${saved.folderPath}"`
        };
        app.toast(`${saved.count} hojas guardadas en la carpeta.`, 'success');
        renderSidebarResult();
      }
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast(err.message || 'Error al extraer las hojas.', 'error');
    }
  }

  function renderSidebarResult() {
    const slot = container.querySelector('#extract-result-slot');
    if (!slot) return;
    if (!state.lastResult) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="result-banner">
        <div class="result-banner-head">
          ${ICONS.check}
          <span>Extracción completada</span>
        </div>
        <div class="result-banner-detail">${esc(state.lastResult.detail)}</div>
        ${
          state.lastResult.filePath
            ? `
          <div class="result-banner-actions">
            ${
              state.lastResult.type === 'single'
                ? `<button class="btn btn-secondary btn-sm" type="button" id="btn-extract-open">${ICONS.external} Abrir PDF</button>`
                : ''
            }
            <button class="btn btn-ghost btn-sm" type="button" id="btn-extract-reveal">
              ${ICONS.folder} Ver en carpeta
            </button>
          </div>
        `
            : ''
        }
      </div>
    `;
    const openBtn = slot.querySelector('#btn-extract-open');
    if (openBtn) openBtn.addEventListener('click', () => openSavedPath(state.lastResult.filePath));
    const revBtn = slot.querySelector('#btn-extract-reveal');
    if (revBtn) revBtn.addEventListener('click', () => revealSavedPath(state.lastResult.filePath));
  }

  function setupLazyThumbnails() {
    if (observer) observer.disconnect();
    const cards = container.querySelectorAll('.page-card[data-page]');
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const card = entry.target;
          observer.unobserve(card);
          const pageNum = parseInt(card.dataset.page, 10);
          state.viewer
            ?.renderThumbnail(pageNum, 200)
            .then(({ dataUrl }) => {
              if (destroyed) return;
              const frame = card.querySelector('.thumb-frame');
              if (frame) {
                frame.innerHTML = `<img class="thumb-img" src="${dataUrl}" alt="Hoja ${pageNum}" draggable="false" />`;
              }
            })
            .catch(() => {});
        }
      },
      { root: container.querySelector('.canvas-scroll'), rootMargin: '240px' }
    );
    cards.forEach((c) => observer.observe(c));
  }

  function updateOutputModeVisibility() {
    const singleGroup = container.querySelector('#extract-single-name-group');
    const multiGroup = container.querySelector('#extract-multi-export-group');
    if (singleGroup) singleGroup.classList.toggle('hidden', !state.mergeIntoOne);
    if (multiGroup) multiGroup.classList.toggle('hidden', state.mergeIntoOne);
  }

  function render() {
    if (!state.file) {
      container.innerHTML = `
        <section class="dropzone-stage">
          <div class="dropzone-card">
            <div class="dropzone-icon" style="background: var(--accent-extract-bg); color: var(--accent-extract);">
              ${ICONS.extract}
            </div>
            <h1 class="dropzone-title">Extraer hojas específicas</h1>
            <p class="dropzone-desc">
              Haz clic directamente en las hojas que necesitas o escribe números y rangos (como 1, 4, 7-10) para crear un PDF nuevo.
            </p>
            <button class="btn btn-primary btn-lg" type="button" id="btn-extract-select">
              ${ICONS.upload}
              Seleccionar archivo PDF
            </button>
            <span class="dropzone-hint">o arrastra y suelta un PDF aquí</span>
          </div>
        </section>
      `;
      container.querySelector('#btn-extract-select').addEventListener('click', handlePick);
      return;
    }

    const pagesHtml = Array.from({ length: state.numPages }, (_, i) => {
      const p = i + 1;
      const isSel = state.selected.has(p);
      return `
        <article class="page-card ${isSel ? 'selected' : ''}" data-page="${p}">
          <span class="page-select-badge" aria-hidden="true">${ICONS.check}</span>
          <div class="thumb-frame">
            <div class="thumb-skeleton"></div>
          </div>
          <div class="page-footer">
            <span class="page-num">Hoja ${p}</span>
          </div>
        </article>
      `;
    }).join('');

    container.innerHTML = `
      <section class="workspace">
        <div class="workspace-canvas">
          <div class="canvas-toolbar">
            <div class="canvas-toolbar-left">
              <span class="file-pill">
                <span class="file-pill-name" title="${esc(state.file.name)}">${esc(state.file.name)}</span>
                <span class="file-pill-meta">· ${state.numPages} hojas · Clic (o Shift+clic) para seleccionar</span>
              </span>
            </div>
            <div class="canvas-toolbar-right">
              <button class="btn btn-secondary btn-sm" type="button" id="btn-extract-change">
                Cambiar PDF
              </button>
            </div>
          </div>

          <div class="canvas-scroll">
            <div class="page-grid">${pagesHtml}</div>
          </div>
        </div>

        <aside class="workspace-sidebar">
          <div class="sidebar-header">
            <h2 class="sidebar-title">Extraer hojas</h2>
            <p class="sidebar-sub">Seleccionadas: <strong id="extract-selected-count">${state.selected.size} de ${state.numPages}</strong></p>
          </div>

          <div class="sidebar-body">
            <div class="field-group">
              <label class="field-label" for="extract-expr-input">Hojas específicas</label>
              <input
                type="text"
                id="extract-expr-input"
                class="text-input"
                value="${esc(formatPageExpression(state.selected))}"
                placeholder="Ej. 1, 3, 5-8, 12"
              />
              <span class="field-hint">Sincronizado en vivo con las miniaturas.</span>
              <span class="field-error hidden" id="extract-expr-error"></span>
            </div>

            <div class="field-group">
              <span class="field-label">Selección rápida</span>
              <div class="chip-row">
                <button class="chip-btn" type="button" data-quick="all">Todas</button>
                <button class="chip-btn" type="button" data-quick="odd">Impares</button>
                <button class="chip-btn" type="button" data-quick="even">Pares</button>
                <button class="chip-btn" type="button" data-quick="invert">Invertir</button>
                <button class="chip-btn" type="button" data-quick="none">Limpiar</button>
              </div>
            </div>

            <div class="field-group">
              <span class="field-label">Modo de salida</span>
              <div class="option-stack">
                <button type="button" class="option-card ${state.mergeIntoOne ? 'selected' : ''}" data-outmode="single">
                  <div class="option-card-header">
                    <span class="option-card-title">Unir en un solo PDF</span>
                    <span class="option-card-badge">1 PDF</span>
                  </div>
                  <span class="option-card-desc">Combina las hojas seleccionadas en un documento nuevo.</span>
                </button>
                <button type="button" class="option-card ${!state.mergeIntoOne ? 'selected' : ''}" data-outmode="separate">
                  <div class="option-card-header">
                    <span class="option-card-title">Hojas por separado</span>
                    <span class="option-card-badge">Varios PDF</span>
                  </div>
                  <span class="option-card-desc">Guarda cada hoja elegida como un archivo PDF independiente.</span>
                </button>
              </div>
            </div>

            <div class="field-group ${state.mergeIntoOne ? '' : 'hidden'}" id="extract-single-name-group">
              <label class="field-label" for="extract-output-name">Nombre del archivo</label>
              <input
                type="text"
                id="extract-output-name"
                class="text-input"
                value="${esc(state.outputName)}"
              />
            </div>

            <div class="field-group ${state.mergeIntoOne ? 'hidden' : ''}" id="extract-multi-export-group">
              <span class="field-label">Guardar varios PDF como</span>
              <div class="segmented">
                <button type="button" class="segmented-btn ${state.exportMode === 'folder' ? 'active' : ''}" data-multiexp="folder">En carpeta</button>
                <button type="button" class="segmented-btn ${state.exportMode === 'zip' ? 'active' : ''}" data-multiexp="zip">Archivo ZIP</button>
              </div>
            </div>

            <div id="extract-result-slot"></div>
          </div>

          <div class="sidebar-footer">
            <button class="btn btn-primary btn-lg btn-block" type="button" id="btn-run-extract" ${state.selected.size === 0 ? 'disabled' : ''}>
              ${ICONS.extract}
              Extraer ${state.selected.size} ${state.selected.size === 1 ? 'hoja' : 'hojas'}
            </button>
          </div>
        </aside>
      </section>
    `;

    // Bind events
    container.querySelector('#btn-extract-change').addEventListener('click', handlePick);

    container.querySelectorAll('.page-card[data-page]').forEach((card) => {
      card.addEventListener('click', (e) => {
        const pageNum = parseInt(card.dataset.page, 10);
        togglePage(pageNum, e.shiftKey);
      });
    });

    const exprInput = container.querySelector('#extract-expr-input');
    exprInput.addEventListener('input', () => {
      const { pages, invalidTokens } = parsePageExpression(exprInput.value, state.numPages);
      state.selected = new Set(pages);
      state.exprError = invalidTokens.length
        ? `Fuera de rango o inválido (1–${state.numPages}): ${invalidTokens.join(', ')}`
        : '';
      state.lastResult = null;
      syncSelectionUI({ updateInput: false });
    });

    container.querySelectorAll('[data-quick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.quick;
        state.exprError = '';
        state.lastResult = null;
        if (mode === 'all') {
          state.selected = new Set(Array.from({ length: state.numPages }, (_, i) => i + 1));
        } else if (mode === 'none') {
          state.selected.clear();
        } else if (mode === 'odd') {
          state.selected = new Set(
            Array.from({ length: state.numPages }, (_, i) => i + 1).filter((p) => p % 2 === 1)
          );
        } else if (mode === 'even') {
          state.selected = new Set(
            Array.from({ length: state.numPages }, (_, i) => i + 1).filter((p) => p % 2 === 0)
          );
        } else if (mode === 'invert') {
          const next = new Set();
          for (let p = 1; p <= state.numPages; p++) {
            if (!state.selected.has(p)) next.add(p);
          }
          state.selected = next;
        }
        syncSelectionUI({ updateInput: true });
      });
    });

    container.querySelectorAll('[data-outmode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mergeIntoOne = btn.dataset.outmode === 'single';
        container.querySelectorAll('[data-outmode]').forEach((b) =>
          b.classList.toggle('selected', (b.dataset.outmode === 'single') === state.mergeIntoOne)
        );
        updateOutputModeVisibility();
      });
    });

    container.querySelectorAll('[data-multiexp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exportMode = btn.dataset.multiexp;
        container.querySelectorAll('[data-multiexp]').forEach((b) =>
          b.classList.toggle('active', b.dataset.multiexp === state.exportMode)
        );
      });
    });

    const outNameInput = container.querySelector('#extract-output-name');
    outNameInput.addEventListener('input', () => {
      state.outputName = outNameInput.value;
    });

    container.querySelector('#btn-run-extract').addEventListener('click', handleExtract);

    renderSidebarResult();
    setupLazyThumbnails();
  }

  render();

  if (options.initialFiles?.length) {
    loadFile(options.initialFiles[0]);
  }

  return {
    onFilesDropped(files) {
      if (files.length) loadFile(files[0]);
    },
    destroy() {
      destroyed = true;
      cleanupViewer();
    }
  };
}
