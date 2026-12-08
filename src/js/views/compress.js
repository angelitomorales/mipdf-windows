import { ICONS } from '../icons.js';
import { getPdfSummary, PdfDocumentViewer } from '../pdf-viewer.js';
import { compressPdf, packageAsZip } from '../pdf-engine.js';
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

function esc(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function mountCompressView(container, app, options = {}) {
  const state = {
    items: [], // { id, name, size, bytes, pageCount, thumbnail, result: null | {...} }
    level: 'recommended', // 'extreme' | 'recommended' | 'low'
    deepRasterize: false,
    lastSaved: null
  };

  let destroyed = false;

  async function addFiles(rawFiles) {
    if (!rawFiles || !rawFiles.length) return;
    state.lastSaved = null;

    const added = [];
    for (const f of rawFiles) {
      const item = {
        id: uid(),
        name: f.name,
        size: f.size,
        bytes: f.bytes,
        pageCount: null,
        thumbnail: null,
        result: null
      };
      state.items.push(item);
      added.push(item);
    }

    render();

    for (const item of added) {
      if (destroyed) return;
      try {
        const summary = await getPdfSummary(item.bytes, 110);
        if (destroyed) return;
        item.pageCount = summary.pageCount;
        item.thumbnail = summary.thumbnail;
        render();
      } catch (err) {
        console.error(err);
      }
    }
  }

  async function handlePick() {
    const files = await pickPdfFiles({ multiple: true });
    await addFiles(files);
  }

  async function handleCompressAll() {
    if (!state.items.length) return;
    state.lastSaved = null;

    try {
      app.showProgress('Comprimiendo PDF...', 'Analizando archivos...');
      for (let i = 0; i < state.items.length; i++) {
        const item = state.items[i];
        const basePct = Math.round((i / state.items.length) * 100);
        const slice = 100 / state.items.length;

        const res = await compressPdf(
          item.bytes,
          {
            level: state.level,
            deepRasterize: state.deepRasterize,
            viewerLoader: PdfDocumentViewer.load
          },
          (p) => {
            const totalPct = Math.min(99, Math.round(basePct + (p.percent / 100) * slice));
            app.updateProgress(totalPct, `[${i + 1}/${state.items.length}] ${p.message}`);
          }
        );

        item.result = {
          ...res,
          outName: `${sanitizeFilename(stripExtension(item.name))}_comprimido.pdf`
        };
      }

      app.hideProgress();
      render();

      // Automatically offer to save if single file, or show clear Save buttons
      if (state.items.length === 1) {
        const res = state.items[0].result;
        if (res.keptOriginal) {
          app.toast(
            'Este PDF ya estaba muy optimizado. Activa "Optimización profunda" si necesitas reducirlo más.',
            'info'
          );
        } else {
          app.toast(`Peso reducido un ${res.savedPercent}% (${formatBytes(res.savedBytes)} ahorrados).`, 'success');
        }
        await saveItem(state.items[0]);
      } else {
        const totalOrig = state.items.reduce((a, x) => a + x.size, 0);
        const totalNew = state.items.reduce((a, x) => a + (x.result?.finalSize ?? x.size), 0);
        const savedPct = totalOrig > 0 ? Math.round(((totalOrig - totalNew) / totalOrig) * 100) : 0;
        app.toast(`${state.items.length} PDF comprimidos (${savedPct}% menos en total).`, 'success');
      }
    } catch (err) {
      app.hideProgress();
      console.error(err);
      app.toast(err.message || 'Ocurrió un error al comprimir.', 'error');
    }
  }

  async function saveItem(item) {
    if (!item.result) return;
    const saved = await saveSingleFile({
      defaultName: item.result.outName,
      bytes: item.result.bytes,
      fileType: 'pdf'
    });
    if (saved.canceled) return;
    state.lastSaved = {
      filePath: saved.filePath,
      detail: `${item.result.outName} · ${formatBytes(item.result.finalSize)}`
    };
    app.toast('PDF comprimido guardado.', 'success');
    render();
  }

  async function saveAllBatch(asZip = false) {
    const ready = state.items.filter((it) => it.result);
    if (!ready.length) return;
    const files = ready.map((it) => ({ name: it.result.outName, bytes: it.result.bytes }));

    if (asZip || !window.electronAPI?.isElectron) {
      app.showProgress('Empaquetando ZIP...', 'Comprimiendo archivo ZIP...');
      const zipBytes = await packageAsZip(files);
      app.hideProgress();
      const saved = await saveSingleFile({
        defaultName: 'pdfs_comprimidos.zip',
        bytes: zipBytes,
        fileType: 'zip'
      });
      if (saved.canceled) return;
      state.lastSaved = {
        filePath: saved.filePath,
        detail: `pdfs_comprimidos.zip (${files.length} archivos · ${formatBytes(zipBytes.byteLength)})`
      };
      app.toast('Paquete ZIP guardado.', 'success');
      render();
    } else {
      const saved = await saveMultiplePdfs(files);
      if (saved.canceled) return;
      state.lastSaved = {
        filePath: saved.savedPaths?.[0] || saved.folderPath,
        detail: `${saved.count} PDF guardados en "${saved.folderPath}"`
      };
      app.toast(`${saved.count} PDF comprimidos guardados en la carpeta.`, 'success');
      render();
    }
  }

  function render() {
    if (!state.items.length) {
      container.innerHTML = `
        <section class="dropzone-stage">
          <div class="dropzone-card">
            <div class="dropzone-icon" style="background: var(--accent-compress-bg); color: var(--accent-compress);">
              ${ICONS.compress}
            </div>
            <h1 class="dropzone-title">Comprimir archivo PDF</h1>
            <p class="dropzone-desc">
              Optimiza estructura e imágenes incrustadas para reducir el tamaño de tus PDF sin perder la nitidez del texto.
            </p>
            <button class="btn btn-primary btn-lg" type="button" id="btn-compress-select">
              ${ICONS.upload}
              Seleccionar archivos PDF
            </button>
            <span class="dropzone-hint">Puedes comprimir uno o varios PDF a la vez</span>
          </div>
        </section>
      `;
      container.querySelector('#btn-compress-select').addEventListener('click', handlePick);
      return;
    }

    const allDone = state.items.every((it) => Boolean(it.result));
    const totalOrig = state.items.reduce((a, x) => a + x.size, 0);
    const totalNew = state.items.reduce((a, x) => a + (x.result ? x.result.finalSize : x.size), 0);
    const totalPct = totalOrig > 0 ? Math.round(((totalOrig - totalNew) / totalOrig) * 100) : 0;

    container.innerHTML = `
      <section class="workspace">
        <div class="workspace-canvas">
          <div class="canvas-toolbar">
            <div class="canvas-toolbar-left">
              <span class="file-pill">
                <span>${state.items.length} ${state.items.length === 1 ? 'archivo' : 'archivos'}</span>
                <span class="file-pill-meta">· Total original: ${formatBytes(totalOrig)}</span>
              </span>
            </div>
            <div class="canvas-toolbar-right">
              <button class="btn btn-secondary btn-sm" type="button" id="btn-compress-add">
                ${ICONS.plus} Añadir PDF
              </button>
              <button class="btn btn-danger-ghost btn-sm" type="button" id="btn-compress-clear">
                ${ICONS.trash} Vaciar
              </button>
            </div>
          </div>

          <div class="canvas-scroll">
            <div class="compress-list">
              ${state.items
                .map(
                  (it) => `
                <article class="compress-row" data-item-id="${it.id}">
                  <div class="compress-thumb">
                    ${it.thumbnail ? `<img src="${it.thumbnail}" alt="" />` : `<div class="thumb-skeleton" style="width:100%;height:100%;"></div>`}
                  </div>
                  <div class="compress-meta">
                    <div class="compress-name" title="${esc(it.name)}">${esc(it.name)}</div>
                    <div class="compress-sub">
                      ${it.pageCount ? `${it.pageCount} pág.` : 'PDF'} · Original: ${formatBytes(it.size)}
                    </div>
                    ${
                      it.result
                        ? it.result.keptOriginal
                          ? `<span class="compress-result-pill neutral">Ya optimizado · ${formatBytes(it.result.finalSize)} (sin reducción adicional)</span>`
                          : `<span class="compress-result-pill">${formatBytes(it.result.originalSize)} → ${formatBytes(it.result.finalSize)} · −${it.result.savedPercent}%</span>`
                        : ''
                    }
                  </div>
                  <div class="compress-row-actions">
                    ${
                      it.result
                        ? `<button class="btn btn-secondary btn-sm" type="button" data-save-id="${it.id}">${ICONS.download} Guardar</button>`
                        : ''
                    }
                    <button class="btn-icon danger" type="button" data-del-id="${it.id}" title="Quitar">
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
            <h2 class="sidebar-title">Nivel de compresión</h2>
            <p class="sidebar-sub">Elige el equilibrio entre peso y calidad.</p>
          </div>

          <div class="sidebar-body">
            <div class="option-stack">
              <button type="button" class="option-card ${state.level === 'extreme' ? 'selected' : ''}" data-level="extreme">
                <div class="option-card-header">
                  <span class="option-card-title">Compresión extrema</span>
                  <span class="option-card-badge">Menor peso</span>
                </div>
                <span class="option-card-desc">Máxima reducción de imágenes. Ideal para correo o WhatsApp.</span>
              </button>

              <button type="button" class="option-card ${state.level === 'recommended' ? 'selected' : ''}" data-level="recommended">
                <div class="option-card-header">
                  <span class="option-card-title">Compresión recomendada</span>
                  <span class="option-card-badge">Óptima</span>
                </div>
                <span class="option-card-desc">Buena calidad visual con reducción notable y texto 100% seleccionable.</span>
              </button>

              <button type="button" class="option-card ${state.level === 'low' ? 'selected' : ''}" data-level="low">
                <div class="option-card-header">
                  <span class="option-card-title">Compresión baja</span>
                  <span class="option-card-badge">Alta calidad</span>
                </div>
                <span class="option-card-desc">Optimización suave que conserva la máxima resolución e impresión.</span>
              </button>
            </div>

            <div class="summary-box">
              <label class="check-row">
                <input type="checkbox" id="chk-deep-raster" ${state.deepRasterize ? 'checked' : ''} />
                <span>
                  <strong>Optimización profunda</strong><br />
                  <span class="field-hint">Convierte páginas pesadas a imagen optimizada si la compresión normal no reduce lo suficiente.</span>
                </span>
              </label>
            </div>

            ${
              allDone && state.items.length > 1
                ? `
              <div class="summary-box">
                <div class="summary-row">
                  <span>Tamaño original</span>
                  <strong>${formatBytes(totalOrig)}</strong>
                </div>
                <div class="summary-row">
                  <span>Nuevo tamaño</span>
                  <strong>${formatBytes(totalNew)} (−${totalPct}%)</strong>
                </div>
              </div>
              <div class="option-stack">
                <button class="btn btn-secondary btn-block" type="button" id="btn-save-batch-folder">
                  ${ICONS.folder} Guardar todos en carpeta
                </button>
                <button class="btn btn-ghost btn-block" type="button" id="btn-save-batch-zip">
                  ${ICONS.zip} Descargar todos en ZIP
                </button>
              </div>
            `
                : ''
            }

            ${
              state.lastSaved
                ? `
              <div class="result-banner">
                <div class="result-banner-head">
                  ${ICONS.check}
                  <span>Guardado con éxito</span>
                </div>
                <div class="result-banner-detail">${esc(state.lastSaved.detail)}</div>
                ${
                  state.lastSaved.filePath
                    ? `
                  <div class="result-banner-actions">
                    <button class="btn btn-secondary btn-sm" type="button" id="btn-comp-open">${ICONS.external} Abrir</button>
                    <button class="btn btn-ghost btn-sm" type="button" id="btn-comp-reveal">${ICONS.folder} Ver en carpeta</button>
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
            <button class="btn btn-primary btn-lg btn-block" type="button" id="btn-run-compress">
              ${ICONS.compress}
              Comprimir ${state.items.length === 1 ? 'PDF' : `${state.items.length} PDF`}
            </button>
          </div>
        </aside>
      </section>
    `;

    container.querySelector('#btn-compress-add').addEventListener('click', handlePick);
    container.querySelector('#btn-compress-clear').addEventListener('click', () => {
      state.items = [];
      state.lastSaved = null;
      render();
    });

    container.querySelectorAll('[data-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.level = btn.dataset.level;
        state.items.forEach((it) => (it.result = null));
        state.lastSaved = null;
        render();
      });
    });

    const deepChk = container.querySelector('#chk-deep-raster');
    deepChk.addEventListener('change', () => {
      state.deepRasterize = deepChk.checked;
      state.items.forEach((it) => (it.result = null));
      state.lastSaved = null;
      render();
    });

    container.querySelectorAll('[data-del-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.items = state.items.filter((x) => x.id !== btn.dataset.delId);
        render();
      });
    });

    container.querySelectorAll('[data-save-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = state.items.find((x) => x.id === btn.dataset.saveId);
        if (it) saveItem(it);
      });
    });

    const batchFolderBtn = container.querySelector('#btn-save-batch-folder');
    if (batchFolderBtn) batchFolderBtn.addEventListener('click', () => saveAllBatch(false));
    const batchZipBtn = container.querySelector('#btn-save-batch-zip');
    if (batchZipBtn) batchZipBtn.addEventListener('click', () => saveAllBatch(true));

    const openBtn = container.querySelector('#btn-comp-open');
    if (openBtn) openBtn.addEventListener('click', () => openSavedPath(state.lastSaved.filePath));
    const revBtn = container.querySelector('#btn-comp-reveal');
    if (revBtn) revBtn.addEventListener('click', () => revealSavedPath(state.lastSaved.filePath));

    container.querySelector('#btn-run-compress').addEventListener('click', handleCompressAll);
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
