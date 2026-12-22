type Point = [number, number];
export type Shape = { type: 'Circle'; center: Point; radiusMeters: number } |
  { type: 'Polygon'; coordinates: [Point[]] };
export interface GeofenceInput { name: string; shape: Shape }
export interface Geofence extends GeofenceInput {
  id: string; createdAt: string; updatedAt: string; archivedAt: string | null;
}
export interface Draft { name: string; type: Shape['type']; longitude: string; latitude: string; radius: string; ring: string }

export function makeDraft(row?: Geofence): Draft {
  const shape = row?.shape;
  return {
    name: row?.name ?? '', type: shape?.type ?? 'Circle',
    longitude: shape?.type === 'Circle' ? String(shape.center[0]) : '',
    latitude: shape?.type === 'Circle' ? String(shape.center[1]) : '',
    radius: shape?.type === 'Circle' ? String(shape.radiusMeters) : '',
    ring: shape?.type === 'Polygon' ? shape.coordinates[0].slice(0, -1).map(p => p.join(', ')).join('\n') : '',
  };
}

function number(raw: string, limit: number): number {
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw.trim())) throw new Error('Enter decimal coordinates.');
  const value = Number(raw);
  if (!Number.isFinite(value) || Math.abs(value) > limit) throw new Error('Longitude must be −180 to 180 and latitude −90 to 90.');
  return value;
}
function same(a: Point, b: Point) { return a[0] === b[0] && a[1] === b[1]; }
function intersects(a: Point, b: Point, c: Point, d: Point): boolean {
  const turn = (p: Point, q: Point, r: Point) => (q[0]-p[0])*(r[1]-p[1]) - (q[1]-p[1])*(r[0]-p[0]);
  const within = (p: Point, q: Point, r: Point) =>
    r[0] >= Math.min(p[0],q[0]) && r[0] <= Math.max(p[0],q[0]) &&
    r[1] >= Math.min(p[1],q[1]) && r[1] <= Math.max(p[1],q[1]);
  const abc = turn(a,b,c), abd = turn(a,b,d), cda = turn(c,d,a), cdb = turn(c,d,b);
  if (abc * abd < 0 && cda * cdb < 0) return true;
  return (abc === 0 && within(a,b,c)) || (abd === 0 && within(a,b,d)) ||
    (cda === 0 && within(c,d,a)) || (cdb === 0 && within(c,d,b));
}

export function parseDraft(draft: Draft): GeofenceInput {
  const name = draft.name.trim();
  if (!name || [...name].length > 120) throw new Error('Enter a geofence name of 1 to 120 characters.');
  if (draft.type === 'Circle') {
    const radiusMeters = Number(draft.radius);
    if (!/^\d+$/.test(draft.radius.trim()) || !Number.isInteger(radiusMeters) || radiusMeters < 1 || radiusMeters > 100000) {
      throw new Error('Radius must be a whole number between 1 and 100,000 meters.');
    }
    return { name, shape: { type: 'Circle', center: [number(draft.longitude, 180), number(draft.latitude, 90)], radiusMeters } };
  }
  if (draft.ring.length > 32000) throw new Error('Polygon input exceeds 32,000 characters.');
  const points: Point[] = draft.ring.split(/\r?\n/).filter(line => line.trim()).map(line => {
    const fields = line.split(',');
    if (fields.length !== 2) throw new Error('Enter one longitude, latitude pair per line.');
    return [number(fields[0], 180), number(fields[1], 90)];
  });
  if (points.length > 1 && same(points[0], points[points.length - 1])) points.pop();
  if (points.length < 3 || points.length > 499) throw new Error('Enter 3 to 499 vertices for one polygon outline.');
  if (new Set(points.map(p => p.join(','))).size !== points.length) throw new Error('Polygon vertices must be distinct.');
  const a = points[0];
  points.push(a);
  let area = 0;
  for (let i = 1; i < points.length; i++) {
    const [x,y] = points[i - 1], [xx,yy] = points[i];
    if (Math.abs(x - xx) > 180) throw new Error('Polygon edges cannot cross the antimeridian.');
    area += (x-a[0])*(yy-a[1]) - (xx-a[0])*(y-a[1]);
  }
  if (area === 0) throw new Error('Enter a nonzero-area polygon with no crossing edges.');
  for (let i = 0; i < points.length - 1; i++) {
    for (let j = i + 2; j < points.length - 1; j++) {
      if (i === 0 && j === points.length - 2) continue; // Closing and first edges share a vertex.
      if (intersects(points[i],points[i+1],points[j],points[j+1])) {
        throw new Error('Polygon edges must not cross or touch another non-adjacent edge.');
      }
    }
  }

  return { name, shape: { type: 'Polygon', coordinates: [points] } };
}

export function outline(shape: Shape): string {
  if (shape.type !== 'Polygon') return '';
  const ring = shape.coordinates[0];
  const longitudes = ring.map(p => p[0]), latitudes = ring.map(p => p[1]);
  const x = Math.min(...longitudes), y = Math.min(...latitudes);
  const width = Math.max(...longitudes) - x, height = Math.max(...latitudes) - y;
  const scale = 92 / Math.max(width, height);
  if (!Number.isFinite(scale)) return '';
  return ring.map(([lng, lat]) => `${54 - width*scale/2 + (lng-x)*scale},${54 + height*scale/2 - (lat-y)*scale}`).join(' ');
}
