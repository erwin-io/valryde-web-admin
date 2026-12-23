import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { FilterPanel } from '../../shared/ui/filter-panel';
import { mergeOptions, trackingLabel, TrackingOption, TrackingOptions } from './tracking-options';
import * as maplibre from 'maplibre-gl';
import { firstValueFrom, fromEvent, takeUntil, timeout } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { AuthService } from '../../core/auth/auth.service';
import { TrackingRealtime } from '../../core/tracking-realtime';
import { PageHeader } from '../../shared/ui/page-header';
import { filterVehicles, PH_BOUNDS, Vehicle, visiblePosition } from './live-tracking.model';

@Component({
  selector: 'app-live-tracking-page',
  imports: [DatePipe, PageHeader, FilterPanel, MatFormFieldModule, MatInputModule, MatSelectModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './live-tracking.page.html',
  styleUrl: './live-tracking.page.scss',
})
export class LiveTrackingPage {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly api = inject(API_BASE_URL);
  private readonly destroy = inject(DestroyRef);
  private readonly rows = signal<Vehicle[]>([]);
  private readonly clock = signal(Date.now());
  private readonly published = signal(0);
  private readonly mapElement = viewChild.required<ElementRef<HTMLElement>>('map');
  private readonly mapReady = signal(false);
  private map?: maplibre.Map;

  protected readonly state = signal<'loading' | 'ready' | 'denied' | 'unavailable'>('loading');
  protected readonly mapIssue = signal(false);
  protected readonly plate = signal('');
  protected readonly operator = signal('');
  protected readonly direction = signal('');
  protected readonly status = signal('');
  private readonly lookup = inject(TrackingOptions);
  private readonly namedOperators = signal<TrackingOption[]>([]);
  private readonly namedDirections = signal<TrackingOption[]>([]);
  protected readonly operators = computed(() => mergeOptions(this.namedOperators(), [...this.rows().map(row => row.operatorId), this.operator()]));
  protected readonly directions = computed(() => mergeOptions(this.namedDirections(), [...this.rows().map(row => row.directionId), this.direction()]));
  protected readonly activeFilters = computed(() => [
    this.operator() && 'Operator: ' + trackingLabel(this.operators(), this.operator()),
    this.direction() && 'Direction: ' + trackingLabel(this.directions(), this.direction()),
    this.status() && 'Tracker: ' + this.status(),
  ].filter(Boolean));
  protected resetFilters() { this.operator.set(''); this.direction.set(''); this.status.set(''); }
  protected readonly vehicles = computed(() => {
    const now = this.clock();
    const published = this.published();
    return filterVehicles(this.rows(), this.plate(), this.operator(), this.direction(), this.status()).map(row => ({
      row, position: now >= published + 30_000 ? null : visiblePosition(row, now),
    }));
  });

  constructor() {
    effect(onCleanup => {
      const token = this.auth.token();
      this.namedOperators.set([]); this.namedDirections.set([]);
      if (!token) return;
      const operator = this.lookup.operators().subscribe(options => this.namedOperators.set(options));
      const direction = this.lookup.directions().subscribe(options => this.namedDirections.set(options));
      onCleanup(() => { operator.unsubscribe(); direction.unsubscribe(); });
    });
    const realtime = new TrackingRealtime({
      apiBase: this.api, pageUrl: window.location.href, token: () => this.auth.token(),
      reconcile: async (_reason, abort) => {
        if (abort.aborted) return;
        const token = this.auth.token();
        if (!token) return;
        try {
          const snapshot = await firstValueFrom(this.http.get<{ schemaVersion: number; complete: boolean; vehicles: Vehicle[] }>(
            this.api + '/admin/tracking/vehicles',
          ).pipe(timeout(7000), takeUntil(fromEvent(abort, 'abort'))));
          if (abort.aborted || this.auth.token() !== token) return;
          if (snapshot.schemaVersion !== 1 || !snapshot.complete || !Array.isArray(snapshot.vehicles)) throw new Error('Invalid snapshot');
          this.rows.set(snapshot.vehicles);
          this.published.set(Date.now());
          this.clock.set(Date.now());
          this.state.set('ready');
        } catch (e) {
          if (abort.aborted || this.auth.token() !== token) return;
          this.clear(e instanceof HttpErrorResponse && [401, 403].includes(e.status) ? 'denied' : 'unavailable');
          if (this.state() === 'denied') realtime.stop();
        }
      },
    });
    effect((onCleanup) => {
      const token = this.auth.token();
      if (token) { this.clear('loading'); realtime.start(); }
      else this.clear('denied');
      onCleanup(() => realtime.stop());
    });
    effect(() => {
      const ready = this.mapReady();
      const vehicles = this.vehicles();
      const source = ready ? this.map?.getSource<maplibre.GeoJSONSource>('vehicles') : undefined;
      source?.setData({ type: 'FeatureCollection', features: vehicles.flatMap(({row, position}) => position ? [{
        type: 'Feature' as const, geometry: { type: 'Point' as const, coordinates: [position.longitude, position.latitude] },
        properties: { current: row.locationStatus === 'CURRENT' },
      }] : []) });
    });
    afterNextRender(() => this.createMap());
    const tick = setInterval(() => this.clock.set(Date.now()), 500);
    this.destroy.onDestroy(() => { realtime.stop(); clearInterval(tick); this.map?.remove(); });
  }

  private clear(state: 'loading' | 'denied' | 'unavailable') {
    this.rows.set([]);
    this.state.set(state);
  }


  private createMap() {
    try {
      maplibre.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
      const map = new maplibre.Map({
        container: this.mapElement().nativeElement, style: 'https://tiles.openfreemap.org/styles/liberty',
        maxBounds: PH_BOUNDS, center: [122, 12], zoom: 5, attributionControl: false,
        transformRequest: (url) => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
          ? { url, referrerPolicy: 'no-referrer', credentials: 'same-origin' } : { url },
      });
      this.map = map;
      map.addControl(new maplibre.AttributionControl({ compact: false }));
      map.addControl(new maplibre.NavigationControl(), 'top-right');
      map.on('error', () => this.mapIssue.set(true));
      map.once('load', () => {
        map.addSource('vehicles', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        map.addLayer({ id: 'vehicles', type: 'circle', source: 'vehicles', paint: {
          'circle-radius': 7, 'circle-color': ['case', ['get', 'current'], '#17643c', '#805210'],
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 2,
        } });
        this.mapReady.set(true);
      });
    } catch { this.mapIssue.set(true); }
  }
}
