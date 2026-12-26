import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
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
import { MAP_DEFAULT_VIEW, MapView, MapViewPreferences, validatedMapView } from './map-view-preferences';

@Component({
  selector: 'app-live-tracking-page',
  imports: [DatePipe, PageHeader, FilterPanel, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatIconModule],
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
  private readonly preferenceStore = inject(MapViewPreferences);
  private readonly rendered = signal(false);
  private preferenceGeneration = 0;
  private readonly preferenceAccount = computed(() => this.auth.user()?.id);
  protected readonly camera = signal<MapView | null>(null);
  protected readonly preferenceBusy = signal(true);
  protected readonly preferenceNotice = signal('');
  protected readonly canResetView = computed(() => !!this.preferenceAccount() && !this.preferenceBusy());
  protected readonly canStoreView = computed(() => this.canResetView() && !!this.camera());

  protected readonly state = signal<'loading' | 'ready' | 'denied' | 'unavailable'>('loading');
  protected readonly mapIssue = signal(false);
  protected readonly plate = signal('');
  protected readonly operator = signal('');
  protected readonly route = signal('');
  protected readonly direction = signal('');
  protected readonly status = signal('');
  private readonly lookup = inject(TrackingOptions);
  private readonly namedOperators = signal<TrackingOption[]>([]);
  private readonly namedRoutes = signal<TrackingOption[]>([]);
  private readonly namedDirections = signal<TrackingOption[]>([]);
  protected readonly operators = computed(() => mergeOptions(this.namedOperators(), [...this.rows().map(row => row.operatorId), this.operator()]));
  protected readonly routes = computed(() => mergeOptions(this.namedRoutes(), [...this.rows().map(row => row.routeId), this.route()]));
  protected readonly label = trackingLabel;
  protected readonly directions = computed(() => mergeOptions(this.namedDirections(), [...this.rows().map(row => row.directionId), this.direction()]));
  protected readonly activeFilters = computed(() => [
    this.operator() && 'Operator: ' + trackingLabel(this.operators(), this.operator()),
    this.route() && 'Route: ' + trackingLabel(this.routes(), this.route()),
    this.direction() && 'Observed direction: ' + trackingLabel(this.directions(), this.direction()),
    this.status() && 'Tracker: ' + this.status(),
  ].filter(Boolean));
  protected resetFilters() { this.operator.set(''); this.route.set(''); this.direction.set(''); this.status.set(''); }
  protected readonly vehicles = computed(() => {
    const now = this.clock();
    const published = this.published();
    // Assignment remains visible when telemetry expires; observed direction does not.
    const currentRows = this.rows().map(row => row.directionId && (now >= published + 30_000 || row.locationStatus !== 'CURRENT' || !visiblePosition(row, now)) ? { ...row, directionId: null } : row);
    return filterVehicles(currentRows, this.plate(), this.operator(), this.route(), this.direction(), this.status()).map(row => ({
      row, position: now >= published + 30_000 ? null : visiblePosition(row, now),
    }));
  });

  constructor() {
    effect(onCleanup => {
      const token = this.auth.token();
      this.namedOperators.set([]); this.namedRoutes.set([]); this.namedDirections.set([]);
      if (!token) return;
      const operator = this.lookup.operators().subscribe(options => this.namedOperators.set(options));
      const network = this.lookup.network().subscribe(options => { this.namedRoutes.set(options.routes); this.namedDirections.set(options.directions); });
      onCleanup(() => { operator.unsubscribe(); network.unsubscribe(); });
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
    // The auth guard restores the account session before this route opens. If the account changes
    // while mounted, immediately restore the new account's scope; stale IndexedDB callbacks are ignored.
    effect(onCleanup => {
      if (!this.rendered()) return;
      const accountId = this.preferenceAccount();
      const generation = ++this.preferenceGeneration;
      this.preferenceBusy.set(true);
      this.preferenceNotice.set('');
      if (this.map) { try { this.applyCamera(MAP_DEFAULT_VIEW); } catch { this.mapIssue.set(true); } }
      void this.restoreCamera(accountId, generation);
      onCleanup(() => { ++this.preferenceGeneration; });
    });
    afterNextRender(() => this.rendered.set(true));
    const tick = setInterval(() => this.clock.set(Date.now()), 500);
    this.destroy.onDestroy(() => { ++this.preferenceGeneration; realtime.stop(); clearInterval(tick); this.map?.remove(); this.map = undefined; });
  }

  private clear(state: 'loading' | 'denied' | 'unavailable') {
    this.rows.set([]);
    this.state.set(state);
  }


  private async restoreCamera(accountId: string | undefined, generation: number): Promise<void> {
    let view = MAP_DEFAULT_VIEW;
    if (accountId) {
      try {
        const result = await this.preferenceStore.read(accountId);
        if (generation !== this.preferenceGeneration) return;
        if (result.kind === 'saved') view = result.view;
        else if (result.kind === 'invalid') this.preferenceNotice.set('Saved map view was invalid. Using the default view.');
      } catch {
        if (generation !== this.preferenceGeneration) return;
        this.preferenceNotice.set('Browser storage unavailable. Using the default map view.');
      }
    }
    if (generation !== this.preferenceGeneration) return;
    try {
      if (this.map) this.applyCamera(view);
      else this.createMap(view);
    } catch { this.mapIssue.set(true); } finally {
      if (generation === this.preferenceGeneration) this.preferenceBusy.set(false);
    }
  }

  private syncCamera(): void {
    if (!this.map) return;
    const center = this.map.getCenter();
    this.camera.set(validatedMapView({ center: [center.lng, center.lat], zoom: this.map.getZoom() }));
  }

  private applyCamera(view: MapView): void {
    this.map?.jumpTo({ center: view.center, zoom: view.zoom });
    this.syncCamera();
  }

  protected async saveView(): Promise<void> {
    const accountId = this.preferenceAccount();
    if (!accountId || !this.canStoreView()) return;
    this.syncCamera(); // Capture the real camera, not rounded output or an earlier move event.
    const view = this.camera();
    if (!view) { this.preferenceNotice.set('This map view cannot be saved.'); return; }
    const generation = this.preferenceGeneration;
    this.preferenceBusy.set(true);
    this.preferenceNotice.set('');
    try {
      await this.preferenceStore.save(accountId, view);
      if (generation === this.preferenceGeneration) this.preferenceNotice.set('Default map view saved on this browser for your account.');
    } catch {
      if (generation === this.preferenceGeneration) this.preferenceNotice.set('Could not save the default map view. Browser storage is unavailable.');
    } finally {
      if (generation === this.preferenceGeneration) this.preferenceBusy.set(false);
    }
  }

  protected async resetView(): Promise<void> {
    const accountId = this.preferenceAccount();
    if (!accountId || !this.canResetView()) return;
    const generation = this.preferenceGeneration;
    this.preferenceBusy.set(true);
    this.preferenceNotice.set('');
    try {
      await this.preferenceStore.reset(accountId);
      if (generation !== this.preferenceGeneration) return;
      if (this.map) {
        this.applyCamera(MAP_DEFAULT_VIEW);
        this.preferenceNotice.set('Saved map view removed. Default Philippines view restored.');
      } else this.preferenceNotice.set('Saved map view removed. The Philippines default will be used when the map loads.');
    } catch {
      if (generation === this.preferenceGeneration) this.preferenceNotice.set('Could not reset the default map view. Browser storage or the map is unavailable.');
    } finally {
      if (generation === this.preferenceGeneration) this.preferenceBusy.set(false);
    }
  }

  private createMap(view: MapView) {
    try {
      maplibre.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
      const map = new maplibre.Map({
        container: this.mapElement().nativeElement, style: 'https://tiles.openfreemap.org/styles/liberty',
        maxBounds: PH_BOUNDS, center: view.center, zoom: view.zoom, attributionControl: false,
        transformRequest: (url) => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
          ? { url, referrerPolicy: 'no-referrer', credentials: 'same-origin' } : { url },
      });
      this.map = map;
      this.syncCamera();
      map.on('moveend', () => this.syncCamera());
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
