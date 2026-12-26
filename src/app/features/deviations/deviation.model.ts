import { boundaryTime } from '../../shared/ui/local-date-time';
export interface DeviationVehicle {
  jeepneyId: string; plateNo: string; operatorId: string | null; routeId: string | null; directionId: string | null;
  trackerStatus: 'ONLINE' | 'OFFLINE' | 'UNKNOWN'; locationStatus: 'CURRENT' | 'LAST_KNOWN' | 'NONE';
  routeCompliance: 'ON_ROUTE' | 'OFF_ROUTE' | 'UNKNOWN'; deviationDistanceM: number | null;
  availableUntil: string | null; position: { fixTime: string } | null;
}
export interface VehicleSnapshot { schemaVersion: 1; snapshotAt: string; complete: true; vehicles: DeviationVehicle[]; }
export interface ComplianceEvent {
  id: string; jeepneyId: string; routeId: string; directionId: string | null; type: 'ROUTE_DEVIATION' | 'ROUTE_REENTRY';
  stateRevision: string; fixTime: string; distanceM: number; corridorM: number;
}
export interface EventPage { events: ComplianceEvent[]; nextOffset: number | null; }
export interface EventQuery { from: string; to: string; jeepneyId: string; routeId: string; directionId: string; operatorId: string; offset: number; }
export const PAGE_SIZE = 50;
export const MAX_OFFSET = 10_000;
export const validId = (value: string) => !value || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
export function eventRange(from: string, to: string): { from: string; to: string } | null {
  const start = boundaryTime(from), end = boundaryTime(to);
  return Number.isFinite(start) && Number.isFinite(end) && end > start && end - start <= 30 * 86400000
    ? { from: new Date(start).toISOString(), to: new Date(end).toISOString() } : null;
}
export function isCurrent(row: DeviationVehicle, snapshotAt: number, now: number): boolean {
  const fix = Date.parse(row.position?.fixTime ?? ''), expiry = Date.parse(row.availableUntil ?? '');
  // Compliance is route-wide; a missing observed direction alone is not a failure.
  return typeof row.routeId === 'string' && !!row.routeId &&
    row.locationStatus === 'CURRENT' && row.trackerStatus === 'ONLINE' &&
    Number.isFinite(snapshotAt) && snapshotAt <= now && now < snapshotAt + 30_000 &&
    Number.isFinite(fix) && fix <= now && now < fix + 30_000 && expiry > now &&
    (row.routeCompliance === 'ON_ROUTE' || row.routeCompliance === 'OFF_ROUTE');
}
export function validEventPage(page: EventPage, offset: number): boolean {
  return Array.isArray(page.events) && page.events.length <= PAGE_SIZE &&
    (page.nextOffset === null || (page.nextOffset === offset + PAGE_SIZE && page.nextOffset <= MAX_OFFSET)) &&
    page.events.every(e => (e.type === 'ROUTE_DEVIATION' || e.type === 'ROUTE_REENTRY') &&
      !!e.id && !!e.jeepneyId && typeof e.routeId === 'string' && !!e.routeId && (e.directionId === null || (typeof e.directionId === 'string' && !!e.directionId)) && Number.isFinite(Date.parse(e.fixTime)) &&
      Number.isFinite(e.distanceM) && e.distanceM >= 0 && Number.isInteger(e.corridorM) && e.corridorM >= 1 && e.corridorM <= 5000);
}
export function localDateTime(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
