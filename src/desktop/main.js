'use strict';
const { app, BrowserWindow, ipcMain, shell, Menu, nativeTheme, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const pkg = require('./package.json');

app.setName('Ink Saver');
if (!app.requestSingleInstanceLock()) app.quit();

// ---------- self-update ----------
// The app's screens live in one HTML file. New versions are published as a signed manifest
// (update.json) next to the HTML file; only files signed with the Ink Saver update key are used.
const SHELL_VERSION = pkg.shellVersion;            // this app bundle (main.js / preload.js)
const BUNDLED_VERSION = pkg.contentVersion;        // the HTML shipped inside the bundle
const UPDATE_BASE = pkg.updateBase || '';          // e.g. https://raw.githubusercontent.com/<user>/ink-saver/main/
const RELEASES_URL = pkg.releasesUrl || '';
const UPDATE_KEY = crypto.createPublicKey(pkg.updatePublicKey);
const updDir = () => path.join(app.getPath('userData'), 'updates');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

function signatureOk(m) {
  try {
    if (!Number.isInteger(m.version) || !Number.isInteger(m.minShell) || typeof m.sha256 !== 'string' || typeof m.sig !== 'string') return false;
    if (typeof m.file !== 'string' || !/^[\w.-]+\.html$/.test(m.file)) return false;
    const msg = Buffer.from(['inksaver-update', m.version, m.file, m.sha256, m.minShell, m.notes || ''].join('\n'));
    return crypto.verify(null, msg, UPDATE_KEY, Buffer.from(m.sig, 'base64'));
  } catch (e) { return false; }
}
// the newest verified update already on this Mac, or the HTML inside the bundle
function currentContent() {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(updDir(), 'current.json'), 'utf8'));
    if (m.version > BUNDLED_VERSION && m.minShell <= SHELL_VERSION && signatureOk(m)) {
      const p = path.join(updDir(), m.file);
      if (sha256(fs.readFileSync(p)) === m.sha256) return { file: p, version: m.version };
    }
  } catch (e) { /* nothing downloaded yet, or it did not check out */ }
  return { file: path.join(__dirname, 'index.html'), version: BUNDLED_VERSION };
}

let loaded = null;           // what the window is showing
let pending = null;          // a verified update waiting for a restart
let shellNeeded = null;      // an update that needs a newer Mac app

async function checkForUpdate() {
  if (!UPDATE_BASE) return 'none';
  try {
    const res = await net.fetch(UPDATE_BASE + 'update.json?t=' + Date.now(), { cache: 'no-store' });
    if (!res.ok) return 'offline';
    const m = await res.json();
    const have = Math.max(loaded ? loaded.version : 0, pending ? pending.version : 0);
    if (!signatureOk(m) || m.version <= have) return pending ? 'ready' : 'none';
    if (m.minShell > SHELL_VERSION) { shellNeeded = m; notify(); return 'shell'; }
    const body = Buffer.from(await (await net.fetch(UPDATE_BASE + m.file, { cache: 'no-store' })).arrayBuffer());
    if (sha256(body) !== m.sha256) return 'offline';
    fs.mkdirSync(updDir(), { recursive: true });
    const tmp = path.join(updDir(), m.file + '.part');
    fs.writeFileSync(tmp, body);
    fs.renameSync(tmp, path.join(updDir(), m.file));
    fs.writeFileSync(path.join(updDir(), 'current.json'), JSON.stringify(m));
    // tidy away older downloaded versions
    for (const f of fs.readdirSync(updDir())) if (/^ink-saver-\d+\.html$/.test(f) && f !== m.file) fs.rmSync(path.join(updDir(), f), { force: true });
    pending = { version: m.version, notes: m.notes || '' };
    notify();
    return 'ready';
  } catch (e) { return 'offline'; /* offline or the update server is unreachable: try again later */ }
}
function notify() {
  if (!win || win.isDestroyed()) return;
  if (pending) win.webContents.send('ink:update', { kind: 'ready', version: pending.version, notes: pending.notes });
  else if (shellNeeded) win.webContents.send('ink:update', { kind: 'shell', version: shellNeeded.version, notes: shellNeeded.notes || '', url: RELEASES_URL });
}

// ---------- window ----------
let win = null;
const printDir = path.join(app.getPath('temp'), 'Ink Saver print');

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 920, minWidth: 420, minHeight: 520,
    title: 'Ink Saver',
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111214' : '#ffffff',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: false },
  });
  win.once('ready-to-show', () => win.show());
  loaded = currentContent();
  win.loadFile(loaded.file);
  win.webContents.on('did-finish-load', notify);
  // links open in the normal web browser; the app window never navigates away
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { e.preventDefault(); if (/^https:\/\//.test(url)) shell.openExternal(url); });
  win.on('closed', () => { win = null; });
}

const fromApp = (e) => !!(e.senderFrame && e.senderFrame.url.startsWith('file://'));
function cleanName(name) {
  let n = String(name || 'document.pdf').replace(/[\/\\:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);
  if (!/\.pdf$/i.test(n)) n += '.pdf';
  return n;
}
function freePath(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name), i = 2;
  while (fs.existsSync(p)) p = path.join(dir, base + ' ' + i++ + ext);
  return p;
}

ipcMain.handle('ink:save', async (e, name, data) => {
  if (!fromApp(e)) throw new Error('refused');
  const p = freePath(app.getPath('downloads'), cleanName(name));
  await fs.promises.writeFile(p, Buffer.from(data));
  return { path: p, name: path.basename(p) };
});
ipcMain.handle('ink:print', async (e, name, data) => {
  if (!fromApp(e)) throw new Error('refused');
  await fs.promises.mkdir(printDir, { recursive: true });
  const p = path.join(printDir, cleanName(name));
  await fs.promises.writeFile(p, Buffer.from(data));
  const err = await shell.openPath(p); // opens in Preview (or the default PDF app)
  if (err) throw new Error(err);
  return true;
});
ipcMain.handle('ink:reveal', (e, p) => {
  if (!fromApp(e)) return;
  if (typeof p === 'string' && path.resolve(p).startsWith(app.getPath('downloads'))) shell.showItemInFolder(p);
});
ipcMain.handle('ink:info', () => ({ shell: SHELL_VERSION, content: loaded ? loaded.version : BUNDLED_VERSION }));
ipcMain.handle('ink:restart', (e) => {
  if (!fromApp(e) || !win) return;
  loaded = currentContent();
  pending = null;
  win.loadFile(loaded.file);
});
ipcMain.handle('ink:check', () => checkForUpdate());
ipcMain.handle('ink:open-releases', () => { if (/^https:\/\//.test(RELEASES_URL)) shell.openExternal(RELEASES_URL); });

app.whenReady().then(() => {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { role: 'windowMenu' },
  ]));
  createWindow();
  setTimeout(checkForUpdate, 3000);
  setInterval(checkForUpdate, 4 * 60 * 60 * 1000);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('will-quit', () => { try { fs.rmSync(printDir, { recursive: true, force: true }); } catch (e) {} });
