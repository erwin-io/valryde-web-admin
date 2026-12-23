import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, catchError, map, of, switchMap, timer } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';

export interface MapPlace {
  id: string;
  name: string;
  label: string;
  lat: number;
  lng: number;
  viewport?: {
    kind: 'region' | 'city' | 'district' | 'street' | 'address' | 'place';
    bounds?: [number, number, number, number];
  };
}

export function placeCamera(place: MapPlace): { bounds: [[number, number], [number, number]] } | { center: [number, number]; zoom: number } | null {
  if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng) || place.lat < 4 || place.lat > 21.5 ||
      place.lng < 116 || place.lng > 127) return null;
  const bounds = place.viewport?.bounds;
  if (Array.isArray(bounds) && bounds.length === 4 && bounds.every(Number.isFinite)) {
    const [west, south, east, north] = bounds;
    if (west >= 116 && east <= 127 && south >= 4 && north <= 21.5 &&
        west < east && south < north && place.lng >= west && place.lng <= east &&
        place.lat >= south && place.lat <= north) {
      return { bounds: [[west, south], [east, north]] };
    }
  }
  const zooms = { region: 8, city: 12, district: 14, street: 15, address: 17, place: 16 };
  return { center: [place.lng, place.lat], zoom: zooms[place.viewport?.kind ?? 'place'] ?? 16 };
}

type SearchState = 'idle' | 'loading' | 'results' | 'empty' | 'error';

@Injectable()
export class MapPlaceLookup {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly terms = new Subject<string>();
  readonly places = signal<MapPlace[]>([]);
  readonly state = signal<SearchState>('idle');
  readonly message = signal('');
  readonly busy = computed(() => this.state() === 'loading');

  constructor() {
    this.terms.pipe(
      switchMap(value => {
        this.places.set([]);
        this.message.set('');
        const q = value.trim();
        if (q.length < 3 || q.length > 120) {
          this.state.set('idle');
          return of(null);
        }
        this.state.set('loading');
        return timer(600).pipe(switchMap(() =>
          this.http.get<{ places: MapPlace[]; attribution: string }>(`${this.api}/places/search`, {
            params: { q, limit: 5, includeViewport: true },
          }),
        ), map(response => ({ response })), catchError((error: unknown) => of({ error })));
      }),
      takeUntilDestroyed(),
    ).subscribe(result => {
      if (!result) return;
      if ('error' in result) {
        this.state.set('error');
        this.message.set(result.error instanceof HttpErrorResponse && result.error.status === 429
          ? 'Too many searches. Please wait a minute and try again.'
          : 'Location search is unavailable. You can still navigate the map manually.');
        return;
      }
      const seen = new Set<string>();
      const places = (result.response.places ?? []).filter(place => {
        if (!placeCamera(place) || seen.has(place.id)) return false;
        seen.add(place.id);
        return true;
      });
      this.places.set(places);
      this.state.set(places.length ? 'results' : 'empty');
    });
  }

  search(value: string): void { this.terms.next(value); }
  reset(): void { this.terms.next(''); }
}
