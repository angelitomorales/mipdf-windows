import { ICONS } from './icons.js';
import { readDomFiles } from './utils.js';
import { mountHomeView } from './views/home.js';
import { mountMergeView } from './views/merge.js';
import { mountSplitView } from './views/split.js';
import { mountExtractView } from './views/extract.js';
import { mountCompressView } from './views/compress.js';
import { mountRotateView } from './views/rotate.js';

const ROUTES = {
  home: mountHomeView,
  merge: mountMergeView,
  split: mountSplitView,
  extract: mountExtractView,
  compress: mountCompressView,
  rotate: mountRotateView
};

const mainContainer = document.getElementById('main-container');
const dragOverlay = document.getElementById('drag-overlay');
const dragOverlayIcon = document.getElementById('drag-overlay-icon');
const progressModal = document.getElementById('progress-modal');
const progressTitle = document.getElementById('progress-title');
const progressMessage = document.getElementById('progress-message');
const progressFill = document.getElementById('progress-fill');
const progressPct = document.getElementById('progress-pct');
const toastStack = document.getElementById('toast-stack');

dragOverlayIcon.innerHTML = ICONS.upload;

let currentRoute = 'home';
let currentViewController = null;

const app = {
  navigate(route, options = {}) {
    const mountFn = ROUTES[route] || ROUTES.home;
    if (currentViewController && typeof currentViewController.destroy === 'function') {
      currentViewController.destroy();
    }
    currentRoute = route;
    mainContainer.innerHTML = '';

    // Highlight active nav pill
    document.querySelectorAll('.nav-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.route === route);
    });

    currentViewController = mountFn(mainContainer, app, options);
  },

  showProgress(title = 'Procesando...', message = '') {
    progressTitle.textContent = title;
    progressMessage.textContent = message;
    progressFill.style.width = '8%';
    progressPct.textContent = '0%';
    progressModal.classList.remove('hidden');
  },

  updateProgress(percent = 0, message) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    progressFill.style.width = `${clamped}%`;
    progressPct.textContent = `${clamped}%`;
    if (message !== undefined) {
      progressMessage.textContent = message;
    }
  },

  hideProgress() {
    progressModal.classList.add('hidden');
  },

  toast(message, type = 'info', duration = 3800) {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(6px)';
      el.style.transition = 'opacity 0.2s ease, transform 0.2s ease';
      setTimeout(() => el.remove(), 220);
    }, duration);
  }
};

// Navigation bar bindings
document.getElementById('nav-home').addEventListener('click', () => app.navigate('home'));
document.querySelectorAll('.nav-pill').forEach((btn) => {
  btn.addEventListener('click', () => app.navigate(btn.dataset.route));
});

// Global external file Drag & Drop handler (ignores internal card reordering)
let dragCounter = 0;

function hasExternalFiles(e) {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

window.addEventListener('dragenter', (e) => {
  if (!hasExternalFiles(e)) return;
  e.preventDefault();
  dragCounter++;
  dragOverlay.classList.remove('hidden');
});

window.addEventListener('dragover', (e) => {
  if (!hasExternalFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (e) => {
  if (!hasExternalFiles(e)) return;
  e.preventDefault();
  dragCounter = Math.max(0, dragCounter - 1);
  if (dragCounter === 0) {
    dragOverlay.classList.add('hidden');
  }
});

window.addEventListener('drop', async (e) => {
  if (!hasExternalFiles(e)) return;
  e.preventDefault();
  dragCounter = 0;
  dragOverlay.classList.add('hidden');

  const domFiles = Array.from(e.dataTransfer.files || []);
  const pdfFiles = await readDomFiles(domFiles);

  if (!pdfFiles.length) {
    app.toast('Solo se admiten archivos en formato PDF (.pdf).', 'error');
    return;
  }

  if (currentViewController && typeof currentViewController.onFilesDropped === 'function') {
    currentViewController.onFilesDropped(pdfFiles);
  }
});

// Boot on Home view
app.navigate('home');
