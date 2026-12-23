import { MapViewPreferences, validatedMapView } from './map-view-preferences';

describe('Live tracking map view preferences', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('accepts only finite camera coordinates inside PH bounds and existing MapLibre zoom limits', () => {
    expect(validatedMapView({ center: [123.9, 10.3], zoom: 12.25 })).toEqual({ center: [123.9, 10.3], zoom: 12.25 });
    for (const view of [
      null, {}, { center: [123.9, 10.3, 0], zoom: 12 }, { center: [10.3, 123.9], zoom: 12 },
      { center: [115, 12], zoom: 12 }, { center: [122, 23], zoom: 12 }, { center: [122, NaN], zoom: 12 },
      { center: [122, 12], zoom: Infinity }, { center: [122, 12], zoom: 23 }, { center: [122, 12], zoom: -3 },
      { center: ['122', 12], zoom: 5 }, { center: [122, 12], zoom: '5' },
    ]) expect(validatedMapView(view)).toBeNull();
  });

  function fakeStorage() {
    const records = new Map<string, unknown>();
    const ctl = { abort: false, denyOpen: false };
    const close = vi.fn();
    const open = vi.fn(() => {
      if (ctl.denyOpen) throw new Error('Unavailable');
      const db = {
        close,
        transaction: () => {
          const tx = {
            oncomplete: () => undefined, onerror: () => undefined, onabort: () => undefined, abort: () => undefined,
            objectStore: () => ({
              get: (key: string) => invoke(() => records.get(key)),
              put: (value: unknown, key: string) => invoke(() => records.set(key, value)),
              delete: (key: string) => invoke(() => records.delete(key)),
            }),
          };
          function invoke(action: () => unknown) {
            const request: { result: unknown } = { result: undefined };
            queueMicrotask(() => {
              if (ctl.abort) tx.onabort();
              else { request.result = action(); tx.oncomplete(); }
            });
            return request;
          }
          return tx;
        },
      };
      const request = { result: db, onsuccess: () => undefined };
      queueMicrotask(() => request.onsuccess());
      return request;
    });
    vi.stubGlobal('indexedDB', { open });
    return { records, ctl, close, open };
  }

  it('saves only a validated explicit camera; restores per account and reset deletes just that account', async () => {
    const { records, close } = fakeStorage();
    const store = new MapViewPreferences();
    const a = { center: [123.9, 10.3] as [number, number], zoom: 12.5 };
    const b = { center: [121, 14] as [number, number], zoom: 9 };
    expect(await store.read('a')).toEqual({ kind: 'missing' });
    await store.save('a', a); await store.save('b', b);
    expect(records.get('account:a')).toEqual({ version: 1, ...a });
    expect(await store.read('a')).toEqual({ kind: 'saved', view: a });
    expect(await store.read('b')).toEqual({ kind: 'saved', view: b });
    await store.reset('a');
    expect(await store.read('a')).toEqual({ kind: 'missing' });
    expect(await store.read('b')).toEqual({ kind: 'saved', view: b });
    expect(close).toHaveBeenCalledTimes(8);
  });

  it('does not use corrupt or unversioned data, rejects an invalid save before opening IndexedDB', async () => {
    const { records, open } = fakeStorage();
    const store = new MapViewPreferences();
    records.set('account:a', { version: 1, center: [0, 0], zoom: 30 });
    expect(await store.read('a')).toEqual({ kind: 'invalid' });
    records.set('account:a', { center: [122, 12], zoom: 5 });
    expect(await store.read('a')).toEqual({ kind: 'invalid' });
    await expect(store.save('a', { center: [0, 0], zoom: 50 })).rejects.toThrow('Invalid map view');
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('rejects unavailable storage or aborted transactions and never reports successful writes', async () => {
    const { ctl, records } = fakeStorage();
    const store = new MapViewPreferences();
    ctl.denyOpen = true;
    await expect(store.read('a')).rejects.toThrow('Map view storage unavailable');
    ctl.denyOpen = false; ctl.abort = true;
    await expect(store.save('a', { center: [122, 12], zoom: 5 })).rejects.toThrow('storage operation failed');
    await expect(store.reset('a')).rejects.toThrow('storage operation failed');
    expect(records.size).toBe(0);
  });
});
