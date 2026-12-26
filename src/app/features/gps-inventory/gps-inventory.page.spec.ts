import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { gpsRequest } from '../../../testing/application-fixtures';
import { GpsInventoryPage } from './gps-inventory.page';

describe('GPS inventory', () => {
  let fixture: ComponentFixture<GpsInventoryPage>;
  let http: HttpTestingController;
  const gps = '/api/gps-setup-requests';
  const vehicles = '/api/admin/tracking/vehicles';
  const map = (id: string) => '/api/admin/gps-setup-requests/' + id + '/device-mapping';
  const first = gpsRequest({ id: 'r1', jeepneyId: 'j1', status: 'INSTALLED', verificationStatus: 'VERIFIED' });
  const second = gpsRequest({ id: 'r2', jeepneyId: 'j2', status: 'PENDING' });
  const root = () => fixture.nativeElement as HTMLElement;
  const text = () => root().textContent ?? '';
  const view = (index = 0) => root().querySelectorAll<HTMLButtonElement>('tbody button')[index].click();
  const snapshot = (trackers: object[]) => ({ snapshotAt: '2026-12-22T03:00:00Z', schemaVersion: 1, complete: true, vehicles: trackers });

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [GpsInventoryPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GpsInventoryPage);
  });
  afterEach(() => http.verify());

  it('joins the authorized tracker status by jeepney only, and reads mapping lazily', async () => {
    http.expectOne({ method: 'GET', url: gps }).flush({ requests: [first, second] });
    http.expectOne({ method: 'GET', url: vehicles }).flush(snapshot([{ jeepneyId: 'j1', plateNo: 'TEST-01', trackerStatus: 'ONLINE' }]));
    await fixture.whenStable();
    expect(text()).toContain('TEST-01');
    expect(text()).toContain('Online');
    expect(text()).toContain('Not in snapshot');
    http.expectNone(map('r1'));
    view();
    http.expectOne({ method: 'GET', url: map('r1') }).flush({ mapping: { id: 'm1', gpsSetupRequestId: 'r1', jeepneyId: 'j1',
      gpsDeviceId: 'd1', imei: '860000000000001', serialNumber: 'TEST-S1', traccarUniqueId: 'fixture', mappedAt: '2026-12-21T00:00:00Z' } });
    await fixture.whenStable();
    expect(text()).toContain('TEST-S1');
    expect(text()).toContain('does not confirm the device exists or is online in Traccar');
    expect(root().querySelector('a[href="/applications/gps/r1"]')).not.toBeNull();
    http.expectNone(r => r.method !== 'GET');
  });

  it('presents saved mapping in a Material details card with clear labels, source note, and workflow controls', async () => {
    http.expectOne(gps).flush({ requests: [first] });
    http.expectOne(vehicles).flush(snapshot([{ jeepneyId: 'j1', plateNo: 'TEST-01', trackerStatus: 'ONLINE' }]));
    await fixture.whenStable();
    view();
    const mappingRead = http.expectOne(map('r1'));
    fixture.detectChanges();
    expect(root().querySelector('mat-progress-spinner')).not.toBeNull();
    mappingRead.flush({ mapping: { id: 'm1', gpsSetupRequestId: 'r1', jeepneyId: 'j1',
      gpsDeviceId: 'd1', imei: '860000000000001', serialNumber: 'TEST-S1', traccarUniqueId: 'fixture',
      mappedAt: '2026-12-21T00:00:00Z' } });
    await fixture.whenStable();
    const card = root().querySelector('section[aria-labelledby="mapping-title"] mat-card')!;
    expect(card.querySelector('h2')?.textContent).toContain('Mapping for TEST-01');
    expect(card.querySelector('app-status-badge')?.textContent).toContain('Saved mapping');
    expect(card.querySelector('.mapping-request code')?.textContent).toBe('r1');
    const facts = Array.from(card.querySelectorAll('.mapping-fact'));
    expect(facts.map(fact => fact.querySelector('dt')?.textContent?.trim()))
      .toEqual(['Serial number', 'Configured Traccar unique ID', 'IMEI', 'VALRYDE device ID', 'Mapped at']);
    expect(facts.slice(0, 4).map(fact => fact.querySelector('dd')?.textContent?.trim()))
      .toEqual(['TEST-S1', 'fixture', '860000000000001', 'd1']);
    expect(facts[4].querySelector('time')?.getAttribute('datetime')).toBe('2026-12-21T00:00:00Z');
    expect(card.querySelector('.mapping-note')?.textContent).toContain('Saved mapping only. This does not confirm the device exists or is online in Traccar.');
    expect(card.querySelector('mat-card-actions a[href="/applications/gps/r1"]')).not.toBeNull();
    const close = Array.from(card.querySelectorAll('button')).find(button => button.textContent?.trim() === 'Close mapping')!;
    close.click(); await fixture.whenStable();
    expect(root().querySelector('section[aria-labelledby="mapping-title"]')).toBeNull();
    http.expectNone(r => r.method !== 'GET');
  });

  it('displays an existing saved mapping with no reported IMEI without inventing a value', async () => {
    http.expectOne(gps).flush({ requests: [first] });
    http.expectOne(vehicles).flush(snapshot([]));
    await fixture.whenStable();
    view();
    http.expectOne(map('r1')).flush({ mapping: { id: 'm1', gpsSetupRequestId: 'r1', jeepneyId: 'j1',
      gpsDeviceId: 'd1', imei: null, serialNumber: 'TEST-S1', traccarUniqueId: 'fixture', mappedAt: '2026-12-21T00:00:00Z' } });
    await fixture.whenStable();
    const mapping = root().querySelector('section[aria-labelledby="mapping-title"]')!;
    const imei = Array.from(mapping.querySelectorAll('.mapping-fact')).find(fact => fact.querySelector('dt')?.textContent?.trim() === 'IMEI');
    expect(imei?.querySelector('dd')?.textContent?.trim()).toBe('Not provided');
    expect(mapping.textContent).toContain('TEST-S1');
    expect(mapping.textContent).toContain('fixture');
    http.expectNone(r => r.method !== 'GET');
  });

  it('shows provider status unavailable on a failed snapshot, preserving the mapping workflow link', async () => {
    http.expectOne(gps).flush({ requests: [first] });
    http.expectOne(vehicles).flush({ error: { code: 'FORBIDDEN', message: 'Denied' } }, { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(text()).toContain('Vehicle tracker status unavailable');
    expect(text()).not.toContain('Offline');
    view();
    http.expectOne(map('r1')).flush({ mapping: null });
    await fixture.whenStable();
    expect(text()).toContain('No device has been mapped for this request');
    expect(root().querySelector('a[href="/applications/gps/r1"]')).not.toBeNull();
  });

  it('cancels superseded details and never treats a failed mapping read as unmapped', async () => {
    http.expectOne(gps).flush({ requests: [first, second] });
    http.expectOne(vehicles).flush(snapshot([]));
    await fixture.whenStable();
    view();
    const old = http.expectOne(map('r1'));
    view(1);
    expect(old.cancelled).toBe(true);
    http.expectOne(map('r2')).flush({ error: { code: 'NOT_FOUND', message: 'Request not found' } }, { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    expect(text()).toContain('Saved mapping unavailable');
    expect(text()).not.toContain('No device has been mapped');
    expect(root().querySelector('a[href="/applications/gps/r2"]')).not.toBeNull();
  });

  it('filters the sticky Material grid without querying or modifying mapping data', async () => {
    http.expectOne(gps).flush({ requests: [first, second] });
    http.expectOne(vehicles).flush(snapshot([{ jeepneyId: 'j1', plateNo: 'TEST-01', trackerStatus: 'ONLINE' }]));
    await fixture.whenStable();
    const toggle = root().querySelector<HTMLButtonElement>('app-filter-panel button');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    toggle?.click();
    await fixture.whenStable();
    const select = await TestbedHarnessEnvironment.loader(fixture).getHarness(MatSelectHarness);
    await select.open();
    await select.clickOptions({ text: 'Installed' });
    await fixture.whenStable();
    expect(root().querySelectorAll('tr[mat-row]').length).toBe(1);
    expect(root().querySelectorAll('tr[mat-header-row] th').length).toBe(5);
    expect(root().querySelector('.inventory-scroll[role=region]')).not.toBeNull();
    toggle?.click();
    await fixture.whenStable();
    expect(root().querySelectorAll('tr[mat-row]').length).toBe(1);
    http.expectNone(r => r.method !== 'GET' || r.url.includes('device-mapping'));
  });

  it('shows search and column headers on a genuinely empty ready inventory', async () => {
    http.expectOne(gps).flush({ requests: [] });
    http.expectOne(vehicles).flush(snapshot([]));
    await fixture.whenStable();
    expect(root().querySelectorAll('tr[mat-header-row] th')).toHaveLength(5);
    expect(root().querySelector('app-table-empty')?.textContent).toContain('No GPS installations found.');
    const search = root().querySelector('input[type=search]');
    expect(search).not.toBeNull();
    expect(search?.closest('app-filter-panel')).toBeNull();
    expect(root().querySelector('app-filter-panel button')?.getAttribute('aria-expanded')).toBe('false');
  });
});
