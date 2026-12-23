import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, InjectionToken, OnDestroy, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import * as maplibre from 'maplibre-gl';
import type { GeoJSONSource, Map, MapMouseEvent } from 'maplibre-gl';
import type { Feature, FeatureCollection, Geometry } from 'geojson';

import { Point, Shape, circleRing } from './geofence.model';

const SOURCE = 'geofence-draft';
const DEFAULT_CENTER: Point = [123.885, 10.3];

export function geofenceFeatures(points: Point[], shape: Shape | null): FeatureCollection<Geometry> {
  const features: Feature<Geometry>[] = points.map(point => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: point }, properties: {},
  }));
  if (shape) {
    features.push({
      type: 'Feature', properties: {}, geometry: shape.type === 'Circle'
        ? { type: 'Polygon', coordinates: [circleRing(shape.center, shape.radiusMeters)] }
        : { type: 'Polygon', coordinates: shape.coordinates },
    });
  } else if (points.length > 1) {
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points } });
  }
  return { type: 'FeatureCollection', features };
}

export type GeofenceMapFactory = (container: HTMLElement, center: Point) => Map;

/** Test seam using the real component click and source lifecycle, without requesting tiles in tests. */
export const GEOFENCE_MAP_FACTORY = new InjectionToken<GeofenceMapFactory>('GEOFENCE_MAP_FACTORY', {
  factory: () => (container, center) => {
    maplibre.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
    const map = new maplibre.Map({
      container, center, zoom: 13, style: 'https://tiles.openfreemap.org/styles/liberty',
      attributionControl: false,
      transformRequest: (url) => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
        ? { url, referrerPolicy: 'no-referrer', credentials: 'same-origin' } : { url },
    });
    map.addControl(new maplibre.AttributionControl({ compact: true }));
    map.addControl(new maplibre.NavigationControl(), 'top-right');
    return map;
  },
});

@Component({
  selector: 'app-geofence-map',
  imports: [MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section aria-label="Geofence map picker">
      <p>{{ mode() === 'Circle' ? 'Click the map to pick or move the center.' : 'Click the map to add vertices in boundary order.' }}
        You can also edit the precise coordinates below.</p>
      <div #mapHost class="map" aria-label="Interactive geofence map"></div>
      @if (issue()) { <p role="status">Basemap unavailable. Continue using manual coordinates.</p> }
      <button mat-button type="button" (click)="fit()" [disabled]="!points().length || !ready()">Center on draft</button>
    </section>
  `,
  styles: `
    :host { display:block; min-width:0; }
    .map { width:100%; height:clamp(200px, 35vh, 340px); border:1px solid var(--vr-border); border-radius:8px; overflow:hidden; }
    p { margin:4px 0 8px; font-size:14px; }
  `,
})
export class GeofenceMap implements AfterViewInit, OnDestroy {
  readonly mode = input.required<Shape['type']>();
  readonly points = input<Point[]>([]);
  readonly shape = input<Shape | null>(null);
  readonly picked = output<Point>();
  protected readonly issue = signal(false);
  protected readonly ready = signal(false);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  private readonly factory = inject(GEOFENCE_MAP_FACTORY);
  private map?: Map;

  constructor() {
    effect(() => {
      const points = this.points(), shape = this.shape();
      if (this.ready()) this.updateSource(points, shape);
    });
  }

  ngAfterViewInit(): void {
    try {
      const map = this.factory(this.host().nativeElement, this.points()[0] ?? DEFAULT_CENTER);
      this.map = map;
      map.on('error', () => this.issue.set(true));
      map.once('load', () => {
        if (this.map !== map) return;
        map.addSource(SOURCE, { type: 'geojson', data: geofenceFeatures(this.points(), this.shape()) });
        map.addLayer({ id: 'geofence-fill', type: 'fill', source: SOURCE,
          filter: ['==', ['geometry-type'], 'Polygon'], paint: { 'fill-color': '#006b67', 'fill-opacity': 0.18 } });
        map.addLayer({ id: 'geofence-outline', type: 'line', source: SOURCE,
          filter: ['!=', ['geometry-type'], 'Point'], paint: { 'line-color': '#006b67', 'line-width': 3 } });
        map.addLayer({ id: 'geofence-vertices', type: 'circle', source: SOURCE,
          filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-color': '#006b67', 'circle-radius': 6, 'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2 } });
        this.ready.set(true);
        this.fit();
      });
      map.on('click', (event: MapMouseEvent) => {
        if (!this.ready()) return;
        const { lng, lat } = Math.abs(event.lngLat.lng) > 180 ? event.lngLat.wrap() : event.lngLat;
        if (Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 90) this.picked.emit([lng, lat]);
      });
    } catch { this.issue.set(true); }
  }

  private updateSource(points: Point[], shape: Shape | null): void {
    const source = this.map?.getSource<GeoJSONSource>(SOURCE);
    source?.setData(geofenceFeatures(points, shape));
  }

  protected fit(): void {
    const map = this.map, shape = this.shape();
    if (!map || !this.points().length || !this.ready()) return;
    const positions = shape?.type === 'Circle' ? circleRing(shape.center, shape.radiusMeters) : this.points();
    if (positions.length === 1) {
      map.flyTo({ center: positions[0], zoom: 15, duration: 0 });
      return;
    }
    const bounds = new maplibre.LngLatBounds();
    positions.forEach(point => bounds.extend(point));
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 45, maxZoom: 17, duration: 0 });
  }

  ngOnDestroy(): void {
    this.map?.remove();
    this.map = undefined;
  }
}
