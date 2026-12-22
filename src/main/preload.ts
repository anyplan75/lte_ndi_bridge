import { contextBridge, ipcRenderer } from 'electron';
import type { BridgeConnection, DeviceTypeId } from '../shared/devicePresets';
import type { AppSettings, BridgeSnapshot } from '../shared/types';

contextBridge.exposeInMainWorld('lteBridge', {
  getState: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:get'),
  updateSettings: (partial: Partial<AppSettings>): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:update', partial),
  start: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:start'),
  stop: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:stop'),
  addConnection: (
    deviceType: DeviceTypeId,
    overrides?: Partial<BridgeConnection>,
  ): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:addConnection', deviceType, overrides),
  updateConnection: (id: string, patch: Partial<BridgeConnection>): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:updateConnection', id, patch),
  removeConnection: (id: string): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:removeConnection', id),
  selectConnection: (id: string): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:selectConnection', id),
  refreshNetwork: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:refreshNetwork'),
  login: (id: string, password: string): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:login', id, password),
  logout: (): Promise<BridgeSnapshot> => ipcRenderer.invoke('bridge:logout'),
  selectIntercomRoom: (roomId: string): Promise<BridgeSnapshot> =>
    ipcRenderer.invoke('bridge:selectIntercomRoom', roomId),
  onUpdate: (cb: (s: BridgeSnapshot) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, snap: BridgeSnapshot) => cb(snap);
    ipcRenderer.on('bridge:update', listener);
    return () => ipcRenderer.removeListener('bridge:update', listener);
  },
  /** 연속 JPEG 프리뷰 (전체 스냅샷과 분리) */
  onPreview: (cb: (id: string, jpeg: string) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, payload: { id: string; jpeg: string }) => {
      if (payload?.id && payload?.jpeg) cb(payload.id, payload.jpeg);
    };
    ipcRenderer.on('bridge:preview', listener);
    return () => ipcRenderer.removeListener('bridge:preview', listener);
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('bridge:copy', text),
});
