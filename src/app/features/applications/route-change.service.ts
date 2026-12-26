import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { RouteChangeDecision, RouteChangePage, RouteChangeRequest, RouteChangeStatus } from './route-change.models';

export interface RouteChangeQuery {
  page: number;
  pageSize: number;
  status?: RouteChangeStatus;
  jeepneyId?: string;
  groupId?: string;
}

@Injectable({ providedIn: 'root' })
export class RouteChangeService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  list(query: RouteChangeQuery): Observable<RouteChangePage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params = params.set(key, String(value));
    return this.http.get<RouteChangePage>(`${this.api}/route-change-requests`, { params });
  }

  detail(id: string): Observable<RouteChangeRequest> {
    return this.http.get<{ request: RouteChangeRequest }>(`${this.api}/route-change-requests/${encodeURIComponent(id)}`).pipe(map(body => body.request));
  }

  review(id: string, decision: RouteChangeDecision, reviewNotes?: string): Observable<RouteChangeRequest> {
    return this.http.patch<{ request: RouteChangeRequest }>(
      `${this.api}/admin/route-change-requests/${encodeURIComponent(id)}/review`,
      { decision, ...(reviewNotes ? { reviewNotes } : {}) },
    ).pipe(map(body => body.request));
  }
}
