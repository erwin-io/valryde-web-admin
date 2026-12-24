import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import type { Position } from './geometry-editor.utils';
import type { RoadNetworkRoute } from './road-network-graph';

export interface PreparedRoadNetwork { region: 'cebu'; sha256: string; bytes: number; sourceDate: string }
export interface ActiveRoadNetwork extends PreparedRoadNetwork { version: string; url: string }
export interface RoadNetworkStatus {
  available: boolean; active: ActiveRoadNetwork | null; prepared: PreparedRoadNetwork | null; attribution: string;
}
export interface RoadMatch { covered: boolean; route: RoadNetworkRoute | null }

const MAX_BYTES = 10_000_000;
const DB = 'valryde-cebu-road-network';
const STORE = 'packages';

export function validActive(value: ActiveRoadNetwork): boolean {
  if (!value || value.region !== 'cebu' || !/^[a-f0-9]{64}$/.test(value.sha256) ||
      !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > MAX_BYTES ||
      !/^\d{4}-\d{2}-\d{2}$/.test(value.sourceDate) || !/^\d+$/.test(value.version)) return false;
  try {
    const url = new URL(value.url);
    return url.origin === 'https://res.cloudinary.com' && !url.username && !url.password && !url.search && !url.hash &&
      new RegExp('^/[a-zA-Z0-9_-]+/raw/upload/v' + value.version + '/valryde/road-network/cebu-current\\.json$').test(url.pathname);
  } catch { return false; }
}

export async function validPackage(bytes: ArrayBuffer, active: ActiveRoadNetwork): Promise<boolean> {
  if (bytes.byteLength !== active.bytes) return false;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2,'0')).join('') === active.sha256;
}

async function cache<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => { settled = true; reject(new Error('Cache unavailable')); }, 2500);
    try {
      const req = indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
      req.onsuccess = () => { clearTimeout(timer); if (settled) req.result.close(); else { settled = true; resolve(req.result); } };
      req.onerror = req.onblocked = () => { clearTimeout(timer); settled = true; reject(new Error('Cache unavailable')); };
    } catch { clearTimeout(timer); reject(new Error('Cache unavailable')); }
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = action(tx.objectStore(STORE));
      const timer = setTimeout(() => { try {tx.abort();} catch { /* already complete */ } reject(new Error('Cache timeout')); }, 3000);
      tx.oncomplete = () => { clearTimeout(timer); resolve(req.result); };
      tx.onerror = tx.onabort = () => { clearTimeout(timer); reject(new Error('Cache failed')); };
    });
  } finally { db.close(); }
}

async function download(active: ActiveRoadNetwork): Promise<ArrayBuffer> {
  if (!validActive(active)) throw new Error('Invalid road manifest');
  try {
    const stored = await cache('readonly', store => store.get('cebu')) as { sha256?: string; bytes?: ArrayBuffer } | undefined;
    if (stored?.sha256 === active.sha256 && stored.bytes instanceof ArrayBuffer && await validPackage(stored.bytes, active)) return stored.bytes;
  } catch { /* the approved file can still be read directly */ }
  const response = await fetch(active.url, {credentials:'omit', redirect:'error', signal:AbortSignal.timeout(20000)});
  if (!response.ok || !response.body) throw new Error('Road package unavailable');
  const reader = response.body.getReader(), chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if(next.done) break;
      size += next.value.byteLength;
      if (size > active.bytes || size > MAX_BYTES) throw new Error('Road package too large');
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  if (!await validPackage(bytes.buffer, active)) throw new Error('Road package failed integrity validation');
  try { await cache('readwrite', store => store.put({ sha256:active.sha256, bytes:bytes.buffer },'cebu')); } catch { /* optional local cache */ }
  return bytes.buffer;
}

interface WorkerResponse { id:number; ok:boolean; covered?:boolean; route?:RoadNetworkRoute|null }
export class RoadNetworkSession {
  private id=0;
  private pending = new Map<number,{resolve:(value:WorkerResponse)=>void; reject:(reason:Error)=>void; timer:ReturnType<typeof setTimeout>}>();
  private closed=false;
  constructor(private readonly worker: Worker, readonly active: ActiveRoadNetwork) {
    worker.onmessage = (event:MessageEvent<WorkerResponse>) => {
      const response=event.data, entry=this.pending.get(response.id);
      if (!entry) return;
      this.pending.delete(response.id); clearTimeout(entry.timer);
      if(response.ok) entry.resolve(response); else entry.reject(new Error('Road graph unavailable'));
    };
    worker.onerror=()=>this.close();
  }
  private request(data: Record<string,unknown>, timeout:number, transfer: Transferable[]=[]):Promise<WorkerResponse> {
    if(this.closed) return Promise.reject(new Error('Road graph closed'));
    const id=++this.id;
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(id);reject(new Error('Road calculation timed out'));this.close();},timeout);
      this.pending.set(id,{resolve,reject,timer});
      try{this.worker.postMessage({id,...data},transfer);}
      catch {clearTimeout(timer);this.pending.delete(id);reject(new Error('Road graph failed'));}
    });
  }
  async initialize(bytes:ArrayBuffer):Promise<void> {
    await this.request({kind:'init',bytes,sourceDate:this.active.sourceDate},25000,[bytes]);
  }
  async route(waypoints:Position[]):Promise<RoadMatch> {
    const result=await this.request({kind:'route',waypoints},5000);
    return {covered:result.covered===true,route:result.route??null};
  }
  close():void {
    if(this.closed)return;
    this.closed=true;
    this.worker.terminate();
    for(const item of this.pending.values()){clearTimeout(item.timer);item.reject(new Error('Road graph closed'));}
    this.pending.clear();
  }
}

@Injectable({providedIn:'root'})
export class RoadNetworkService {
  private readonly http=inject(HttpClient);
  private readonly api=inject(API_BASE_URL);
  status() { return this.http.get<RoadNetworkStatus>(`${this.api}/admin/road-network`); }
  importCebu() { return this.http.post<RoadNetworkStatus>(`${this.api}/admin/road-network/import`,{region:'cebu'}); }
  async open():Promise<RoadNetworkSession|null> {
    let session:RoadNetworkSession|undefined;
    try {
      const status=await firstValueFrom(this.status());
      if(!status.available||!status.active||typeof Worker==='undefined'||!validActive(status.active)) return null;
      const bytes=await download(status.active);
      session=new RoadNetworkSession(new Worker(new URL('./road-network.worker',import.meta.url),{type:'module'}),status.active);
      await session.initialize(bytes);
      return session;
    } catch {session?.close();return null;}
  }
}
