import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, InjectionToken, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import * as maplibre from 'maplibre-gl';
import { LngLatBounds, Map, StyleSpecification } from 'maplibre-gl';
import { PlanDirection } from './operating-plan.models';
import { validatePositions } from './geometry-editor.utils';
import { COLOR_HEX_PATTERN } from './transit.models';

export interface OperatingPlanPreviewData { name: string; routeColorHex: string; directions: PlanDirection[] }
export const OPERATING_PLAN_PREVIEW_MAP_ENABLED = new InjectionToken<boolean>('OPERATING_PLAN_PREVIEW_MAP_ENABLED', { factory: () => true });
const FALLBACK: StyleSpecification = {
  version: 8, sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f2' } }],
};
const ALTERNATE = ['#1565c0', '#7b1fa2', '#c62828', '#ef6c00', '#006b67'];

@Component({
  selector: 'app-operating-plan-preview-dialog',
  imports: [MatButtonModule, MatDialogModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './operating-plan-preview-dialog.html',
  styleUrl: './operating-plan-preview-dialog.scss',
})
export class OperatingPlanPreviewDialog implements AfterViewInit, OnDestroy {
  protected readonly data = inject<OperatingPlanPreviewData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef);
  private readonly enabled = inject(OPERATING_PLAN_PREVIEW_MAP_ENABLED);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  protected readonly issue = signal(false);
  protected readonly drawable = computed(() => this.data.directions.map((direction, index) => ({
    direction, color: index === 0 && COLOR_HEX_PATTERN.test(this.data.routeColorHex) ? this.data.routeColorHex : ALTERNATE[index % ALTERNATE.length],
    valid: Array.isArray(direction.geometry?.coordinates) && validatePositions(direction.geometry.coordinates).valid,
  })));
  private map?: Map;
  private fallbackTimer?: ReturnType<typeof setTimeout>;

  ngAfterViewInit(): void {
    if (!this.enabled) return;
    try {
      maplibre.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
      const map = new maplibre.Map({
        container: this.host().nativeElement, center: [123.885, 10.3], zoom: 11,
        style: 'https://tiles.openfreemap.org/styles/liberty', attributionControl: false,
        transformRequest: url => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
          ? { url, referrerPolicy: 'no-referrer', credentials: 'same-origin' } : { url },
      });
      this.map = map;
      map.addControl(new maplibre.NavigationControl(), 'top-right');
      map.addControl(new maplibre.AttributionControl({ compact: true }));
      map.on('error', () => { if (this.map === map) this.issue.set(true); });
      map.on('style.load', () => this.draw());
      map.on('load', () => { clearTimeout(this.fallbackTimer); this.draw(); });
      this.ref.afterOpened().subscribe(() => { map.resize(); this.draw(); });
      this.fallbackTimer = setTimeout(() => {
        if (this.map !== map || map.isStyleLoaded()) return;
        this.issue.set(true); map.setStyle(FALLBACK);
      }, 12000);
    } catch { this.issue.set(true); }
  }

  private draw(): void {
    const map = this.map;
    if (!map || !map.isStyleLoaded()) return;
    const bounds = new LngLatBounds();
    for (const [index, line] of this.drawable().entries()) {
      if (!line.valid) continue;
      const sourceId = `plan-preview-${index}`;
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: line.direction.geometry } });
        map.addLayer({
          id: sourceId, source: sourceId, type: 'line', layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': line.color, 'line-width': index ? 4 : 7, 'line-opacity': 0.95,
            ...(index ? { 'line-dasharray': [3, 2] } : {}) },
        });
      }
      for (const position of line.direction.geometry.coordinates) bounds.extend(position);
    }
    if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 48, maxZoom: 16, duration: 0 });
  }

  ngOnDestroy(): void { clearTimeout(this.fallbackTimer); this.map?.remove(); this.map = undefined; }
}
