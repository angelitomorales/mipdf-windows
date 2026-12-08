import { ICONS } from '../icons.js';
import { getPdfSummary } from '../pdf-viewer.js';
import { mergePdfs } from '../pdf-engine.js';
import {
  formatBytes,
  openSavedPath,
  pickPdfFiles,
  revealSavedPath,
  sanitizeFilename,
  saveSingleFile,
  uid
} from '../utils.js';

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function mountMergeView(container, app, options = {}) {
  const state = {
    files: [], // { id, name, size, bytes, pageCount, thumbnail }
    outputName: 'documento_unido.pdf',
    lastResult: null,
    dragSrcIndex: null
  };

  let destroyed = false;

  async function addFiles(rawFiles) {
    if (!rawFiles || !rawFiles.length) return;
    state.lastResult = null;

    const added = [];
    for (const f of rawFiles) {
      const item = {
        id: uid(),
        name: f.name,
        size: f.size,
        bytes: f.bytes,
        pageCount: null,
        thumbnail: null
      };
      state.files.push(item);
      added.push(item);
    }

    render();

    // Load summaries asynchronously so UI stays instant
    for (const item of added) {
      if (destroyed) return;
      try {
        const summary = await getPdfSummary(item.bytes, 190);
        if (destroyed) return;
        item.pageCount = summary.pageCount;
        item.thumbnail = summary.thumbnail;
        updateCardSummary(item);
        updateSidebarSummary();
      } catch (err) {
        console.error('Error reading PDF summary:', err);
        item.pageCount = 0;
        app.toast(`No se pudo previsualizar "${item.name}". Verifica que sea un PDF válido.`, 'error');
      }
    }
  }

  function updateCardSummary(item) {
    const card = container.querySelector(`[data-doc-id="${item.id}"]`);
    if (!card) return;
    const frame = card.querySelector('.thumb-frame');
    if (frame && item.thumbnail) {
      frame.innerHTML = `<img class="thumb-img" src="${item.thumbnail}" alt="Portada de ${esc(item.name)}" draggable="false" />`;
    }
    const meta = card.querySelector('.doc-meta');
    if (meta) {
      const pagesTxt = item.pageCount ? `${item.pageCount} pág.` : 'PDF';
      meta.textContent = `${pagesTxt} · ${formatBytes(item.size)}`;
    }
  }

  function updateSidebarSummary() {
    const totalFilesEl = container.querySelector('#merge-total-files');
    const totalPagesEl = container.querySelector('#merge-total-pages');
    const totalSizeEl = container.querySelector('#merge-total-size');
    const actionBtn = container.querySelector('#btn-run-merge');

    const totalPages = state.files.reduce((acc, f) => acc + (f.pageCount || 0), 0);
    const totalSize = state.files.reduce((acc, f) => acc + f.size, 0);

    if (totalFilesEl) totalFilesEl.textContent = String(state.files.length);
    if (totalPagesEl) totalPagesEl.textContent = totalPages ? String(totalPages) : '…';
    if (totalSizeEl) totalSizeEl.textContent = formatBytes(totalSize);
    if (actionBtn) actionBtn.disabled = state.files.length < 2;
  }

  function moveFile(fromIdx, toIdx) {
    if (toIdx < 0 || toIdx >= state.files.length || fromIdx === toIdx) return;
    const [moved] = state.files.splice(fromIdx, 1);
    state.files.splice(toIdx, 0, moved);
    state.lastResult = null;
    render();
  }

  function removeFile(id) {
    state.files = state.files.filter((f) => f.id !== id);
    state.lastResult = null;
    render();
  }

  async function handlePick() {
    const files = await pickPdfFiles({ multiple: true });
    await addFiles(files);
  }

  async function handleMerge() {
    if (state.files.length < 2) {
      app.toast('Añade al menos 2 archivos PDF para unirlos.', 'error');
      return;
    }

    try {
      app.showProgress('Uniendo archivos PDF...', 'Iniciando...');
      const result = await mergePdfs(state.files, (p) => {
        app.updateProgress(p.percent, p.message);
      });
      app.hideProgress();

      let outName = sanitizeFilename(state.outputName || 'documento_unido.pdf');
      if (!outName.toLowerCase().endsWith('.pdf')) outName += '.pdf';

      const saved = await saveSingleFile({
        defaultName: outName,
        bytes: result.bytes,
        fileType: 'pdf'
      });

      if (saved.canceled) {
        app.toast('Guardado cancelado.', 'info');
        return;
      }

      state.lastResult = {
        filePath: saved.filePath,
        pageCount: result.pageCount,
        size: result.size,
        name: outName
      };
      app.toast(`PDF unido correctamente (${result.pageCount} páginas).`, 'success');
      render();
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast(err.message || 'Ocurrió un error al unir los PDF.', 'error');
    }
  }

  function render() {
    if (!state.files.length) {
      container.innerHTML = `
        <section class="dropzone-stage">
          <div class="dropzone-card" id="merge-dropzone">
            <div class="dropzone-icon" style="background: var(--accent-merge-bg); color: var(--accent-merge);">
              ${ICONS.merge}
            </div>
            <h1 class="dropzone-title">Unir archivos PDF</h1>
            <p class="dropzone-desc">
              Combina dos o más documentos PDF en un solo archivo y arrástralos para elegir el orden exacto.
            </p>
            <button class="btn btn-primary btn-lg" type="button" id="btn-merge-select">
              ${ICONS.upload}
              Seleccionar archivos PDF
            </button>
            <span class="dropzone-hint">o arrastra y suelta tus archivos PDF aquí</span>
          </div>
        </section>
      `;

      container.querySelector('#btn-merge-select').addEventListener('click', handlePick);
      return;
    }

    const totalPages = state.files.reduce((acc, f) => acc + (f.pageCount || 0), 0);
    const totalSize = state.files.reduce((acc, f) => acc + f.size, 0);

    container.innerHTML = `
      <section class="workspace">
        <div class="workspace-canvas">
          <div class="canvas-toolbar">
            <div class="canvas-toolbar-left">
              <span class="file-pill">
                <span>${state.files.length} archivos cargados</span>
                <span class="file-pill-meta">· Arrastra las tarjetas para reordenar</span>
              </span>
            </div>
            <div class="canvas-toolbar-right">
              <button class="btn btn-secondary btn-sm" type="button" id="btn-merge-add">
                ${ICONS.plus}
                Añadir más PDF
              </button>
              <button class="btn btn-danger-ghost btn-sm" type="button" id="btn-merge-clear">
                ${ICONS.trash}
                Vaciar
              </button>
            </div>
          </div>

          <div class="canvas-scroll">
            <div class="doc-grid" id="merge-doc-grid">
              ${state.files
                .map(
                  (f, idx) => `
                <article class="doc-card" draggable="true" data-doc-id="${f.id}" data-index="${idx}">
                  <span class="doc-order-badge">${idx + 1}</span>
                  <div class="thumb-frame">
                    ${
                      f.thumbnail
                        ? `<img class="thumb-img" src="${f.thumbnail}" alt="Portada de ${esc(f.name)}" draggable="false" />`
                        : `<div class="thumb-skeleton"></div>`
                    }
                  </div>
                  <div class="doc-info">
                    <div class="doc-name" title="${esc(f.name)}">${esc(f.name)}</div>
                    <div class="doc-meta">${f.pageCount !== null ? `${f.pageCount} pág.` : 'Cargando...'} · ${formatBytes(f.size)}</div>
                  </div>
                  <div class="doc-actions">
                    <div class="doc-actions-left">
                      <button class="btn-icon" type="button" data-action="left" data-idx="${idx}" title="Mover antes" ${idx === 0 ? 'disabled' : ''}>
                        ${ICONS.arrowLeft}
                      </button>
                      <button class="btn-icon" type="button" data-action="right" data-idx="${idx}" title="Mover después" ${idx === state.files.length - 1 ? 'disabled' : ''}>
                        ${ICONS.arrowRight}
                      </button>
                    </div>
                    <button class="btn-icon danger" type="button" data-action="remove" data-id="${f.id}" title="Quitar archivo">
                      ${ICONS.close}
                    </button>
                  </div>
                </article>
              `
                )
                .join('')}
            </div>
          </div>
        </div>

        <aside class="workspace-sidebar">
          <div class="sidebar-header">
            <h2 class="sidebar-title">Unir PDF</h2>
            <p class="sidebar-sub">El archivo final conservará el orden numerado.</p>
          </div>

          <div class="sidebar-body">
            <div class="summary-box">
              <div class="summary-row">
                <span>Archivos</span>
                <strong id="merge-total-files">${state.files.length}</strong>
              </div>
              <div class="summary-row">
                <span>Páginas totales</span>
                <strong id="merge-total-pages">${totalPages || '…'}</strong>
              </div>
              <div class="summary-row">
                <span>Tamaño combinado</span>
                <strong id="merge-total-size">${formatBytes(totalSize)}</strong>
              </div>
            </div>

            <div class="field-group">
              <span class="field-label">Orden rápido</span>
              <div class="chip-row">
                <button class="chip-btn" type="button" id="sort-az">A → Z</button>
                <button class="chip-btn" type="button" id="sort-za">Z → A</button>
                <button class="chip-btn" type="button" id="sort-reverse">Invertir orden</button>
              </div>
            </div>

            <div class="field-group">
              <label class="field-label" for="merge-output-name">Nombre del PDF final</label>
              <input
                type="text"
                id="merge-output-name"
                class="text-input"
                value="${esc(state.outputName)}"
                placeholder="documento_unido.pdf"
              />
            </div>

            ${
              state.lastResult
                ? `
              <div class="result-banner">
                <div class="result-banner-head">
                  ${ICONS.check}
                  <span>PDF guardado con éxito</span>
                </div>
                <div class="result-banner-detail">
                  ${esc(state.lastResult.name)} · ${state.lastResult.pageCount} páginas · ${formatBytes(state.lastResult.size)}
                </div>
                ${
                  state.lastResult.filePath
                    ? `
                  <div class="result-banner-actions">
                    <button class="btn btn-secondary btn-sm" type="button" id="btn-open-result">
                      ${ICONS.external} Abrir PDF
                    </button>
                    <button class="btn btn-ghost btn-sm" type="button" id="btn-reveal-result">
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
            <button class="btn btn-primary btn-lg btn-block" type="button" id="btn-run-merge" ${state.files.length < 2 ? 'disabled' : ''}>
              ${ICONS.merge}
              Unir ${state.files.length} PDF
            </button>
          </div>
        </aside>
      </section>
    `;

    // Bind toolbar & sidebar events
    container.querySelector('#btn-merge-add').addEventListener('click', handlePick);
    container.querySelector('#btn-merge-clear').addEventListener('click', () => {
      state.files = [];
      state.lastResult = null;
      render();
    });

    container.querySelector('#sort-az').addEventListener('click', () => {
      state.files.sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }));
      render();
    });
    container.querySelector('#sort-za').addEventListener('click', () => {
      state.files.sort((a, b) => b.name.localeCompare(a.name, 'es', { numeric: true }));
      render();
    });
    container.querySelector('#sort-reverse').addEventListener('click', () => {
      state.files.reverse();
      render();
    });

    const nameInput = container.querySelector('#merge-output-name');
    nameInput.addEventListener('input', (e) => {
      state.outputName = e.target.value;
    });

    container.querySelector('#btn-run-merge').addEventListener('click', handleMerge);

    const openBtn = container.querySelector('#btn-open-result');
    if (openBtn) openBtn.addEventListener('click', () => openSavedPath(state.lastResult.filePath));
    const revealBtn = container.querySelector('#btn-reveal-result');
    if (revealBtn) revealBtn.addEventListener('click', () => revealSavedPath(state.lastResult.filePath));

    // Card buttons & Drag-and-drop reordering
    const cards = container.querySelectorAll('.doc-card');
    cards.forEach((card) => {
      const idx = parseInt(card.dataset.index, 10);

      card.addEventListener('dragstart', (e) => {
        state.dragSrcIndex = idx;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(idx));
      });

      card.addEventListener('dragend', () => {
        state.dragSrcIndex = null;
        card.classList.remove('dragging');
        container.querySelectorAll('.doc-card.drag-over').forEach((c) => c.classList.remove('drag-over'));
      });

      card.addEventListener('dragover', (e) => {
        if (state.dragSrcIndex === null) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        card.classList.add('drag-over');
      });

      card.addEventListener('dragleave', () => {
        card.classList.remove('drag-over');
      });

      card.addEventListener('drop', (e) => {
        if (state.dragSrcIndex === null) return;
        e.preventDefault();
        e.stopPropagation();
        card.classList.remove('drag-over');
        if (state.dragSrcIndex !== idx) {
          moveFile(state.dragSrcIndex, idx);
        }
      });

      card.querySelectorAll('[data-action]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const action = btn.dataset.action;
          if (action === 'left') moveFile(idx, idx - 1);
          else if (action === 'right') moveFile(idx, idx + 1);
          else if (action === 'remove') removeFile(btn.dataset.id);
        });
      });
    });
  }

  render();

  if (options.initialFiles?.length) {
    addFiles(options.initialFiles);
  }

  return {
    onFilesDropped(files) {
      addFiles(files);
    },
    destroy() {
      destroyed = true;
    }
  };
}
