export type Point = [number, number];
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
export function same(a: Point, b: Point) { return a[0] === b[0] && a[1] === b[1]; }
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
  if (draft.type !== 'Circle' && draft.type !== 'Polygon') throw new Error('Select Circle or Polygon.');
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

export type DraftField = 'name' | 'type' | 'longitude' | 'latitude' | 'radius' | 'ring';
export type DraftIssues = Partial<Record<DraftField, string>>;

export function draftIssues(draft: Draft): DraftIssues {
  const issues: DraftIssues = {};
  if (!draft.name.trim()) issues.name = 'Name is required.';
  else if ([...draft.name.trim()].length > 120) issues.name = 'Enter at most 120 characters.';
  if (draft.type !== 'Circle' && draft.type !== 'Polygon') issues.type = 'Select a shape.';
  if (draft.type === 'Circle') {
    for (const [field, label, limit] of [['longitude', 'Longitude', 180], ['latitude', 'Latitude', 90]] as const) {
      try { number(draft[field], limit); }
      catch { issues[field] = draft[field].trim() ? label + ' must be a decimal from -' + limit + ' to ' + limit + '.' : label + ' is required.'; }
    }
    const radius = Number(draft.radius);
    if (!draft.radius.trim()) issues.radius = 'Radius is required.';
    else if (!/^\d+$/.test(draft.radius.trim()) || !Number.isInteger(radius) || radius < 1 || radius > 100000) {
      issues.radius = 'Enter a whole number from 1 to 100,000 meters.';
    }
  } else if (draft.type === 'Polygon') {
    try { parseDraft({ ...draft, name: 'Preview' }); }
    catch (err: unknown) { issues.ring = err instanceof Error ? err.message : 'Check polygon vertices.'; }
  }
  return issues;
}

/** Preview partial genuine coordinates without inventing geometry or altering the wire shape. */
export function draftPoints(draft: Draft): Point[] {
  try {
    if (draft.type === 'Circle') return [[number(draft.longitude, 180), number(draft.latitude, 90)]];
    if (draft.ring.length > 32000) return [];
    const points: Point[] = draft.ring.split(/\r?\n/).filter(line => line.trim()).map(line => {
      const fields = line.split(',');
      if (fields.length !== 2) throw new Error('Invalid vertex');
      return [number(fields[0], 180), number(fields[1], 90)];
    });
    if (points.length > 1 && same(points[0], points[points.length - 1])) points.pop();
    return points.length <= 499 ? points : [];
  } catch { return []; }
}

export function previewShape(draft: Draft): Shape | null {
  try { return parseDraft({ ...draft, name: 'Preview' }).shape; } catch { return null; }
}

export function formatPoint(point: Point): string {
  return point.join(', ');
}

export function applyMapPoint(draft: Draft, point: Point): void {
  const rounded: Point = [Number(point[0].toFixed(7)), Number(point[1].toFixed(7))];
  if (draft.type === 'Circle') {
    draft.longitude = String(rounded[0]); draft.latitude = String(rounded[1]);
    return;
  }
  const points = draftPoints(draft);
  if (draft.ring.trim() && !points.length) throw new Error('Correct or clear the existing vertex input before adding points on the map.');
  if (points.length >= 499) throw new Error('Polygon supports at most 499 vertices.');
  if (points.some(p => same(p, rounded))) throw new Error('This vertex already exists.');
  points.push(rounded);
  draft.ring = points.map(formatPoint).join('\n');
}

/** Spherical destination calculation, drawing the radius in meters rather than screen pixels. */
export function circleRing(center: Point, radiusMeters: number): Point[] {
  const radians = Math.PI / 180;
  const phi = center[1] * radians, lambda = center[0] * radians;
  const angular = radiusMeters / 6371008.8;
  const points: Point[] = Array.from({ length: 64 }, (_, i) => {
    const bearing = i * 2 * Math.PI / 64;
    const lat = Math.asin(Math.sin(phi) * Math.cos(angular) + Math.cos(phi) * Math.sin(angular) * Math.cos(bearing));
    const lon = lambda + Math.atan2(Math.sin(bearing) * Math.sin(angular) * Math.cos(phi),
      Math.cos(angular) - Math.sin(phi) * Math.sin(lat));
    return [lon / radians, lat / radians];
  });
  points.push([...points[0]]);
  return points;
}
