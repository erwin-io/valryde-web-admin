import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import {
  CreatePlanInput, OperatingPlanList, OperatingPlanResponse, PlanAction, PlanActionInput,
  PlanDirectionCreate, PlanDirectionPatch, PlanPatch,
} from './operating-plan.models';

/** All plan writes require an explicit current revision and are separate from canonical direction writes. */
@Injectable({ providedIn: 'root' })
export class OperatingPlanService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  list(routeId: string): Observable<OperatingPlanList> {
    return this.http.get<OperatingPlanList>(this.url(routeId));
  }
  get(routeId: string, planId: string): Observable<OperatingPlanResponse> {
    return this.http.get<OperatingPlanResponse>(this.url(routeId, planId));
  }
  create(routeId: string, body: CreatePlanInput): Observable<OperatingPlanResponse> {
    return this.http.post<OperatingPlanResponse>(this.url(routeId), body);
  }
  update(routeId: string, planId: string, expectedRevision: number, patch: PlanPatch): Observable<OperatingPlanResponse> {
    return this.http.patch<OperatingPlanResponse>(this.url(routeId, planId), { ...patch, expectedRevision });
  }
  createDirection(routeId: string, planId: string, expectedRevision: number, body: PlanDirectionCreate): Observable<OperatingPlanResponse> {
    return this.http.post<OperatingPlanResponse>(this.url(routeId, planId) + '/directions', { ...body, expectedRevision });
  }
  updateDirection(routeId: string, planId: string, planDirectionId: string, expectedRevision: number, patch: PlanDirectionPatch): Observable<OperatingPlanResponse> {
    return this.http.patch<OperatingPlanResponse>(this.url(routeId, planId) + '/directions/' + encodeURIComponent(planDirectionId), { ...patch, expectedRevision });
  }
  removeDirection(routeId: string, planId: string, planDirectionId: string, expectedRevision: number): Observable<OperatingPlanResponse> {
    return this.http.delete<OperatingPlanResponse>(this.url(routeId, planId) + '/directions/' + encodeURIComponent(planDirectionId), { params: { expectedRevision } });
  }
  action(routeId: string, planId: string, expectedRevision: number, action: PlanAction, body: PlanActionInput = {}): Observable<OperatingPlanResponse> {
    return this.http.post<OperatingPlanResponse>(this.url(routeId, planId) + '/' + action, { ...body, expectedRevision });
  }

  private url(routeId: string, planId?: string): string {
    const prefix = `${this.api}/admin/transit-routes/${encodeURIComponent(routeId)}/plans`;
    return planId ? prefix + '/' + encodeURIComponent(planId) : prefix;
  }
}
