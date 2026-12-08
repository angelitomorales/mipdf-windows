import { ICONS } from '../icons.js';
import { PdfDocumentViewer } from '../pdf-viewer.js';
import { rotatePdf } from '../pdf-engine.js';
import {
  formatBytes,
  formatPageExpression,
  openSavedPath,
  parsePageExpression,
  pickPdfFiles,
  revealSavedPath,
  sanitizeFilename,
  saveSingleFile,
  stripExtension
} from '../utils.js';

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function normAngle(deg) {
  return ((deg % 360) + 360) % 360;
}

function formatRotationBadge(deg) {
  const n = normAngle(deg);
  if (n === 90) return '+90°';
  if (n === 180) return '180°';
  if (n === 270) return '−90°';
  return '';
}

export function mountRotateView(container, app, options = {}) {
  const state = {
    file: null,
    viewer: null,
    numPages: 0,
    rotations: {}, // { [pageNum1Indexed]: visualDeg } (unbounded for smooth CSS spin, normalized on save)
    selected: new Set(),
    lastClickedPage: null,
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
    state.rotations = {};
    state.selected.clear();
    state.lastClickedPage = null;
    state.exprError = '';
    state.lastResult = null;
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
      state.outputName = `${sanitizeFilename(stripExtension(rawFile.name))}_rotado.pdf`;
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

  function getModifiedCount() {
    let count = 0;
    for (let p = 1; p <= state.numPages; p++) {
      if (normAngle(state.rotations[p] || 0) !== 0) count++;
    }
    return count;
  }

  function applyRotationToPages(pageList, deltaDeg) {
    state.lastResult = null;
    for (const p of pageList) {
      if (deltaDeg === null) {
        state.rotations[p] = 0;
      } else {
        state.rotations[p] = (state.rotations[p] || 0) + deltaDeg;
      }
      updatePageCardRotation(p);
    }
    updateSidebarStats();
  }

  function updatePageCardRotation(pageNum) {
    const card = container.querySelector(`.page-card[data-page="${pageNum}"]`);
    if (!card) return;
    const rawDeg = state.rotations[pageNum] || 0;
    const norm = normAngle(rawDeg);
    const img = card.querySelector('.thumb-img');
    if (img) {
      const isQuarter = norm === 90 || norm === 270;
      img.style.transform = `rotate(${rawDeg}deg)${isQuarter ? ' scale(0.76)' : ''}`;
    }

    let badge = card.querySelector('.page-rot-badge');
    const label = formatRotationBadge(rawDeg);
    if (label) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'page-rot-badge';
        card.prepend(badge);
      }
      badge.textContent = label;
    } else if (badge) {
      badge.remove();
    }
  }

  function updateSidebarStats({ updateInput = false } = {}) {
    const modCount = getModifiedCount();
    const selCount = state.selected.size;

    const scopeEl = container.querySelector('#rotate-scope-label');
    if (scopeEl) {
      scopeEl.textContent =
        selCount > 0
          ? `Aplicando a ${selCount} ${selCount === 1 ? 'hoja seleccionada' : 'hojas seleccionadas'}`
          : `Aplicando a todas las hojas (${state.numPages})`;
    }

    const modEl = container.querySelector('#rotate-modified-count');
    if (modEl) {
      modEl.textContent =
        modCount > 0
          ? `${modCount} ${modCount === 1 ? 'hoja modificada' : 'hojas modificadas'}`
          : 'Sin cambios aún';
    }

    const runBtn = container.querySelector('#btn-run-rotate');
    if (runBtn) {
      runBtn.disabled = modCount === 0;
    }

    if (updateInput) {
      const exprInput = container.querySelector('#rotate-expr-input');
      if (exprInput) exprInput.value = formatPageExpression(state.selected);
    }

    const errEl = container.querySelector('#rotate-expr-error');
    if (errEl) {
      errEl.textContent = state.exprError;
      errEl.classList.toggle('hidden', !state.exprError);
    }

    container.querySelectorAll('.page-card[data-page]').forEach((card) => {
      const p = parseInt(card.dataset.page, 10);
      card.classList.toggle('selected', state.selected.has(p));
    });
  }

  function getTargetPages() {
    if (state.selected.size > 0) {
      return Array.from(state.selected).sort((a, b) => a - b);
    }
    return Array.from({ length: state.numPages }, (_, i) => i + 1);
  }

  function togglePageSelection(pageNum, shiftKey) {
    state.exprError = '';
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
    updateSidebarStats({ updateInput: true });
  }

  async function selectByOrientation(wantLandscape) {
    if (!state.viewer) return;
    const matches = new Set();
    for (let p = 1; p <= state.numPages; p++) {
      const info = await state.viewer.getPageInfo(p);
      if (info.isLandscape === wantLandscape) matches.add(p);
    }
    state.selected = matches;
    state.exprError = '';
    updateSidebarStats({ updateInput: true });
    if (!matches.size) {
      app.toast(
        wantLandscape ? 'No se encontraron hojas horizontales.' : 'No se encontraron hojas verticales.',
        'info'
      );
    }
  }

  async function handleSaveRotated() {
    const modCount = getModifiedCount();
    if (modCount === 0) {
      app.toast('Rota al menos una hoja antes de guardar.', 'info');
      return;
    }

    const normalizedMap = {};
    for (let p = 1; p <= state.numPages; p++) {
      const n = normAngle(state.rotations[p] || 0);
      if (n !== 0) normalizedMap[p] = n;
    }

    try {
      app.showProgress('Rotando páginas...', 'Aplicando giros al documento...');
      const res = await rotatePdf(state.file.bytes, normalizedMap, (p) =>
        app.updateProgress(p.percent, p.message)
      );
      app.hideProgress();

      let outName = sanitizeFilename(state.outputName || 'documento_rotado.pdf');
      if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';

      const saved = await saveSingleFile({
        defaultName: outName,
        bytes: res.bytes,
        fileType: 'pdf'
      });
      if (saved.canceled) return;

      state.lastResult = {
        filePath: saved.filePath,
        detail: `${outName} · ${res.rotatedCount} ${res.rotatedCount === 1 ? 'hoja rotada' : 'hojas rotadas'} · ${formatBytes(res.size)}`
      };
      app.toast(`PDF guardado (${res.rotatedCount} hojas rotadas).`, 'success');
      renderResultBanner();
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast(err.message || 'Error al rotar el PDF.', 'error');
    }
  }

  function renderResultBanner() {
    const slot = container.querySelector('#rotate-result-slot');
    if (!slot) return;
    if (!state.lastResult) {
      slot.innerHTML = '';
      return;
    }
    slot.innerHTML = `
      <div class="result-banner">
        <div class="result-banner-head">
          ${ICONS.check}
          <span>Rotación guardada</span>
        </div>
        <div class="result-banner-detail">${esc(state.lastResult.detail)}</div>
        ${
          state.lastResult.filePath
            ? `
          <div class="result-banner-actions">
            <button class="btn btn-secondary btn-sm" type="button" id="btn-rot-open">${ICONS.external} Abrir PDF</button>
            <button class="btn btn-ghost btn-sm" type="button" id="btn-rot-reveal">${ICONS.folder} Ver en carpeta</button>
          </div>
        `
            : ''
        }
      </div>
    `;
    const openBtn = slot.querySelector('#btn-rot-open');
    if (openBtn) openBtn.addEventListener('click', () => openSavedPath(state.lastResult.filePath));
    const revBtn = slot.querySelector('#btn-rot-reveal');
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
                updatePageCardRotation(pageNum);
              }
            })
            .catch(() => {});
        }
      },
      { root: container.querySelector('.canvas-scroll'), rootMargin: '240px' }
    );
    cards.forEach((c) => observer.observe(c));
  }

  function render() {
    if (!state.file) {
      container.innerHTML = `
        <section class="dropzone-stage">
          <div class="dropzone-card">
            <div class="dropzone-icon" style="background: var(--accent-rotate-bg); color: var(--accent-rotate);">
              ${ICONS.rotate}
            </div>
            <h1 class="dropzone-title">Rotar hoja o páginas específicas</h1>
            <p class="dropzone-desc">
              Gira una hoja individual con un solo clic, selecciona varias páginas específicas o rota todo el documento con vista previa en vivo.
            </p>
            <button class="btn btn-primary btn-lg" type="button" id="btn-rotate-select">
              ${ICONS.upload}
              Seleccionar archivo PDF
            </button>
            <span class="dropzone-hint">o arrastra y suelta un PDF aquí</span>
          </div>
        </section>
      `;
      container.querySelector('#btn-rotate-select').addEventListener('click', handlePick);
      return;
    }

    const pagesHtml = Array.from({ length: state.numPages }, (_, i) => {
      const p = i + 1;
      return `
        <article class="page-card ${state.selected.has(p) ? 'selected' : ''}" data-page="${p}">
          <span class="page-select-badge" aria-hidden="true">${ICONS.check}</span>
          <div class="thumb-frame">
            <div class="thumb-skeleton"></div>
          </div>
          <div class="page-footer">
            <span class="page-num">Hoja ${p}</span>
            <div class="page-rot-controls">
              <button class="btn-icon" type="button" data-page-rot="-90" data-page="${p}" title="Rotar hoja ${p} a la izquierda (-90°)">
                ${ICONS.rotateLeft}
              </button>
              <button class="btn-icon" type="button" data-page-rot="90" data-page="${p}" title="Rotar hoja ${p} a la derecha (+90°)">
                ${ICONS.rotateRight}
              </button>
            </div>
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
                <span class="file-pill-meta">· ${state.numPages} hojas · Usa los botones de cada hoja o haz clic para seleccionar varias</span>
              </span>
            </div>
            <div class="canvas-toolbar-right">
              <button class="btn btn-secondary btn-sm" type="button" id="btn-rotate-change">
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
            <h2 class="sidebar-title">Rotar PDF</h2>
            <p class="sidebar-sub" id="rotate-modified-count">Sin cambios aún</p>
          </div>

          <div class="sidebar-body">
            <div class="field-group">
              <span class="field-label" id="rotate-scope-label">Aplicando a todas las hojas (${state.numPages})</span>
              <div class="rotate-pad">
                <button class="rotate-action-btn" type="button" id="btn-rot-left">
                  ${ICONS.rotateLeft}
                  <span>Izquierda −90°</span>
                </button>
                <button class="rotate-action-btn" type="button" id="btn-rot-right">
                  ${ICONS.rotateRight}
                  <span>Derecha +90°</span>
                </button>
                <button class="rotate-action-btn" type="button" id="btn-rot-180">
                  ${ICONS.flip180}
                  <span>Voltear 180°</span>
                </button>
                <button class="rotate-action-btn" type="button" id="btn-rot-reset">
                  ${ICONS.reset}
                  <span>Restablecer</span>
                </button>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label" for="rotate-expr-input">Seleccionar hojas específicas</label>
              <input
                type="text"
                id="rotate-expr-input"
                class="text-input"
                value="${esc(formatPageExpression(state.selected))}"
                placeholder="Ej. 2, 4-6 (vacío = todas)"
              />
              <span class="field-error hidden" id="rotate-expr-error"></span>
            </div>

            <div class="field-group">
              <span class="field-label">Filtros de selección</span>
              <div class="chip-row">
                <button class="chip-btn" type="button" data-rquick="all">Todas</button>
                <button class="chip-btn" type="button" data-rquick="odd">Impares</button>
                <button class="chip-btn" type="button" data-rquick="even">Pares</button>
                <button class="chip-btn" type="button" data-rquick="landscape">Horizontales</button>
                <button class="chip-btn" type="button" data-rquick="portrait">Verticales</button>
                <button class="chip-btn" type="button" data-rquick="none">Quitar selección</button>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label" for="rotate-output-name">Nombre del PDF final</label>
              <input
                type="text"
                id="rotate-output-name"
                class="text-input"
                value="${esc(state.outputName)}"
              />
            </div>

            <div id="rotate-result-slot"></div>
          </div>

          <div class="sidebar-footer">
            <button class="btn btn-primary btn-lg btn-block" type="button" id="btn-run-rotate" disabled>
              ${ICONS.rotate}
              Aplicar rotación y guardar
            </button>
          </div>
        </aside>
      </section>
    `;

    container.querySelector('#btn-rotate-change').addEventListener('click', handlePick);

    // Individual card click (select) & individual rotate buttons
    container.querySelectorAll('.page-card[data-page]').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('[data-page-rot]')) return;
        const pageNum = parseInt(card.dataset.page, 10);
        togglePageSelection(pageNum, e.shiftKey);
      });
    });

    container.querySelectorAll('[data-page-rot]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pageNum = parseInt(btn.dataset.page, 10);
        const delta = parseInt(btn.dataset.pageRot, 10);
        applyRotationToPages([pageNum], delta);
      });
    });

    // Batch rotation pad
    container.querySelector('#btn-rot-left').addEventListener('click', () =>
      applyRotationToPages(getTargetPages(), -90)
    );
    container.querySelector('#btn-rot-right').addEventListener('click', () =>
      applyRotationToPages(getTargetPages(), 90)
    );
    container.querySelector('#btn-rot-180').addEventListener('click', () =>
      applyRotationToPages(getTargetPages(), 180)
    );
    container.querySelector('#btn-rot-reset').addEventListener('click', () =>
      applyRotationToPages(getTargetPages(), null)
    );

    // Range input
    const exprInput = container.querySelector('#rotate-expr-input');
    exprInput.addEventListener('input', () => {
      const { pages, invalidTokens } = parsePageExpression(exprInput.value, state.numPages);
      state.selected = new Set(pages);
      state.exprError = invalidTokens.length
        ? `Fuera de rango o inválido (1–${state.numPages}): ${invalidTokens.join(', ')}`
        : '';
      updateSidebarStats({ updateInput: false });
    });

    // Quick filters
    container.querySelectorAll('[data-rquick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.rquick;
        state.exprError = '';
        if (mode === 'all') {
          state.selected = new Set(Array.from({ length: state.numPages }, (_, i) => i + 1));
          updateSidebarStats({ updateInput: true });
        } else if (mode === 'none') {
          state.selected.clear();
          updateSidebarStats({ updateInput: true });
        } else if (mode === 'odd') {
          state.selected = new Set(
            Array.from({ length: state.numPages }, (_, i) => i + 1).filter((p) => p % 2 === 1)
          );
          updateSidebarStats({ updateInput: true });
        } else if (mode === 'even') {
          state.selected = new Set(
            Array.from({ length: state.numPages }, (_, i) => i + 1).filter((p) => p % 2 === 0)
          );
          updateSidebarStats({ updateInput: true });
        } else if (mode === 'landscape') {
          selectByOrientation(true);
        } else if (mode === 'portrait') {
          selectByOrientation(false);
        }
      });
    });

    const outNameInput = container.querySelector('#rotate-output-name');
    outNameInput.addEventListener('input', () => {
      state.outputName = outNameInput.value;
    });

    container.querySelector('#btn-run-rotate').addEventListener('click', handleSaveRotated);

    updateSidebarStats();
    renderResultBanner();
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
