'use strict';

const { app, BrowserWindow, Menu, session } = require('electron');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

// HTTPS interno para workers, IndexedDB y portapapeles. No hay servidor ni puerto.
const origin = 'https://tacv.invalid';
const mime = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
    '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png', '.dcm': 'application/dicom',
};
const csp = [
    "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "worker-src 'self'",
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
    "font-src 'self'", "connect-src 'self'", "base-uri 'none'",
    "form-action 'none'", "frame-ancestors 'none'",
].join('; ');

async function asset(request) {
    const url = new URL(request.url);
    const file = url.pathname.slice(1);
    const type = mime[path.extname(file)];
    if (url.origin !== origin || request.method !== 'GET' || !type ||
        !/^[a-zA-Z0-9_./-]+$/.test(file) || file.includes('..') || file.startsWith('/')) {
        return new Response(null, { status: 403 });
    }
    try {
        const data = await readFile(path.join(__dirname, 'viewer', file));
        return new Response(data, { headers: {
            'Content-Type': type, 'Content-Security-Policy': csp,
            'X-Content-Type-Options': 'nosniff',
        } });
    } catch {
        return new Response(null, { status: 404 });
    }
}

app.whenReady().then(() => {
    // La biblioteca y el historial de esta demo no se conservan entre sesiones.
    const demo = session.fromPartition('demo', { cache: false });
    demo.protocol.handle('https', asset);
    demo.webRequest.onBeforeRequest((details, done) => {
        const url = new URL(details.url);
        done({ cancel: url.origin !== origin && url.protocol !== 'data:' });
    });
    demo.setPermissionRequestHandler((_contents, permission, done) =>
        done(permission === 'clipboard-sanitized-write'));

    Menu.setApplicationMenu(Menu.buildFromTemplate([
        { role: 'appMenu' }, { role: 'editMenu' },
        { label: 'Vista', submenu: [
            { label: 'Volver al inicio', accelerator: 'CmdOrCtrl+R', role: 'reload' },
            { role: 'togglefullscreen' },
        ] },
        { role: 'windowMenu' },
    ]));
    const win = new BrowserWindow({
        width: 1280, height: 800, backgroundColor: '#0f172a',
        webPreferences: { session: demo, sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    win.webContents.on('will-navigate', event => event.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    return win.loadURL(origin + '/index.html');
}).catch(error => { console.error(error); app.exit(1); });

app.on('window-all-closed', () => app.quit());
