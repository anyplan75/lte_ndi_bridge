import { contextBridge, ipcRenderer } from 'electron';
import type { AppSettings, BridgeSnapshot } from '../shared/types';

contextBridge.exposeInMainWorld('lteBridge', {
  getState: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:get'),
  updateSettings: (partial: Partial<AppSettings>): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:update', partial),
  start: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:start'),
  stop: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:stop'),
  onUpdate: (cb: (s: BridgeSnapshot) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, snap: BridgeSnapshot) => cb(snap);
    ipcRenderer.on('bridge:update', listener);
    return () => ipcRenderer.removeListener('bridge:update', listener);
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('bridge:copy', text),
});
