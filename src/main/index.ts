import { app, BrowserWindow, clipboard, ipcMain } from 'electron';
import path from 'path';
import type { BridgeConnection, DeviceTypeId } from '../shared/devicePresets';
import { BridgeController } from './bridge';
import { useViteDevServer } from './paths';
import type { AppSettings, BridgeSnapshot } from '../shared/types';

let win: BrowserWindow | null = null;
let bridge: BridgeController;
/** 종료 중에는 stop→push→webContents.send 를 건너뛴다 (Object has been destroyed 방지) */
let quitting = false;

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

  win.on('closed', () => {
    win = null;
  });

  if (useViteDevServer()) {
    void win.loadURL('http://127.0.0.1:5173');
  } else {
    void win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  }
}

function broadcast(snap: BridgeSnapshot): void {
  if (quitting || !win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.send('bridge:update', snap);
  } catch {
    /* 창/웹콘텐츠가 이미 파괴된 경우 무시 */
  }
}

/** JPEG 프레임만 전송 — 전체 BridgeSnapshot 직렬화 없이 연속 프리뷰 */
function broadcastPreview(channelId: string, jpeg: string): void {
  if (quitting || !win || win.isDestroyed()) return;
  const wc = win.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    wc.send('bridge:preview', { id: channelId, jpeg });
  } catch {
    /* 창/웹콘텐츠가 이미 파괴된 경우 무시 */
  }
}

app.whenReady().then(async () => {
  bridge = new BridgeController(broadcast, broadcastPreview);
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
  ipcMain.handle('bridge:refreshNetwork', () => bridge.refreshNetwork());
  ipcMain.handle('bridge:login', (_e, id: string, password: string) => bridge.login(id, password));
  ipcMain.handle('bridge:logout', () => bridge.logout());
  ipcMain.handle('bridge:selectIntercomRoom', (_e, roomId: string) => bridge.selectIntercomRoom(roomId));
  ipcMain.handle('bridge:copy', (_e, text: string) => {
    clipboard.writeText(text);
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

/** 종료 순서: before-quit → 브리지 정지(무푸시) → 창 파괴. window-all-closed는 중복 stop 생략 */
app.on('before-quit', () => {
  if (quitting) return;
  quitting = true;
  bridge?.stop({ emit: false });
});

app.on('window-all-closed', () => {
  if (!quitting) {
    quitting = true;
    bridge?.stop({ emit: false });
  }
  win = null;
  if (process.platform !== 'darwin') app.quit();
});
