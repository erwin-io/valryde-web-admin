import { filterVehicles, Vehicle, visiblePosition } from './live-tracking.model';
const now = Date.parse('2026-12-22T00:00:10Z');
const vehicle: Vehicle = {
  jeepneyId: 'fixture', plateNo: 'ABC 123', operatorId: 'operator-a', routeId:'r1', directionId: 'out',
  trackerStatus: 'ONLINE', locationStatus: 'CURRENT', availableUntil: '2026-12-22T00:00:20Z',
  position: { latitude: 10.3, longitude: 123.9, fixTime: '2026-12-22T00:00:01Z' },
};
describe('Live tracking display safeguards', () => {
  it('expires a live marker without requiring another message', () => {
    expect(visiblePosition(vehicle, now)).toEqual(vehicle.position);
    expect(visiblePosition(vehicle, now + 10_000)).toBeNull();
    expect(visiblePosition({ ...vehicle, availableUntil: '2026-12-22T00:01:00Z' }, now + 22_000)).toBeNull();
  });
  it('accepts explicit last-known only and rejects unsafe coordinates and future fixes', () => {
    expect(visiblePosition({ ...vehicle, locationStatus: 'LAST_KNOWN', trackerStatus: 'OFFLINE' }, now)).toEqual(vehicle.position);
    expect(visiblePosition({ ...vehicle, locationStatus: 'NONE' }, now)).toBeNull();
    expect(visiblePosition({ ...vehicle, trackerStatus: 'OFFLINE' }, now)).toBeNull();
    expect(visiblePosition({ ...vehicle, position: { latitude: 0, longitude: 0, fixTime: '2026-12-22T00:00:01Z' } }, now)).toBeNull();
    expect(visiblePosition(vehicle, now - 10_000)).toBeNull();
  });
  it('combines plate, operator, assigned route, observed direction and tracker status filters', () => {
    expect(filterVehicles([vehicle], ' abc ', 'operator-a', 'r1', 'out', 'ONLINE')).toEqual([vehicle]);
    expect(filterVehicles([vehicle], '', 'foreign', '', 'out', '')).toEqual([]);
    expect(filterVehicles([vehicle], '', '', '', 'in', 'ONLINE')).toEqual([]);
    expect(filterVehicles([vehicle], '', '', '', '', 'UNKNOWN')).toEqual([]);
    const unknown = {...vehicle, directionId:null};
    expect(filterVehicles([unknown], '', '', 'r1', '', '')).toEqual([unknown]);
    expect(filterVehicles([unknown], '', '', 'r1', 'out', '')).toEqual([]);
    expect(filterVehicles([unknown], '', '', 'other', '', '')).toEqual([]);
  });
});
