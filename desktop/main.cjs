/** Windows app: runs the shop's host server and shows the same screens as the phone and web app. */
const { app, BrowserWindow, Menu, dialog, shell, session, powerSaveBlocker, clipboard } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHost } = require('./server.cjs');
const { computerId } = require('./licence.cjs');
const publicKey = require('./licence-public.cjs');

const PORT = 4800; // fixed: the phones connect to it, and the screens' saved data belongs to this address
if (!app.requestSingleInstanceLock()) app.exit(0);

let win, host, quitting = false;
const dataDir = () => path.join(app.getPath('userData'), 'host');
const backupDir = () => path.join(app.getPath('documents'), 'MjTech POS Backups');
const addresses = () => Object.values(os.networkInterfaces()).flat()
  .filter(a => a && a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map(a => `${a.address}:${PORT}`);
const today = () => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
// e.g. "Mike's Bar_1A2B3C4D5E6F_2026-12-31.db": letters Windows does not allow in file names are replaced
const shopPart = () => (host.shopNames().join(' + ').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').trim().slice(0, 60) || 'No shop yet');
const backupName = () => `${shopPart()}_${host.licence.id}_${today()}.db`;

function dailyBackup() {
  try {
    const file = path.join(backupDir(), backupName());
    host.backup(file); // today's copy is refreshed each time
    // only this computer's daily copies are tidied, oldest date first: stored backups of other shops are left alone
    const mine = new RegExp(`_${host.licence.id}_(\\d{4}-\\d\\d-\\d\\d)\\.db$`);
    const old = fs.readdirSync(backupDir()).filter(f => mine.test(f)).sort((a, b) => a.match(mine)[1].localeCompare(b.match(mine)[1])).slice(0, -30);
    old.forEach(f => fs.rmSync(path.join(backupDir(), f)));
  } catch (e) { console.error('[backup]', e); }
}

const info = (message, detail) => dialog.showMessageBox(win, { type: 'info', message, detail });

function licenceInfo() {
  const s = host.licence.status();
  info(`Computer ID: ${host.licence.id}`, `${s.trial ? 'Free trial' : 'Paid'} until ${s.paid_until}.${s.suspended ? ' Sales are locked.' : ''}`);
}

function activate() {
  try { const until = host.licence.activate(clipboard.readText()); win.reload(); info('Licence accepted', `Paid until ${until}. Phones unlock within 5 minutes.`); }
  catch (e) { dialog.showErrorBox('Licence not accepted', `${e.message}\nCopy the whole code, then choose this again.`); }
}

async function backupNow() {
  const { filePath } = await dialog.showSaveDialog(win, { defaultPath: backupName(), filters: [{ name: 'MjTech backup', extensions: ['db'] }] });
  if (!filePath) return;
  try { host.backup(filePath); info('Backup saved', filePath); }
  catch (e) { dialog.showErrorBox('Backup failed', e.message); }
}

async function restore() {
  const { filePaths } = await dialog.showOpenDialog(win, { defaultPath: backupDir(), filters: [{ name: 'MjTech backup', extensions: ['db'] }], properties: ['openFile'] });
  if (!filePaths[0]) return;
  const ok = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancel', 'Restore'], cancelId: 0, defaultId: 0,
    message: 'Replace all shop records with this backup?', detail: 'Anything entered after the backup was made will be lost. A copy of the current records is saved first.' });
  if (ok.response !== 1) return;
  try {
    const { DatabaseSync } = require('node:sqlite');
    const check = new DatabaseSync(filePaths[0], { readOnly: true });
    check.prepare('SELECT COUNT(*) FROM users').get(); check.prepare('SELECT COUNT(*) FROM docs').get();
    check.close();
    host.backup(path.join(backupDir(), `before-restore_${shopPart()}_${host.licence.id}_${Date.now()}.db`));
    quitting = true;
    win.destroy();
    await host.stop();
    for (const extra of ['-wal', '-shm']) fs.rmSync(path.join(dataDir(), 'host.db' + extra), { force: true });
    fs.copyFileSync(filePaths[0], path.join(dataDir(), 'host.db'));
    await session.defaultSession.clearStorageData(); // the screens reload everything from the restored records
    app.relaunch(); app.exit(0);
  } catch (e) { dialog.showErrorBox('Could not restore', e.message); if (quitting) { app.relaunch(); app.exit(0); } }
}

function menu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Host', submenu: [
      { label: 'Address for phones', click: () => info('On each phone, type this address', addresses().join('\n') || 'This computer is not on a network. Connect it to the MiFi.') },
      { label: 'Owner recovery code', click: () => info(host.recoveryCode(), 'Write this down and keep it away from staff. It resets the owner password on this computer.') },
      { type: 'separator' },
      { label: 'Licence and computer ID', click: licenceInfo },
      { label: 'Activate the copied licence code', click: activate },
      { type: 'separator' },
      { label: 'Back up now…', click: backupNow },
      { label: 'Restore a backup…', click: restore },
      { label: 'Open backup folder', click: () => { fs.mkdirSync(backupDir(), { recursive: true }); shell.openPath(backupDir()); } },
      { type: 'separator' },
      { role: 'quit' },
    ] },
    { role: 'editMenu' },
    { role: 'viewMenu' },
  ]));
}

function createWindow() {
  win = new BrowserWindow({ width: 1280, height: 800, title: 'MjTech POS', icon: path.join(__dirname, '../public/icons/icon-512.png'),
    webPreferences: { contextIsolation: true, sandbox: true } });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('tel:')) shell.openExternal(url); // WhatsApp, support links
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${PORT}/`)) e.preventDefault(); });
  win.loadURL(`http://127.0.0.1:${PORT}/`);
}

app.on('second-instance', () => { if (win) { win.restore(); win.focus(); } });
app.whenReady().then(async () => {
  host = createHost({ dataDir: dataDir(), webDir: path.join(__dirname, '../dist'), port: PORT, publicKey, computerId: computerId() });
  try { await host.start(); }
  catch (e) { dialog.showErrorBox('MjTech POS could not start', e.code === 'EADDRINUSE' ? `Another program is using port ${PORT}.` : e.message); return app.exit(1); }
  powerSaveBlocker.start('prevent-app-suspension'); // phones must be able to reach it
  dailyBackup();
  setInterval(dailyBackup, 60 * 60000);
  menu();
  createWindow();
});
app.on('window-all-closed', () => { if (!quitting) app.quit(); });
app.on('before-quit', () => { if (host && !quitting) dailyBackup(); });
