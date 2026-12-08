const { app, BrowserWindow, dialog, ipcMain, protocol, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;

// Register custom privileged scheme so ES modules & PDF.js Web Workers work cleanly in packaged builds
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.bcmap': 'application/octet-stream'
};

let mainWindow = null;

function getDistDir() {
  return path.join(__dirname, '..', 'dist');
}

function getIconPath() {
  const icoPath = path.join(__dirname, '..', 'assets', 'icon.ico');
  const pngPath = path.join(__dirname, '..', 'assets', 'icon.png');
  if (process.platform === 'win32' && fs.existsSync(icoPath)) {
    return icoPath;
  }
  return pngPath;
}

function registerAppProtocol() {
  const distDir = path.resolve(getDistDir());
  protocol.handle('app', async (request) => {
    try {
      const url = new URL(request.url);
      let reqPath = decodeURIComponent(url.pathname);
      if (reqPath === '/' || reqPath === '') {
        reqPath = '/index.html';
      }
      const resolved = path.resolve(distDir, '.' + reqPath);
      // Prevent path traversal outside distDir
      if (!resolved.startsWith(distDir)) {
        return new Response('Forbidden', { status: 403 });
      }
      const data = await fsp.readFile(resolved);
      const ext = path.extname(resolved).toLowerCase();
      return new Response(data, {
        status: 200,
        headers: {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache'
        }
      });
    } catch (err) {
      return new Response('Not Found', { status: 404 });
    }
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 960,
    minHeight: 640,
    title: 'MiPDF — Tu suite personal de PDF',
    icon: getIconPath(),
    backgroundColor: '#F8F7F4',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadURL('app://mipdf/index.html');
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// IPC Handlers
ipcMain.handle('pdf:open-files', async (_event, options = {}) => {
  const multiple = options.multiple !== false;
  const properties = ['openFile'];
  if (multiple) properties.push('multiSelections');

  const result = await dialog.showOpenDialog(mainWindow, {
    title: multiple ? 'Seleccionar archivos PDF' : 'Seleccionar archivo PDF',
    properties,
    filters: [{ name: 'Documentos PDF', extensions: ['pdf'] }]
  });

  if (result.canceled || !result.filePaths.length) {
    return [];
  }

  const files = [];
  for (const filePath of result.filePaths) {
    try {
      const stat = await fsp.stat(filePath);
      const buffer = await fsp.readFile(filePath);
      files.push({
        name: path.basename(filePath),
        path: filePath,
        size: stat.size,
        bytes: new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      });
    } catch (err) {
      console.error('Error reading file:', filePath, err);
    }
  }
  return files;
});

ipcMain.handle('pdf:save-file', async (_event, { defaultName, bytes, fileType = 'pdf' }) => {
  const filters =
    fileType === 'zip'
      ? [{ name: 'Archivo comprimido ZIP', extensions: ['zip'] }]
      : [{ name: 'Documento PDF', extensions: ['pdf'] }];

  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Guardar archivo',
    defaultPath: defaultName || (fileType === 'zip' ? 'resultado.zip' : 'resultado.pdf'),
    filters
  });

  if (result.canceled || !result.filePath) {
    return { canceled: true };
  }

  const buf = Buffer.from(bytes);
  await fsp.writeFile(result.filePath, buf);
  return {
    canceled: false,
    filePath: result.filePath,
    size: buf.length
  };
});

ipcMain.handle('pdf:save-multiple', async (_event, { files }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Elegir carpeta de destino para los archivos PDF',
    properties: ['openDirectory', 'createDirectory']
  });

  if (result.canceled || !result.filePaths.length) {
    return { canceled: true };
  }

  const dir = result.filePaths[0];
  const savedPaths = [];

  for (const file of files) {
    // Sanitize filename and prevent collisions
    const safeName = file.name.replace(/[<>:"/\\|?*]+/g, '_');
    let targetPath = path.join(dir, safeName);
    let counter = 1;
    const ext = path.extname(safeName);
    const stem = path.basename(safeName, ext);
    while (fs.existsSync(targetPath)) {
      targetPath = path.join(dir, `${stem}_${counter}${ext}`);
      counter += 1;
    }
    await fsp.writeFile(targetPath, Buffer.from(file.bytes));
    savedPaths.push(targetPath);
  }

  return {
    canceled: false,
    folderPath: dir,
    savedPaths,
    count: savedPaths.length
  };
});

ipcMain.handle('shell:open-path', async (_event, targetPath) => {
  if (!targetPath) return { ok: false };
  const errMsg = await shell.openPath(targetPath);
  return { ok: !errMsg, error: errMsg || null };
});

ipcMain.handle('shell:show-in-folder', async (_event, targetPath) => {
  if (!targetPath) return { ok: false };
  shell.showItemInFolder(targetPath);
  return { ok: true };
});

ipcMain.handle('app:get-info', () => ({
  name: app.getName(),
  version: app.getVersion(),
  platform: process.platform
}));

// Single-instance lock
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerAppProtocol();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
