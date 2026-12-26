import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, ComponentFixture } from '@angular/core/testing';
import { signal } from '@angular/core';
import { AuthService } from '../../core/auth/auth.service';
import { CsvExportService } from '../../shared/reports/csv-export';
import { TrackingReportsPage } from './tracking-reports.page';
import { reportQuery } from './tracking-reports.service';

const id = '00000000-0000-4000-8000-000000000001';
describe('Tracking reports and system health', () => {
  let fixture: ComponentFixture<TrackingReportsPage>;
  let http: HttpTestingController;
  const token = signal<string | null>('fixture-token');
  const download = vi.fn();
  const page = () => fixture.componentInstance as unknown as {
    jeepney: { set(id: string): void }; kind: { set(kind: string): void }; submit(): void;
    exportCsv(): void; reloadHealth(): void; page(offset: number): void;
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  beforeEach(async () => {
    token.set('fixture-token'); download.mockReset();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: AuthService, useValue: { token } }, { provide: CsvExportService, useValue: { download } }] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(TrackingReportsPage);
    await fixture.whenStable();
    http.expectOne('/api/jeepneys').flush({ jeepneys: [{ id, plateNo: 'TEST PLATE' }] });
  });
  afterEach(() => http.verify());
  function health(status = 200) {
    http.expectOne('/api/admin/system/component-health').flush({
      api: 'READY', checkedAt: new Date().toISOString(), database: status === 503 ? 'UNKNOWN' : 'READY',
      bridgeWriter: status === 503 ? 'UNKNOWN' : 'NOT_READY', traccarRest: 'NOT_CONFIGURED',
    }, { status, statusText: status === 200 ? 'OK' : 'Unavailable' });
  }
  function positionRequest() { return http.expectOne(r => r.url === '/api/admin/tracking/jeepneys/' + id + '/history'); }
  it('renders actual authorized component statuses, including partial 503 and not configured', async () => {
    health(503); await fixture.whenStable();
    expect(text()).toContain('Unknown'); expect(text()).toContain('Not configured');
    expect(text()).toContain('Not measured by this check');
    page().reloadHealth(); health(); await fixture.whenStable();
    expect(text()).toContain('Not ready'); expect(text()).toContain('Ready');
  });
  it('reports fresh Bridge-observed connectivity and never infers it from an old direct probe', async () => {
    const now = new Date().toISOString();
    const read = (label: string) => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('dt'))
      .find(dt => dt.textContent?.trim() === label)?.nextElementSibling?.textContent?.trim();
    http.expectOne('/api/admin/system/component-health').flush({
      api: 'READY', database: 'READY', bridgeWriter: 'READY', traccarRest: 'NOT_CONFIGURED',
      traccarConnection: 'READY', checkedAt: now, bridgeLastHeartbeatAt: now,
    });
    await fixture.whenStable();
    expect(read('Traccar connection (Bridge-observed)')).toBe('Ready');
    expect(read('Direct Traccar REST probe')).toBe('Not configured');
    expect(read('Last Bridge heartbeat')).not.toBe('Unknown');
    page().reloadHealth();
    http.expectOne('/api/admin/system/component-health').flush({
      api: 'READY', database: 'READY', bridgeWriter: 'NOT_READY', traccarRest: 'NOT_CONFIGURED',
      traccarConnection: 'UNKNOWN', checkedAt: now, bridgeLastHeartbeatAt: new Date(Date.now() - 60000).toISOString(),
    });
    await fixture.whenStable();
    expect(read('Traccar connection (Bridge-observed)')).toBe('Unknown');
    expect(read('Tracking Bridge writer lease')).toBe('Not ready');
    page().reloadHealth();
    http.expectOne('/api/admin/system/component-health').flush({
      api: 'READY', database: 'READY', bridgeWriter: 'READY', traccarRest: 'READY', checkedAt: now,
    });
    await fixture.whenStable();
    expect(read('Traccar connection (Bridge-observed)')).toBe('Unknown');
    expect(read('Last Bridge heartbeat')).toBe('Unknown');
  });
  it('shows successful position rows, exports only returned page then clears on provider outage', async () => {
    health(); page().jeepney.set(id); page().submit();
    const req = positionRequest();
    expect(req.request.params.get('limit')).toBe('50');
    expect(req.request.params.get('offset')).toBe('0');
    const now = new Date().toISOString();
    req.flush({ positions: [{ jeepneyId: id, latitude: 10.12345, longitude: 123.9, fixTime: now,
      deviceTime: now, serverTime: now, speedKph: 14.2, heading: 90 }], nextOffset: 50 });
    await fixture.whenStable(); expect(text()).toContain('10.12345');
    page().exportCsv(); expect(download.mock.calls[0][0]).toBe('valryde-gps-history-page.csv');
    expect(download.mock.calls[0][1]).toHaveLength(1);
    page().page(50); const next = positionRequest(); expect(next.request.params.get('offset')).toBe('50');
    next.flush({ error: { code: 'TRACKING_HISTORY_UNAVAILABLE' } }, { status: 503, statusText: 'Unavailable' });
    await fixture.whenStable(); expect(text()).toContain('Report unavailable'); expect(text()).not.toContain('10.12345');
    page().exportCsv(); expect(download).toHaveBeenCalledOnce();
    page().submit(); positionRequest().flush({ positions: [], nextOffset: null });
    await fixture.whenStable(); expect(text()).toContain('No GPS positions returned');
  });
  it('loads compliance records separately and removes all data on access denial', async () => {
    health(); page().kind.set('events'); page().submit();
    const req = http.expectOne(r => r.url === '/api/admin/tracking/compliance-events');
    expect(req.request.params.has('jeepneyId')).toBe(false);
    req.flush({ events: [{ id, jeepneyId:id, routeId:id, directionId:null, type:'ROUTE_REENTRY', fixTime: new Date().toISOString(),
      distanceM: 12, corridorM: 75, stateRevision: '1' }], nextOffset: null });
    await fixture.whenStable(); expect(text()).toContain('Re-entry'); page().exportCsv();
    expect(download.mock.calls[0][0]).toBe('valryde-compliance-history-page.csv');
    expect(download.mock.calls[0][1][0]).toMatchObject({routeId:id,directionId:null});
    expect(download.mock.calls[0][2].map((column:{heading:string})=>column.heading)).toContain('Route ID');
    expect(text()).toContain('Recorded direction ID');
    expect(text()).toContain('Unknown');
    page().reloadHealth();
    http.expectOne('/api/admin/system/component-health').flush({}, { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable(); expect(text()).toContain('access denied'); expect(text()).not.toContain('Re-entry');
    page().exportCsv(); expect(download).toHaveBeenCalledOnce();
  });
  it('enforces history window and UUID before requests', () => {
    health();
    expect(reportQuery('positions', id, '2026-12-20T00:00Z', '2026-12-21T00:01Z')).toBeNull();
    expect(reportQuery('positions', '', '2026-12-20T00:00Z', '2026-12-21T00:00Z')).toBeNull();
    expect(reportQuery('events', '', '2026-12-01T00:00Z', '2026-12-31T00:00Z')).toBeTruthy();
    expect(reportQuery('events', '', '2026-02-30T09:00', '2026-03-02T09:00')).toBeNull();
    expect(reportQuery('positions', id, '2026-12-22T09:00', '2026-12-22T10:00')?.from).toBe(new Date(2026, 11, 22, 9, 0).toISOString());
    expect(reportQuery('events', 'invalid', '2026-12-01T00:00Z', '2026-12-31T00:00Z')).toBeNull();
  });
});
