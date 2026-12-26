import { boundaryTime } from '../../shared/ui/local-date-time';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { catchError, map, of, throwError, timeout } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { ComplianceEvent, EventPage } from '../deviations/deviation.model';

export type ComponentStatus = 'READY' | 'NOT_READY' | 'NOT_CONFIGURED' | 'UNKNOWN';
export interface ComponentHealth {
  checkedAt: string; api: 'READY'; database: ComponentStatus; bridgeWriter: ComponentStatus; traccarRest: ComponentStatus;
  traccarConnection: ComponentStatus; bridgeLastHeartbeatAt: string | null;
}
export interface PositionRow {
  jeepneyId: string; latitude: number; longitude: number; fixTime: string; deviceTime: string; serverTime: string;
  speedKph: number; heading: number;
}
export interface PositionPage { positions: PositionRow[]; nextOffset: number | null; }
export interface ReportQuery { kind: 'positions' | 'events'; jeepneyId: string; from: string; to: string; offset: number; }
export const REPORT_PAGE_SIZE = 50;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function reportQuery(kind: ReportQuery['kind'], jeepneyId: string, from: string, to: string): ReportQuery | null {
  const start = boundaryTime(from), end = boundaryTime(to);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start ||
      end - start > (kind === 'positions' ? 1 : 30) * 86400000 ||
      ((kind === 'positions' || jeepneyId) && !UUID.test(jeepneyId))) return null;
  return { kind, jeepneyId, from: new Date(start).toISOString(), to: new Date(end).toISOString(), offset: 0 };
}
const statuses = ['READY', 'NOT_READY', 'NOT_CONFIGURED', 'UNKNOWN'];
function verifiedHealth(value: ComponentHealth) {
  if (value?.api !== 'READY' || !Number.isFinite(Date.parse(value.checkedAt)) ||
      ![value.database, value.bridgeWriter, value.traccarRest].every(status => statuses.includes(status)) ||
      (value.traccarConnection !== undefined && !statuses.includes(value.traccarConnection)) ||
      (value.bridgeLastHeartbeatAt != null && !Number.isFinite(Date.parse(value.bridgeLastHeartbeatAt)))) {
    throw new Error('Invalid health response');
  }
  // During a rolling deployment an older API may omit the observation. Never infer connection health.
  return { ...value, traccarConnection: value.traccarConnection ?? 'UNKNOWN',
    bridgeLastHeartbeatAt: value.bridgeLastHeartbeatAt ?? null };
}
function validOffset(next: number | null, q: ReportQuery) {
  return next === null || (next === q.offset + REPORT_PAGE_SIZE && next <= (q.kind === 'positions' ? 12000 : 10000));
}
function validPosition(row: PositionRow, q: ReportQuery) {
  return row.jeepneyId === q.jeepneyId && Number.isFinite(row.latitude) && Math.abs(row.latitude) <= 90 &&
    Number.isFinite(row.longitude) && Math.abs(row.longitude) <= 180 &&
    [row.fixTime, row.deviceTime, row.serverTime].every(time => Number.isFinite(Date.parse(time))) &&
    Number.isFinite(row.speedKph) && Number.isFinite(row.heading);
}
function validEvent(row: ComplianceEvent, q: ReportQuery) {
  return (!q.jeepneyId || row.jeepneyId === q.jeepneyId) && UUID.test(row.jeepneyId) && UUID.test(row.id) &&
    UUID.test(row.routeId) && (row.directionId === null || UUID.test(row.directionId)) && ['ROUTE_DEVIATION', 'ROUTE_REENTRY'].includes(row.type) &&
    Number.isFinite(Date.parse(row.fixTime)) && Number.isFinite(row.distanceM) && row.distanceM >= 0 &&
    Number.isInteger(row.corridorM) && row.corridorM >= 1 && row.corridorM <= 5000;
}
@Injectable({ providedIn: 'root' })
export class TrackingReportsService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  health() {
    return this.http.get<ComponentHealth>(this.api + '/admin/system/component-health').pipe(
      timeout(6000), catchError(err => err instanceof HttpErrorResponse && err.status === 503
        ? of(err.error as ComponentHealth) : throwError(() => err)), map(verifiedHealth));
  }
  positions(query: ReportQuery) {
    return this.http.get<PositionPage>(this.api + '/admin/tracking/jeepneys/' + encodeURIComponent(query.jeepneyId) + '/history',
      { params: { from: query.from, to: query.to, limit: REPORT_PAGE_SIZE, offset: query.offset } }).pipe(timeout(12000), map(page => {
      if (!Array.isArray(page.positions) || page.positions.length > REPORT_PAGE_SIZE || !validOffset(page.nextOffset, query) ||
          !page.positions.every(row => validPosition(row, query))) throw new Error('Invalid GPS history response');
      return page;
    }));
  }
  events(query: ReportQuery) {
    const params = { from: query.from, to: query.to, limit: REPORT_PAGE_SIZE, offset: query.offset,
      ...(query.jeepneyId ? { jeepneyId: query.jeepneyId } : {}) };
    return this.http.get<EventPage>(this.api + '/admin/tracking/compliance-events', { params }).pipe(timeout(12000), map(page => {
      if (!Array.isArray(page.events) || page.events.length > REPORT_PAGE_SIZE || !validOffset(page.nextOffset, query) ||
          !page.events.every(row => validEvent(row, query))) throw new Error('Invalid compliance history response');
      return page;
    }));
  }
}
