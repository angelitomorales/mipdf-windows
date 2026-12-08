import { ICONS } from '../icons.js';

const TOOLS = [
  {
    id: 'merge',
    title: 'Unir PDF',
    desc: 'Combina varios archivos PDF en un único documento y ordénalos arrastrándolos.',
    icon: ICONS.merge,
    accent: 'merge',
    cta: 'Unir archivos'
  },
  {
    id: 'split',
    title: 'Dividir PDF',
    desc: 'Separa un documento por rangos personalizados, intervalos fijos o en páginas sueltas.',
    icon: ICONS.split,
    accent: 'split',
    cta: 'Dividir documento'
  },
  {
    id: 'extract',
    title: 'Extraer hojas',
    desc: 'Elige visualmente hojas específicas o escribe rangos como 1, 3, 5-8 para guardarlas.',
    icon: ICONS.extract,
    accent: 'extract',
    cta: 'Elegir hojas'
  },
  {
    id: 'compress',
    title: 'Comprimir PDF',
    desc: 'Reduce el peso de uno o varios PDF manteniendo la máxima legibilidad posible.',
    icon: ICONS.compress,
    accent: 'compress',
    cta: 'Reducir tamaño'
  },
  {
    id: 'rotate',
    title: 'Rotar PDF',
    desc: 'Gira una hoja individual, varias páginas específicas o todo el documento al instante.',
    icon: ICONS.rotate,
    accent: 'rotate',
    cta: 'Rotar páginas'
  }
];

export function mountHomeView(container, app) {
  container.innerHTML = `
    <section class="home-view">
      <div class="home-inner">
        <div class="home-hero">
          <h1>Tu suite personal de PDF</h1>
          <p>
            Une, divide, extrae hojas, comprime y rota tus documentos directamente en Windows.
            Rápido, sin límites y 100% privado en tu equipo.
          </p>
        </div>

        <div class="tools-grid">
          ${TOOLS.map(
            (t) => `
            <button class="tool-card" type="button" data-tool="${t.id}" id="home-card-${t.id}">
              <div class="tool-card-icon ${t.accent}">${t.icon}</div>
              <div>
                <h2 class="tool-card-title">${t.title}</h2>
                <p class="tool-card-desc">${t.desc}</p>
              </div>
              <span class="tool-card-cta">
                ${t.cta}
                ${ICONS.arrowRight}
              </span>
            </button>
          `
          ).join('')}
        </div>

        <div class="home-footer-note">
          <div class="home-footer-left">
            <span class="home-footer-badge">Privacidad total</span>
            <span>Todos los procesos se ejecutan localmente sin subir tus PDF a ningún servidor.</span>
          </div>
          <span class="home-footer-badge">MiPDF v1.0</span>
        </div>
      </div>
    </section>
  `;

  container.querySelectorAll('.tool-card').forEach((card) => {
    card.addEventListener('click', () => {
      app.navigate(card.dataset.tool);
    });
  });

  return {
    onFilesDropped(files) {
      if (!files.length) return;
      // If multiple files dropped on home, open Merge directly; if 1 file, let user know or open Rotate/Extract?
      if (files.length >= 2) {
        app.navigate('merge', { initialFiles: files });
      } else {
        app.navigate('extract', { initialFiles: files });
        app.toast('PDF cargado en "Extraer hojas". Puedes cambiar de herramienta arriba.', 'info');
      }
    },
    destroy() {}
  };
}
