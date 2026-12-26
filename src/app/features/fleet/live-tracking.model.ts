export const PH_BOUNDS: [[number, number], [number, number]] = [[116, 4.5], [127, 22]];
export interface Vehicle {
  jeepneyId: string; plateNo: string; operatorId: string | null; routeId: string | null; directionId: string | null;
  trackerStatus: 'ONLINE' | 'OFFLINE' | 'UNKNOWN'; locationStatus: 'CURRENT' | 'LAST_KNOWN' | 'NONE';
  availableUntil: string | null;
  position: { latitude: number; longitude: number; fixTime: string } | null;
}
export function visiblePosition(row: Vehicle, now: number) {
  const p = row.position;
  if (!p || !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude) ||
    p.longitude < PH_BOUNDS[0][0] || p.longitude > PH_BOUNDS[1][0] ||
    p.latitude < PH_BOUNDS[0][1] || p.latitude > PH_BOUNDS[1][1]) return null;
  const fix = Date.parse(p.fixTime);
  if (!Number.isFinite(fix) || fix > now) return null;
  if (row.locationStatus === 'LAST_KNOWN') return p;
  const expiry = Date.parse(row.availableUntil ?? '');
  return row.locationStatus === 'CURRENT' && row.trackerStatus === 'ONLINE' &&
    expiry > now && fix + 30_000 > now ? p : null;
}
export function filterVehicles(rows: Vehicle[], plate: string, operator: string, route: string, direction: string, status: string) {
  const query = plate.trim().toLowerCase();
  return rows.filter(v => v.plateNo.toLowerCase().includes(query) && (!operator || v.operatorId === operator) &&
    (!route || v.routeId === route) && (!direction || v.directionId === direction) && (!status || v.trackerStatus === status));
}
