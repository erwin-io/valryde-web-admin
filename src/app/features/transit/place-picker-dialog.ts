import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, OnDestroy, signal, viewChild } from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import * as maplibre from 'maplibre-gl';
import { Map, Marker } from 'maplibre-gl';
import { MapPlaceSearch } from './map-place-search';
import { MapPlace, placeCamera } from './map-place-lookup';

export interface PlacePickerData {
  title: string;
  label: string;
  center: [number, number] | undefined;
}

@Component({
  selector: 'app-place-picker-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule, MapPlaceSearch],
  templateUrl: './place-picker-dialog.html',
  styleUrl: './place-picker-dialog.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlacePickerDialog implements AfterViewInit, OnDestroy {
  protected readonly data = inject<PlacePickerData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<PlacePickerDialog, string>>(MatDialogRef);
  private readonly host = viewChild.required<ElementRef<HTMLDivElement>>('mapHost');
  protected readonly label = new FormControl(this.data.label, {nonNullable:true, validators:[Validators.required, Validators.maxLength(160), Validators.pattern(/\S/)]});
  protected readonly point = signal<[number, number] | null>(null);
  protected readonly issue = signal(false);
  private map?: Map;
  private marker?: Marker;
  private closed = false;

  ngAfterViewInit(): void {
    try {
      maplibre.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
      const map = new maplibre.Map({
        container: this.host().nativeElement, center: this.data.center ?? [123.885, 10.3],
        zoom: this.data.center ? 15 : 12, style:'https://tiles.openfreemap.org/styles/liberty',
        attributionControl:false,
        transformRequest: url => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
          ? {url, referrerPolicy:'no-referrer', credentials:'same-origin'} : {url},
      });
      this.map = map;
      map.addControl(new maplibre.NavigationControl(), 'top-right');
      map.addControl(new maplibre.AttributionControl({compact:true}));
      map.on('error', () => this.issue.set(true));
      map.on('click', event => {
        const {lng, lat} = event.lngLat.wrap();
        // A rendered feature's label is a suggestion only, never reverse-geocoded.
        const features = map.queryRenderedFeatures([
          [event.point.x - 5, event.point.y - 5], [event.point.x + 5, event.point.y + 5],
        ]);
        const suggestion = features
          .map(feature => feature.properties?.['name:en'] ?? feature.properties?.['name'])
          .find((value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 160);
        this.pick([lng, lat], suggestion);

      });
      this.ref.afterOpened().subscribe(() => map.resize());
    } catch { this.issue.set(true); }
  }

  protected selectPlace(place: MapPlace): void {
    const camera = placeCamera(place);
    if (!camera) return;
    this.pick([place.lng, place.lat], place.label.length <= 160 ? place.label : place.name.slice(0,160));
    if ('bounds' in camera) this.map?.fitBounds(camera.bounds, {padding:35,maxZoom:17,duration:700});
    else this.map?.flyTo({...camera,speed:1.4});
  }

  private pick(point: [number, number], name?: string): void {
    if (this.closed || !point.every(Number.isFinite) || Math.abs(point[0]) > 180 || Math.abs(point[1]) > 90) return;
    // Coordinates are merely an explicit fallback label, not changes to the route geometry.
    const old = this.point();
    const oldCoordinateLabel = old ? this.coordinateLabel(old) : null;
    this.point.set(point);
    if (name) this.label.setValue(name);
    else if (!this.label.value.trim() || this.label.value === oldCoordinateLabel) this.label.setValue(this.coordinateLabel(point));
    if (this.map) {
      if (!this.marker) this.marker = new maplibre.Marker({color:'#006b67'}).setLngLat(point).addTo(this.map);
      else this.marker.setLngLat(point);
    }
  }

  private coordinateLabel(point: [number, number]): string { return `${point[1].toFixed(6)}, ${point[0].toFixed(6)}`; }

  protected cancel(): void { this.ref.close(); }

  protected confirm(): void {
    this.label.markAsTouched();
    if (!this.point() || this.label.invalid) return;
    this.ref.close(this.label.value.trim());
  }

  ngOnDestroy(): void {
    this.closed = true;
    this.marker?.remove();
    this.map?.remove();
  }
}
