import { inject, Injectable } from '@angular/core';
import { catchError, EMPTY, expand, map, of, reduce, timeout } from 'rxjs';
import { DirectoryService } from './directory.service';
import { TransitService } from '../transit/transit.service';
import { FleetService } from './fleet.service';

export interface TrackingOption { id: string; label: string; }

@Injectable({ providedIn: 'root' })
export class TrackingOptions {
  private readonly directory = inject(DirectoryService);
  private readonly transit = inject(TransitService);
  private readonly fleet = inject(FleetService);

  operators() {
    const load = (page: number) => this.directory.operators({ page, pageSize: 100 }).pipe(timeout(7000));
    return load(1).pipe(
      expand(result => result.pagination.page < Math.min(result.pagination.totalPages, 20)
        ? load(result.pagination.page + 1) : EMPTY),
      reduce((options, page) => [...options, ...page.entries.map(row => ({
        id: row.operatorId, label: row.displayName,
      }))], [] as TrackingOption[]),
      catchError(() => of([] as TrackingOption[])),
    );
  }
  network() {
    return this.transit.listRoutes().pipe(timeout(7000), map(routes => ({
      routes: routes.map(route => ({ id: route.id, label: route.routeCode.toLowerCase() === route.publicName.toLowerCase() ? route.routeCode : route.routeCode + ' · ' + route.publicName })),
      directions: routes.flatMap(route => route.directions.map(direction => ({ id: direction.id, label: route.routeCode + ' · ' + direction.directionLabel }))),
    })), catchError(() => of({ routes: [] as TrackingOption[], directions: [] as TrackingOption[] })));
  }
  jeepneys() {
    return this.fleet.listJeepneys().pipe(timeout(7000), map(rows => rows.map(row => ({ id: row.id, label: row.plateNo }))),
      catchError(() => of([] as TrackingOption[])));
  }
}

export function mergeOptions(known: readonly TrackingOption[], ids: readonly (string | null)[]): TrackingOption[] {
  const map = new Map(known.map(option => [option.id, option.label]));
  for (const id of ids) if (id && !map.has(id)) map.set(id, id);
  return [...map].map(([id, label]) => ({ id, label })).sort((a, b) => a.label.localeCompare(b.label));
}

export function trackingLabel(options: readonly TrackingOption[], id: string | null): string {
  return id ? options.find(option => option.id === id)?.label ?? id : 'Unknown';
}
