import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { GeofencesPage } from './geofences.page';
import { Draft, Geofence } from './geofence.model';

describe('Admin geofence management', () => {
  let fixture: ComponentFixture<GeofencesPage>;
  let http: HttpTestingController;
  const endpoint = '/api/admin/geofences';
  const zone: Geofence = { id: '10000000-0000-4000-8000-000000000001', name: 'Terminal',
    shape: { type: 'Circle', center: [123.9, 10.3], radiusMeters: 100 },
    createdAt: '2026-12-22T00:00:00Z', updatedAt: '2026-12-22T00:00:00Z', archivedAt: null };
  const page = () => fixture.componentInstance as unknown as {
    changeScope(include: boolean): void; changePage(direction: number): void;
    view(id: string): void; open(row?: Geofence): void; save(draft: Draft): void;
    draft: Draft; requestArchive(row: Geofence): void; archive(row: Geofence): void;
  };
  const requestList = (scope: string, offset: string) => {
    const req = http.expectOne(r => r.method === 'GET' && r.url === endpoint);
    expect(req.request.params.get('scope')).toBe(scope);
    expect(req.request.params.get('limit')).toBe('25');
    expect(req.request.params.get('offset')).toBe(offset);
    return req;
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [GeofencesPage], providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GeofencesPage);
    requestList('active', '0').flush({ geofences: [zone], hasMore: true });
    await fixture.whenStable();
  });
  afterEach(() => http.verify());

  it('list pages and archive filter follow the server query contract', async () => {
    page().changePage(1);
    requestList('active', '25').flush({ geofences: [], hasMore: false });
    page().changeScope(true);
    requestList('all', '0').flush({ geofences: [{ ...zone, archivedAt: zone.updatedAt }], hasMore: false });
    await fixture.whenStable();
    expect(text()).toContain('Archived');
    expect(text()).not.toContain('Archive Terminal');
    expect((fixture.nativeElement as HTMLElement).querySelector('button[aria-label="Edit Terminal"]')).toBeNull();
  });

  it('validates locally and preserves a draft when the API rejects geometry', async () => {
    page().open();
    page().save(page().draft);
    http.expectNone(r => r.method === 'POST');
    Object.assign(page().draft, { name: 'Terminal', longitude: '123.9', latitude: '10.3', radius: '100' });
    page().save(page().draft);
    const req = http.expectOne({ method: 'POST', url: endpoint });
    expect(req.request.body).toEqual({ name: zone.name, shape: zone.shape });
    req.flush({ error: { code: 'VALIDATION_ERROR', message: 'Geometry does not meet constraints' } }, { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();
    expect(text()).toContain('Geometry does not meet constraints');
    expect(page().draft.name).toBe('Terminal');
  });

  it('loads details, patches active records, and archives only after confirmation', async () => {
    page().view(zone.id);
    http.expectOne({ method: 'GET', url: endpoint + '/' + zone.id }).flush({ geofence: zone });
    page().open(zone);
    page().draft.name = 'Updated';
    page().save(page().draft);
    const patch = http.expectOne({ method: 'PATCH', url: endpoint + '/' + zone.id });
    expect(patch.request.body.name).toBe('Updated');
    patch.flush({ geofence: { ...zone, name: 'Updated' } });
    requestList('active', '0').flush({ geofences: [zone], hasMore: false });
    page().requestArchive(zone);
    http.expectNone(r => r.method === 'DELETE');
    page().archive(zone);
    http.expectOne({ method: 'DELETE', url: endpoint + '/' + zone.id }).flush(null, { status: 204, statusText: 'No Content' });
    requestList('active', '0').flush({ geofences: [], hasMore: false });
    await fixture.whenStable();
    expect(text()).toContain('Geofence archived');
  });
});
