/**
 * Copyright (c) 2026 anyplan75. All rights reserved.
 */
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
  mintQrTicket: (
    connectionId: string,
  ): Promise<{ ticketId: string; redeemBaseUrl: string; expiresAtMs: number } | null> =>
    ipcRenderer.invoke('bridge:mintQrTicket', connectionId),
  onUpdate: (cb: (s: BridgeSnapshot) => void): (() => void) => {
    const listener = (_: Electron.IpcRendererEvent, snap: BridgeSnapshot) => cb(snap);
    ipcRenderer.on('bridge:update', listener);
    return () => ipcRenderer.removeListener('bridge:update', listener);
  },
  copyText: (text: string): Promise<void> => ipcRenderer.invoke('bridge:copy', text),
});
