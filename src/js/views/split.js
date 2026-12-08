import { ICONS } from '../icons.js';
import { PdfDocumentViewer } from '../pdf-viewer.js';
import {
  packageAsZip,
  splitPdfAllPages,
  splitPdfByRanges,
  splitPdfFixed
} from '../pdf-engine.js';
import {
  formatBytes,
  openSavedPath,
  pickPdfFiles,
  revealSavedPath,
  sanitizeFilename,
  saveMultiplePdfs,
  saveSingleFile,
  stripExtension,
  uid
} from '../utils.js';

const RANGE_COLORS = ['#e12d28', '#d97706', '#0284c7', '#16a34a', '#0d9488', '#be185d', '#4f46e5'];

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function mountSplitView(container, app, options = {}) {
  const state = {
    file: null, // { name, size, bytes }
    viewer: null,
    numPages: 0,
    mode: 'ranges', // 'ranges' | 'fixed' | 'all'
    ranges: [], // [{ id, start, end }]
    mergeRanges: false,
    fixedStep: 1,
    exportMode: 'folder', // 'folder' | 'zip'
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
      const mid = Math.max(1, Math.ceil(viewer.numPages / 2));
      state.ranges =
        viewer.numPages > 1
          ? [
              { id: uid(), start: 1, end: mid },
              { id: uid(), start: mid + 1, end: viewer.numPages }
            ]
          : [{ id: uid(), start: 1, end: 1 }];
      state.fixedStep = Math.min(2, Math.max(1, viewer.numPages));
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

  function getPageGroupBadge(pageNum) {
    if (state.mode === 'all') {
      return { label: `PDF ${pageNum}`, color: RANGE_COLORS[(pageNum - 1) % RANGE_COLORS.length] };
    }
    if (state.mode === 'fixed') {
      const step = Math.max(1, parseInt(state.fixedStep, 10) || 1);
      const groupIdx = Math.floor((pageNum - 1) / step);
      return { label: `Parte ${groupIdx + 1}`, color: RANGE_COLORS[groupIdx % RANGE_COLORS.length] };
    }
    // ranges mode
    for (let i = 0; i < state.ranges.length; i++) {
      const r = state.ranges[i];
      const s = Math.min(r.start, r.end);
      const e = Math.max(r.start, r.end);
      if (pageNum >= s && pageNum <= e) {
        return { label: `Rango ${i + 1}`, color: RANGE_COLORS[i % RANGE_COLORS.length] };
      }
    }
    return null;
  }

  function updatePageBadges() {
    container.querySelectorAll('.page-card').forEach((card) => {
      const pageNum = parseInt(card.dataset.page, 10);
      const badge = getPageGroupBadge(pageNum);
      let tag = card.querySelector('.page-range-tag');
      if (badge) {
        card.classList.remove('dimmed');
        if (!tag) {
          tag = document.createElement('span');
          tag.className = 'page-range-tag';
          card.prepend(tag);
        }
        tag.textContent = badge.label;
        tag.style.background = badge.color;
      } else {
        card.classList.add('dimmed');
        if (tag) tag.remove();
      }
    });
  }

  function computeExpectedOutputCount() {
    if (state.mode === 'ranges') {
      return state.mergeRanges ? 1 : state.ranges.length;
    }
    if (state.mode === 'fixed') {
      const step = Math.max(1, parseInt(state.fixedStep, 10) || 1);
      return Math.ceil(state.numPages / step);
    }
    return state.numPages;
  }

  async function handleSplit() {
    if (!state.file) return;
    try {
      app.showProgress('Dividiendo PDF...', 'Preparando páginas...');
      let outputs = [];

      if (state.mode === 'ranges') {
        outputs = await splitPdfByRanges(
          state.file.bytes,
          state.ranges,
          { mergeIntoOne: state.mergeRanges, baseName: state.file.name },
          (p) => app.updateProgress(p.percent, p.message)
        );
      } else if (state.mode === 'fixed') {
        outputs = await splitPdfFixed(
          state.file.bytes,
          state.fixedStep,
          { baseName: state.file.name },
          (p) => app.updateProgress(p.percent, p.message)
        );
      } else {
        outputs = await splitPdfAllPages(
          state.file.bytes,
          { baseName: state.file.name },
          (p) => app.updateProgress(p.percent, p.message)
        );
      }

      const cleanBase = sanitizeFilename(stripExtension(state.file.name));

      // Single output PDF
      if (outputs.length === 1) {
        app.hideProgress();
        const saved = await saveSingleFile({
          defaultName: outputs[0].name,
          bytes: outputs[0].bytes,
          fileType: 'pdf'
        });
        if (saved.canceled) return;
        state.lastResult = {
          type: 'single',
          filePath: saved.filePath,
          detail: `${outputs[0].name} · ${outputs[0].pageCount} páginas · ${formatBytes(outputs[0].size)}`
        };
        app.toast('PDF guardado correctamente.', 'success');
        renderSidebarOnly();
        return;
      }

      // Multiple output PDFs
      const wantZip = state.exportMode === 'zip' || !window.electronAPI?.isElectron;
      if (wantZip) {
        app.updateProgress(92, 'Creando paquete ZIP...');
        const zipBytes = await packageAsZip(outputs, (p) =>
          app.updateProgress(92 + Math.round(p.percent * 0.08), p.message)
        );
        app.hideProgress();
        const zipName = `${cleanBase}_dividido.zip`;
        const saved = await saveSingleFile({
          defaultName: zipName,
          bytes: zipBytes,
          fileType: 'zip'
        });
        if (saved.canceled) return;
        state.lastResult = {
          type: 'zip',
          filePath: saved.filePath,
          detail: `${zipName} (${outputs.length} archivos PDF · ${formatBytes(zipBytes.byteLength)})`
        };
        app.toast(`${outputs.length} archivos PDF empaquetados en ZIP.`, 'success');
        renderSidebarOnly();
      } else {
        app.hideProgress();
        const saved = await saveMultiplePdfs(outputs);
        if (saved.canceled) return;
        state.lastResult = {
          type: 'folder',
          filePath: saved.savedPaths?.[0] || saved.folderPath,
          folderPath: saved.folderPath,
          detail: `${saved.count} archivos PDF guardados en "${saved.folderPath}"`
        };
        app.toast(`${saved.count} archivos PDF guardados en la carpeta.`, 'success');
        renderSidebarOnly();
      }
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast(err.message || 'Error al dividir el PDF.', 'error');
    }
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
                frame.innerHTML = `<img class="thumb-img" src="${dataUrl}" alt="Página ${pageNum}" draggable="false" />`;
              }
            })
            .catch(() => {});
        }
      },
      { root: container.querySelector('.canvas-scroll'), rootMargin: '240px' }
    );
    cards.forEach((c) => observer.observe(c));
  }

  function renderSidebarMarkup() {
    const outCount = computeExpectedOutputCount();
    const multipleOutputs = outCount > 1;

    return `
      <div class="sidebar-header">
        <h2 class="sidebar-title">Dividir PDF</h2>
        <p class="sidebar-sub">Elige cómo deseas separar las ${state.numPages} páginas.</p>
      </div>

      <div class="sidebar-body">
        <div class="segmented" role="tablist">
          <button class="segmented-btn ${state.mode === 'ranges' ? 'active' : ''}" data-mode="ranges" type="button">Rangos</button>
          <button class="segmented-btn ${state.mode === 'fixed' ? 'active' : ''}" data-mode="fixed" type="button">Fijo</button>
          <button class="segmented-btn ${state.mode === 'all' ? 'active' : ''}" data-mode="all" type="button">Todas</button>
        </div>

        ${
          state.mode === 'ranges'
            ? `
          <div class="range-list" id="split-range-list">
            ${state.ranges
              .map(
                (r, idx) => `
              <div class="range-item" data-range-id="${r.id}">
                <div class="range-item-head">
                  <span class="range-item-title">
                    <span class="range-swatch" style="background: ${RANGE_COLORS[idx % RANGE_COLORS.length]};"></span>
                    Rango ${idx + 1}
                  </span>
                  ${
                    state.ranges.length > 1
                      ? `<button class="btn-icon danger" type="button" data-del-range="${r.id}" title="Eliminar rango">${ICONS.close}</button>`
                      : ''
                  }
                </div>
                <div class="range-inputs">
                  <input type="number" class="text-input" min="1" max="${state.numPages}" value="${r.start}" data-field="start" data-range-id="${r.id}" aria-label="Desde página" />
                  <span class="range-sep">hasta</span>
                  <input type="number" class="text-input" min="1" max="${state.numPages}" value="${r.end}" data-field="end" data-range-id="${r.id}" aria-label="Hasta página" />
                </div>
              </div>
            `
              )
              .join('')}
          </div>

          <button class="btn btn-secondary btn-sm btn-block" type="button" id="btn-add-range">
            ${ICONS.plus} Añadir rango
          </button>

          <label class="check-row">
            <input type="checkbox" id="chk-merge-ranges" ${state.mergeRanges ? 'checked' : ''} />
            <span>Unir todos los rangos en un único archivo PDF</span>
          </label>
        `
            : ''
        }

        ${
          state.mode === 'fixed'
            ? `
          <div class="field-group">
            <label class="field-label" for="input-fixed-step">Dividir en bloques de páginas</label>
            <input
              type="number"
              id="input-fixed-step"
              class="text-input"
              min="1"
              max="${state.numPages}"
              value="${state.fixedStep}"
            />
            <span class="field-hint">
              Se crearán <strong>${outCount}</strong> archivos PDF de hasta ${state.fixedStep} pág. cada uno.
            </span>
          </div>
        `
            : ''
        }

        ${
          state.mode === 'all'
            ? `
          <div class="summary-box">
            <div class="summary-row">
              <span>Modo</span>
              <strong>Todas las páginas sueltas</strong>
            </div>
            <div class="summary-row">
              <span>Archivos a generar</span>
              <strong>${state.numPages} PDF individuales</strong>
            </div>
          </div>
        `
            : ''
        }

        ${
          multipleOutputs
            ? `
          <div class="field-group">
            <span class="field-label">Formato de guardado</span>
            <div class="option-stack">
              <button type="button" class="option-card ${state.exportMode === 'folder' ? 'selected' : ''}" data-export="folder">
                <div class="option-card-header">
                  <span class="option-card-title">Guardar en carpeta</span>
                  <span class="option-card-badge">${outCount} PDF</span>
                </div>
                <span class="option-card-desc">Elige una carpeta de Windows y guarda todos los PDF sueltos ahí.</span>
              </button>
              <button type="button" class="option-card ${state.exportMode === 'zip' ? 'selected' : ''}" data-export="zip">
                <div class="option-card-header">
                  <span class="option-card-title">Empaquetar en ZIP</span>
                  <span class="option-card-badge">.ZIP</span>
                </div>
                <span class="option-card-desc">Descarga un único archivo .zip con todos los PDF separados.</span>
              </button>
            </div>
          </div>
        `
            : ''
        }

        ${
          state.lastResult
            ? `
          <div class="result-banner">
            <div class="result-banner-head">
              ${ICONS.check}
              <span>División completada</span>
            </div>
            <div class="result-banner-detail">${esc(state.lastResult.detail)}</div>
            ${
              state.lastResult.filePath
                ? `
              <div class="result-banner-actions">
                ${
                  state.lastResult.type === 'single'
                    ? `<button class="btn btn-secondary btn-sm" type="button" id="btn-split-open">${ICONS.external} Abrir</button>`
                    : ''
                }
                <button class="btn btn-ghost btn-sm" type="button" id="btn-split-reveal">
                  ${ICONS.folder} Ver en carpeta
                </button>
              </div>
            `
                : ''
            }
          </div>
        `
            : ''
        }
      </div>

      <div class="sidebar-footer">
        <button class="btn btn-primary btn-lg btn-block" type="button" id="btn-run-split">
          ${ICONS.split}
          Dividir en ${outCount} ${outCount === 1 ? 'PDF' : 'archivos'}
        </button>
      </div>
    `;
  }

  function bindSidebarEvents() {
    const sidebar = container.querySelector('#split-sidebar');
    if (!sidebar) return;

    sidebar.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        state.lastResult = null;
        renderSidebarOnly();
        updatePageBadges();
      });
    });

    sidebar.querySelectorAll('[data-export]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.exportMode = btn.dataset.export;
        renderSidebarOnly();
      });
    });

    const addRangeBtn = sidebar.querySelector('#btn-add-range');
    if (addRangeBtn) {
      addRangeBtn.addEventListener('click', () => {
        const lastEnd = state.ranges.length ? state.ranges[state.ranges.length - 1].end : 0;
        const nextStart = Math.min(state.numPages, lastEnd + 1);
        state.ranges.push({ id: uid(), start: nextStart, end: state.numPages });
        state.lastResult = null;
        renderSidebarOnly();
        updatePageBadges();
      });
    }

    sidebar.querySelectorAll('[data-del-range]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.ranges = state.ranges.filter((r) => r.id !== btn.dataset.delRange);
        state.lastResult = null;
        renderSidebarOnly();
        updatePageBadges();
      });
    });

    sidebar.querySelectorAll('.range-inputs input').forEach((input) => {
      input.addEventListener('change', () => {
        const r = state.ranges.find((item) => item.id === input.dataset.rangeId);
        if (!r) return;
        let val = parseInt(input.value, 10);
        if (Number.isNaN(val)) val = 1;
        val = Math.max(1, Math.min(state.numPages, val));
        r[input.dataset.field] = val;
        input.value = String(val);
        state.lastResult = null;
        updatePageBadges();
      });
    });

    const mergeChk = sidebar.querySelector('#chk-merge-ranges');
    if (mergeChk) {
      mergeChk.addEventListener('change', () => {
        state.mergeRanges = mergeChk.checked;
        renderSidebarOnly();
      });
    }

    const stepInput = sidebar.querySelector('#input-fixed-step');
    if (stepInput) {
      stepInput.addEventListener('input', () => {
        const val = parseInt(stepInput.value, 10);
        if (!Number.isNaN(val) && val >= 1) {
          state.fixedStep = Math.min(state.numPages, val);
          state.lastResult = null;
          updatePageBadges();
          // Update hint & CTA cleanly without losing focus
          const outCount = computeExpectedOutputCount();
          const hint = sidebar.querySelector('.field-hint');
          if (hint) {
            hint.innerHTML = `Se crearán <strong>${outCount}</strong> archivos PDF de hasta ${state.fixedStep} pág. cada uno.`;
          }
          const runBtn = sidebar.querySelector('#btn-run-split');
          if (runBtn) {
            runBtn.innerHTML = `${ICONS.split} Dividir en ${outCount} ${outCount === 1 ? 'PDF' : 'archivos'}`;
          }
        }
      });
    }

    const runBtn = sidebar.querySelector('#btn-run-split');
    if (runBtn) runBtn.addEventListener('click', handleSplit);

    const openBtn = sidebar.querySelector('#btn-split-open');
    if (openBtn) openBtn.addEventListener('click', () => openSavedPath(state.lastResult.filePath));
    const revealBtn = sidebar.querySelector('#btn-split-reveal');
    if (revealBtn) {
      revealBtn.addEventListener('click', () =>
        revealSavedPath(state.lastResult.filePath || state.lastResult.folderPath)
      );
    }
  }

  function renderSidebarOnly() {
    const sidebar = container.querySelector('#split-sidebar');
    if (!sidebar) return;
    sidebar.innerHTML = renderSidebarMarkup();
    bindSidebarEvents();
  }

  function render() {
    if (!state.file) {
      container.innerHTML = `
        <section class="dropzone-stage">
          <div class="dropzone-card">
            <div class="dropzone-icon" style="background: var(--accent-split-bg); color: var(--accent-split);">
              ${ICONS.split}
            </div>
            <h1 class="dropzone-title">Dividir archivo PDF</h1>
            <p class="dropzone-desc">
              Separa un PDF por rangos personalizados, cada cierto número de páginas o convierte cada página en un archivo independiente.
            </p>
            <button class="btn btn-primary btn-lg" type="button" id="btn-split-select">
              ${ICONS.upload}
              Seleccionar archivo PDF
            </button>
            <span class="dropzone-hint">o arrastra y suelta un PDF aquí</span>
          </div>
        </section>
      `;
      container.querySelector('#btn-split-select').addEventListener('click', handlePick);
      return;
    }

    const pagesHtml = Array.from({ length: state.numPages }, (_, i) => {
      const p = i + 1;
      const badge = getPageGroupBadge(p);
      return `
        <article class="page-card ${badge ? '' : 'dimmed'}" data-page="${p}" style="cursor: default;">
          ${badge ? `<span class="page-range-tag" style="background:${badge.color};">${badge.label}</span>` : ''}
          <div class="thumb-frame">
            <div class="thumb-skeleton"></div>
          </div>
          <div class="page-footer">
            <span class="page-num">Página ${p}</span>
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
                <span class="file-pill-meta">· ${state.numPages} pág. · ${formatBytes(state.file.size)}</span>
              </span>
            </div>
            <div class="canvas-toolbar-right">
              <button class="btn btn-secondary btn-sm" type="button" id="btn-split-change">
                Cambiar PDF
              </button>
            </div>
          </div>

          <div class="canvas-scroll">
            <div class="page-grid">${pagesHtml}</div>
          </div>
        </div>

        <aside class="workspace-sidebar" id="split-sidebar">
          ${renderSidebarMarkup()}
        </aside>
      </section>
    `;

    container.querySelector('#btn-split-change').addEventListener('click', handlePick);
    bindSidebarEvents();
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
