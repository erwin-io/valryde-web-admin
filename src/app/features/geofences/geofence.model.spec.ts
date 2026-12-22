import { expect, it } from 'vitest';
import { makeDraft, outline, parseDraft } from './geofence.model';

it('normalizes circle data to the API wire format', () => {
  expect(parseDraft({ ...makeDraft(), name: ' Terminal ', longitude: '123.92', latitude: '10.3', radius: '50' }))
    .toEqual({ name: 'Terminal', shape: { type: 'Circle', center: [123.92, 10.3], radiusMeters: 50 } });
});
it('rejects blank numeric fields, invalid coordinates, and invalid radius limits', () => {
  const draft = { ...makeDraft(), name: 'Zone', longitude: '123', latitude: '10', radius: '5' };
  for (const invalid of [{longitude:''}, {latitude:'91'}, {longitude:'0x10'}, {radius:'0'}, {radius:'1.5'}, {radius:'100001'}]) {
    expect(() => parseDraft({ ...draft, ...invalid })).toThrow();
  }
});
it('closes one polygon ring and provides a finite schematic', () => {
  const input = { ...makeDraft(), name: 'Zone', type: 'Polygon' as const, ring: '123,10\n124,10\n124,11' };
  const shape = parseDraft(input).shape;
  expect(shape).toEqual({ type: 'Polygon', coordinates: [[[123,10],[124,10],[124,11],[123,10]]] });
  expect(outline(shape)).not.toMatch(/NaN|Infinity/);
  expect(parseDraft({ ...input, ring: input.ring + '\n123,10' }).shape).toEqual(shape);
});
it('rejects unbounded, malformed, duplicated, degenerate and antimeridian-crossing rings', () => {
  const poly = { ...makeDraft(), name: 'Zone', type: 'Polygon' as const };
  for (const ring of ['1,2', '1,2,3\n3,4\n4,5', '1,2\n3,4\n3,4\n4,5', '1,1\n2,2\n3,3', '0,0\n4,4\n0,5\n5,0', '179,1\n-179,1\n179,2',
    Array.from({length:500}, (_,i) => `${i/10},${i/10}`).join('\n')]) {
    expect(() => parseDraft({ ...poly, ring })).toThrow();
  }
});