import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { gpsRequest, vehicleApplication } from '../../../testing/application-fixtures';
import { user } from '../../../testing/fixtures';
import { AuthService } from '../../core/auth/auth.service';
import { NAVIGATION } from '../../shell/navigation';
import { DashboardPage } from './dashboard.page';

describe('DashboardPage', () => {
  let fixture: ComponentFixture<DashboardPage>;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [DashboardPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: signal(user()) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DashboardPage);
  });

  afterEach(() => http.verify());


  const trackingUrl = '/api/admin/tracking/vehicles';
  const flushRegistry = () => {
    http.expectOne(r => r.url === '/api/operators' && r.params.get('pageSize') === '1').flush({ pagination:{ total: 7 } });
    http.expectOne('/api/jeepneys').flush({ jeepneys:[{}] });
    http.expectOne('/api/admin/transit-routes').flush({ routes:[{}, {}] });
  };
  const flushTracking = () => http.expectOne(trackingUrl).flush({
    schemaVersion:1, complete:true, snapshotAt:'2026-12-22T00:00:00Z',
    summary:{ total:4, online:2, offline:1, unknown:1, current:2, offRoute:1 },
  });
  const items = () =>
    Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('section[aria-labelledby="attention-title"] a')).map(
      (a) => ({ text: a.getAttribute('aria-label'), href: a.getAttribute('href') }),
    );

  it('counts pending work from the application and GPS lists and links to filtered queues', async () => {
    await fixture.whenStable();
    flushRegistry(); flushTracking();
    http.expectOne('/api/vehicle-applications').flush({
      applications: [vehicleApplication(), vehicleApplication({ id: 'a2' }), vehicleApplication({ id: 'a3', status: 'APPROVED' })],
    });
    http.expectOne('/api/gps-setup-requests').flush({
      requests: [
        gpsRequest({ id: 'g1', status: 'PENDING' }),
        gpsRequest({ id: 'g2', status: 'APPROVED' }),
        gpsRequest({ id: 'g3', status: 'SCHEDULED' }),
        gpsRequest({ id: 'g4', status: 'INSTALLED', verificationStatus: 'FAILED' }),
        gpsRequest({ id: 'g5', status: 'INSTALLED', verificationStatus: 'VERIFIED' }),
        gpsRequest({ id: 'g6', status: 'REJECTED' }),
      ],
    });
    await fixture.whenStable();
    expect(items()).toEqual([
      { text: '2 Vehicle applications awaiting review', href: '/applications/vehicles?filter=PENDING' },
      { text: '1 GPS requests awaiting approval', href: '/applications/gps?filter=PENDING' },
      { text: '1 GPS installations to schedule', href: '/applications/gps?filter=APPROVED' },
      { text: '2 Installations awaiting completion or verification', href: '/applications/gps?filter=ACTION' },
    ]);
    const dashboard = (fixture.nativeElement as HTMLElement).textContent;
    expect(dashboard).toMatch(/Operators\s*7/);
    expect(dashboard).toMatch(/Registered jeepneys\s*1/);
    expect(dashboard).toMatch(/Transit routes\s*2/);
    expect(dashboard).toMatch(/Online trackers\s*2/);
    expect(dashboard).toMatch(/Offline trackers\s*1/);
    expect(dashboard).toMatch(/Current positions\s*2/);
    expect(dashboard).toMatch(/Off-route vehicles\s*1/);
    expect(dashboard).toContain('This is not a live feed.');
    expect(dashboard).not.toMatch(/revenue|ridership|passengers/i);
  });

  it('shows a retryable message when counts cannot be loaded', async () => {
    await fixture.whenStable();
    flushRegistry(); flushTracking();
    http.expectOne('/api/gps-setup-requests').flush({ requests: [] });
    http.expectOne('/api/vehicle-applications').flush(null, { status: 500, statusText: 'Error' });
    await fixture.whenStable();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Pending work could not be loaded.');
  });

  it('keeps the independent registry visible but masks tracking on service failure or denial', async () => {
    await fixture.whenStable();
    http.expectOne('/api/gps-setup-requests').flush({ requests: [] });
    http.expectOne('/api/vehicle-applications').flush({ applications: [] });
    flushRegistry();
    http.expectOne(trackingUrl).flush(null, { status: 503, statusText: 'Unavailable' });
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toMatch(/Operators\s*7/);
    expect(host.textContent).toContain('Missing data is not zero.');
    expect(host.textContent).not.toContain('Online trackers');
    const button = [...host.querySelectorAll('button')].find(b => b.textContent?.includes('Refresh summary'));
    button?.click();
    flushRegistry();
    http.expectOne(trackingUrl).flush(null, { status:403, statusText:'Forbidden' });
    await fixture.whenStable();
    expect(host.textContent).toContain('This session cannot view these counts.');
    expect(host.textContent).not.toContain('Online trackers');
  });

  it('preserves every administrative shortcut, particularly the full Jeepneys link', async () => {
    await fixture.whenStable();
    flushRegistry(); flushTracking();
    http.expectOne('/api/vehicle-applications').flush({ applications: [] });
    http.expectOne('/api/gps-setup-requests').flush({ requests: [] });
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    const links = Array.from(host.querySelectorAll<HTMLAnchorElement>('.shortcuts-section a'));
    const expected = NAVIGATION.flatMap(group => group.items).filter(item => item.route !== '/dashboard');
    expect(links.map(link => link.getAttribute('href'))).toEqual(expected.map(item => item.route));
    const jeepneys = links.find(link => link.textContent?.includes('Jeepneys'));
    expect(jeepneys?.getAttribute('href')).toBe('/fleet/jeepneys');
    expect(host.querySelector('.queue-total')?.textContent).toContain('0 pending');
    expect(host.textContent).toContain('No pending work in these queues.');
    const segments = Array.from(host.querySelectorAll<HTMLElement>('.distribution span'));
    expect(segments.map(segment => segment.getAttribute('data-tone'))).toEqual(['success', 'warning', 'neutral']);
    expect(segments.map(segment => segment.style.width)).toEqual(['50%', '25%', '25%']);
  });
  it('renders a loading status before data and a real zero only after a complete snapshot', async () => {
    await fixture.whenStable();
    const text = () => (fixture.nativeElement as HTMLElement).textContent;
    expect(text()).toContain('Loading counts');
    expect(text()).not.toContain('Online trackers');
    http.expectOne('/api/vehicle-applications').flush({ applications: [] });
    http.expectOne('/api/gps-setup-requests').flush({ requests: [] });
    flushRegistry();
    http.expectOne(trackingUrl).flush({
      schemaVersion: 1, complete: true, snapshotAt: '2026-12-22T00:00:00Z',
      summary: { total: 0, online: 0, offline: 0, unknown: 0, current: 0, offRoute: 0 },
    });
    await fixture.whenStable();
    expect(text()).toMatch(/Online trackers\s*0/);
    expect((fixture.nativeElement as HTMLElement).querySelector('.distribution')).toBeNull();
    expect(text()).toContain('This is not a live feed.');
    expect((fixture.nativeElement as HTMLElement).querySelector('.summary-panels .metric dt')?.textContent).toBe('Operators');
  });
});
