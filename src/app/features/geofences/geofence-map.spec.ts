import { TestBed } from '@angular/core/testing';
import type { Map } from 'maplibre-gl';
import { LngLat } from 'maplibre-gl';
import { GEOFENCE_MAP_FACTORY, GeofenceMap, geofenceFeatures } from './geofence-map';
import { circleRing } from './geofence.model';

describe('geofence map picker', () => {
  function setup() {
    const handlers = new MapStubHandlers();
    const source = { setData: vi.fn() };
    const map = {
      on: (type: string, callback: (event?: unknown) => void) => handlers.set(type, callback),
      once: (type: string, callback: (event?: unknown) => void) => handlers.set(type, callback),
      addSource: vi.fn(), addLayer: vi.fn(), getSource: () => source, flyTo: vi.fn(), fitBounds: vi.fn(), remove: vi.fn(),
    };
    const factory = vi.fn(() => map as unknown as Map);
    TestBed.configureTestingModule({ imports: [GeofenceMap], providers: [{ provide: GEOFENCE_MAP_FACTORY, useValue: factory }] });
    const fixture = TestBed.createComponent(GeofenceMap);
    fixture.componentRef.setInput('mode', 'Circle');
    fixture.componentRef.setInput('points', [[123.88, 10.3]]);
    const picked = vi.fn();
    fixture.componentInstance.picked.subscribe(picked);
    fixture.detectChanges();
    return { fixture, map, factory, handlers, source, picked };
  }

  it('emits actual clicked longitude and latitude and updates geometry source', async () => {
    const { fixture, map, factory, handlers, source, picked } = setup();
    expect(factory).toHaveBeenCalledOnce();
    handlers.emit('load');
    expect(map.addSource).toHaveBeenCalledWith('geofence-draft', expect.objectContaining({ type: 'geojson' }));
    handlers.emit('click', { lngLat: new LngLat(123.91, 10.31) });
    expect(picked).toHaveBeenCalledWith([123.91, 10.31]);
    fixture.componentRef.setInput('points', [[123.91, 10.31]]);
    fixture.componentRef.setInput('shape', { type: 'Circle', center: [123.91, 10.31], radiusMeters: 100 });
    await fixture.whenStable();
    expect(source.setData).toHaveBeenCalledWith(expect.objectContaining({
      features: expect.arrayContaining([expect.objectContaining({ geometry: expect.objectContaining({ type:'Polygon' }) })]),
    }));
    fixture.destroy();
    expect(map.remove).toHaveBeenCalledOnce();
  });

  it('provides an honest tile failure message, leaves manual picking available outside the map', async () => {
    const { fixture, handlers } = setup();
    handlers.emit('error');
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Continue using manual coordinates');
  });

  it('renders a genuine meter radius and an unfinished polygon without fake closure', () => {
    const ring = circleRing([123.9, 10.3], 100);
    expect(ring).toHaveLength(65);
    expect(ring[0]).toEqual(ring.at(-1));
    expect(Math.abs(ring[0][1] - 10.3) * 111195).toBeCloseTo(100, 0);
    expect(geofenceFeatures([[123, 10], [124, 10]], null).features.map(f => f.geometry.type))
      .toEqual(['Point', 'Point', 'LineString']);
  });
});

class MapStubHandlers {
  private readonly callbacks = new globalThis.Map<string,(event?: unknown) => void>();
  set(type: string, callback: (event?: unknown) => void): void { this.callbacks.set(type, callback); }
  emit(type: string, event?: unknown): void { this.callbacks.get(type)?.(event); }
}
