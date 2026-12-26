import { eventRange, isCurrent, validEventPage, DeviationVehicle } from './deviation.model';

describe('Route deviation status and event bounds', () => {
  const now = Date.parse('2026-12-22T00:00:30Z');
  const row: DeviationVehicle = {
    jeepneyId: 'fixture', plateNo: 'ABC 123', operatorId: null, routeId: 'route', directionId: null,
    trackerStatus: 'ONLINE', locationStatus: 'CURRENT', routeCompliance: 'OFF_ROUTE',
    deviationDistanceM: 75, availableUntil: '2026-12-22T00:00:40Z', position: { fixTime: '2026-12-22T00:00:15Z' },
  };
  it('counts only confirmed live deviations and never treats stale, missing or expired facts as live', () => {
    expect(isCurrent(row, now - 5000, now)).toBe(true);
    expect(isCurrent({ ...row, routeId:null }, now - 5000, now)).toBe(false);
    expect(isCurrent({ ...row, locationStatus: 'LAST_KNOWN' }, now - 5000, now)).toBe(false);
    expect(isCurrent({ ...row, routeCompliance: 'UNKNOWN' }, now - 5000, now)).toBe(false);
    expect(isCurrent({ ...row, trackerStatus: 'OFFLINE' }, now - 5000, now)).toBe(false);
    expect(isCurrent(row, now - 30000, now)).toBe(false);
    expect(isCurrent(row, now - 5000, now + 10000)).toBe(false);
    expect(isCurrent({ ...row, position: null }, now - 5000, now)).toBe(false);
  });
  it('rejects reversed, invalid and too-wide date ranges', () => {
    expect(eventRange('2026-12-01T00:00:00Z', '2026-12-31T00:00:00Z')).toBeTruthy();
    expect(eventRange('2026-12-01T00:00:00Z', '2027-01-01T00:00:00Z')).toBeNull();
    expect(eventRange('2026-12-31T00:00:00Z', '2026-12-01T00:00:00Z')).toBeNull();
    expect(eventRange('2026-02-30T09:00', '2026-03-02T09:00')).toBeNull();
    expect(eventRange('2026-12-22T09:00', '2026-12-22T09:01')?.from).toBe(new Date(2026, 11, 22, 9, 0).toISOString());
    expect(eventRange('invalid', '2026-12-01T00:00:00Z')).toBeNull();
  });
  it('bounds event pagination and validates historical event data', () => {
    expect(validEventPage({ events: [], nextOffset: null }, 0)).toBe(true);
    expect(validEventPage({ events: [], nextOffset: 51 }, 0)).toBe(false);
    expect(validEventPage({ events: [], nextOffset: 10050 }, 10000)).toBe(false);
    const record = { id:'event', jeepneyId:'jeepney', routeId:'route', directionId:null, type:'ROUTE_DEVIATION' as const, stateRevision:'1', fixTime:'2026-12-22T00:00:15Z', distanceM:75, corridorM:50 };
    expect(validEventPage({events:[record],nextOffset:null},0)).toBe(true);
    expect(validEventPage({events:[{...record,routeId:''}],nextOffset:null},0)).toBe(false);
  });
});
