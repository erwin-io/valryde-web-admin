import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { map } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { EventPage, EventQuery, PAGE_SIZE, VehicleSnapshot, validEventPage } from './deviation.model';

@Injectable({ providedIn: 'root' })
export class DeviationService {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL) + '/admin/tracking';
  vehicles(operatorId: string, routeId: string, directionId: string) {
    let params = new HttpParams();
    if (operatorId) params = params.set('operatorId', operatorId);
    if (routeId) params = params.set('routeId', routeId);
    if (directionId) params = params.set('directionId', directionId);
    return this.http.get<VehicleSnapshot>(this.base + '/vehicles', { params }).pipe(map(snapshot => {
      if (snapshot.schemaVersion !== 1 || snapshot.complete !== true || !Number.isFinite(Date.parse(snapshot.snapshotAt)) ||
          !Array.isArray(snapshot.vehicles) || snapshot.vehicles.length > 1000) throw new Error('Invalid tracking snapshot');
      return snapshot;
    }));
  }
  events(query: EventQuery) {
    let params = new HttpParams().set('from', query.from).set('to', query.to).set('limit', PAGE_SIZE).set('offset', query.offset);
    for (const key of ['jeepneyId', 'routeId', 'directionId', 'operatorId'] as const) {
      if (query[key]) params = params.set(key, query[key]);
    }
    return this.http.get<EventPage>(this.base + '/compliance-events', { params }).pipe(map(page => {
      if (!validEventPage(page, query.offset)) throw new Error('Invalid event page');
      return page;
    }));
  }
}
