import { app, BrowserWindow, clipboard, ipcMain } from 'electron';
import path from 'path';
import type { BridgeConnection, DeviceTypeId } from '../shared/devicePresets';
import { BridgeController } from './bridge';
import { useViteDevServer } from './paths';
import type { AppSettings, BridgeSnapshot } from '../shared/types';

let win: BrowserWindow | null = null;
let bridge: BridgeController;

function createWindow(): void {
  win = new BrowserWindow({
    width: 980,
    height: 720,
    minWidth: 840,
    minHeight: 640,
    backgroundColor: '#0b0d12',
    title: 'LTE-NDI Bridge',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (useViteDevServer()) {
    void win.loadURL('http://127.0.0.1:5173');
  } else {
    void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }
}

function broadcast(snap: BridgeSnapshot): void {
  win?.webContents.send('bridge:update', snap);
}

app.whenReady().then(async () => {
  bridge = new BridgeController(broadcast);
  await bridge.init();

  ipcMain.handle('bridge:get', () => bridge.getSnapshot());
  ipcMain.handle('bridge:update', (_e, partial: Partial<AppSettings>) => bridge.updateSettings(partial));
  ipcMain.handle('bridge:start', () => bridge.start());
  ipcMain.handle('bridge:stop', () => bridge.stop());
  ipcMain.handle(
    'bridge:addConnection',
    (_e, deviceType: DeviceTypeId, overrides?: Partial<BridgeConnection>) =>
      bridge.addConnection(deviceType, overrides),
  );
  ipcMain.handle(
    'bridge:updateConnection',
    (_e, id: string, patch: Partial<BridgeConnection>) => bridge.updateConnection(id, patch),
  );
  ipcMain.handle('bridge:removeConnection', (_e, id: string) => bridge.removeConnection(id));
  ipcMain.handle('bridge:selectConnection', (_e, id: string) => bridge.selectConnection(id));
  ipcMain.handle('bridge:copy', (_e, text: string) => {
    clipboard.writeText(text);
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  bridge?.stop();
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  bridge?.stop();
});
