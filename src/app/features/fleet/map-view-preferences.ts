import { Injectable } from '@angular/core';
import { PH_BOUNDS } from './live-tracking.model';

export interface MapView { center: [number, number]; zoom: number }
export type MapViewRead = { kind: 'saved'; view: MapView } | { kind: 'missing' | 'invalid' };

export const MAP_DEFAULT_VIEW: MapView = { center: [122, 12], zoom: 5 };
export const MAP_VIEW_DB = 'valryde-admin-live-map-view';
export const MAP_VIEW_STORE = 'views';
const SCHEMA_VERSION = 1;
const STORAGE_TIMEOUT_MS = 2500;

// The MapLibre defaults are -2 and 22. The existing PH maxBounds may further constrain
// the actual viewport; never modify map limits in order to apply a preference.
export function validatedMapView(value: unknown): MapView | null {
  if (!value || typeof value !== 'object' || !('center' in value) || !('zoom' in value)) return null;
  const { center, zoom } = value;
  if (!Array.isArray(center) || center.length !== 2 || typeof zoom !== 'number' ||
      !Number.isFinite(zoom) || zoom < -2 || zoom > 22) return null;
  const [lng, lat] = center as unknown[];
  if (typeof lng !== 'number' || typeof lat !== 'number' || !Number.isFinite(lng) || !Number.isFinite(lat) ||
      lng < PH_BOUNDS[0][0] || lng > PH_BOUNDS[1][0] || lat < PH_BOUNDS[0][1] || lat > PH_BOUNDS[1][1]) return null;
  return { center: [lng, lat], zoom };
}

function accountKey(accountId: string): string {
  // Only the opaque application account ID is used, not email, name, token, GPS or fleet data.
  if (!accountId.trim() || accountId.length > 128) throw new Error('No valid account scope');
  return 'account:' + accountId;
}

@Injectable({ providedIn: 'root' })
export class MapViewPreferences {
  async read(accountId: string): Promise<MapViewRead> {
    const data: unknown = await this.transaction('readonly', store => store.get(accountKey(accountId)));
    if (data === undefined) return { kind: 'missing' };
    if (!data || typeof data !== 'object' || !('version' in data) || data.version !== SCHEMA_VERSION) return { kind: 'invalid' };
    const view = validatedMapView(data);
    return view ? { kind: 'saved', view } : { kind: 'invalid' };
  }

  async save(accountId: string, value: MapView): Promise<void> {
    const view = validatedMapView(value);
    if (!view) throw new Error('Invalid map view');
    await this.transaction('readwrite', store => store.put({ version: SCHEMA_VERSION, ...view }, accountKey(accountId)));
  }

  async reset(accountId: string): Promise<void> {
    await this.transaction('readwrite', store => store.delete(accountKey(accountId)));
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const complete = (db?: IDBDatabase) => {
        if (settled) { db?.close(); return; }
        settled = true; clearTimeout(timer);
        if (db) resolve(db); else reject(new Error('Map view storage unavailable'));
      };
      const timer = setTimeout(() => complete(), STORAGE_TIMEOUT_MS);
      try {
        const request = globalThis.indexedDB.open(MAP_VIEW_DB, SCHEMA_VERSION);
        request.onupgradeneeded = () => {
          if (settled) { request.transaction?.abort(); return; }
          if (!request.result.objectStoreNames.contains(MAP_VIEW_STORE)) request.result.createObjectStore(MAP_VIEW_STORE);
        };
        request.onerror = request.onblocked = () => complete();
        request.onsuccess = () => complete(request.result);
      } catch { complete(); }
    });
  }

  private async transaction<T>(mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.open();
    try {
      return await new Promise<T>((resolve, reject) => {
        let tx: IDBTransaction | undefined;
        let request: IDBRequest<T> | undefined;
        let settled = false;
        const fail = () => {
          if (settled) return;
          settled = true; clearTimeout(timer); reject(new Error('Map view storage operation failed'));
        };
        const timer = setTimeout(() => { try { tx?.abort(); } catch { /* already finished */ } fail(); }, STORAGE_TIMEOUT_MS);
        try {
          tx = db.transaction(MAP_VIEW_STORE, mode);
          tx.onabort = tx.onerror = fail;
          tx.oncomplete = () => {
            if (settled) return;
            settled = true; clearTimeout(timer);
            if (request) resolve(request.result); else reject(new Error('Missing map view request'));
          };
          // Resolve only when the transaction successfully commits, not when put/get reports success.
          request = operation(tx.objectStore(MAP_VIEW_STORE));
        } catch { try { tx?.abort(); } catch { /* already finished */ } fail(); }
      });
    } finally { db.close(); }
  }
}
