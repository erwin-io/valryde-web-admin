import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { of } from 'rxjs';
import { TrackingOptions } from '../fleet/tracking-options';
import { API_BASE_URL } from '../../core/api/api-config';
import { AuthService } from '../../core/auth/auth.service';
import { DeviationPage } from './deviation.page';

describe('Deviation page', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it('loads history independently, refreshes current via authorized REST, clears both on denial', async () => {
    vi.useFakeTimers();
    const token = signal<string | null>('fixture-token');
    class Socket extends EventTarget { send = vi.fn(); close = vi.fn(); }
    const socket = new Socket();
    vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
    TestBed.configureTestingModule({
      providers: [{ provide: TrackingOptions, useValue: { operators: () => of([]), network: () => of({routes:[{id:"route-1",label:"01K"}],directions:[]}), jeepneys: () => of([]) } }, provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: 'http://localhost/api' },
        { provide: AuthService, useValue: { token } }],
    });
    const fixture = TestBed.createComponent(DeviationPage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    const history = http.expectOne(req => req.url.endsWith('/compliance-events'));
    expect(history.request.params.get('limit')).toBe('50');
    expect(history.request.params.get('offset')).toBe('0');
    history.flush({ events: [{ id: 'event', jeepneyId: 'v', routeId:'route-1', directionId: null, type: 'ROUTE_REENTRY',
      fixTime: new Date(Date.now() - 1000).toISOString(), distanceM: 10, corridorM: 50, stateRevision: '1' }], nextOffset: null });
    socket.dispatchEvent(new Event('open'));
    socket.dispatchEvent(new MessageEvent('message', { data: '{"type":"ready","schemaVersion":1,"mode":"push"}' }));
    await vi.advanceTimersByTimeAsync(800);
    const url = 'http://localhost/api/admin/tracking/vehicles';
    http.expectOne(url).flush({ schemaVersion: 1, complete: true, snapshotAt: new Date().toISOString(), vehicles: [{
      jeepneyId: 'v', plateNo: 'FIXTURE PLATE', operatorId: null, routeId:'route-1', directionId: null,
      trackerStatus: 'ONLINE', locationStatus: 'CURRENT', routeCompliance: 'OFF_ROUTE', deviationDistanceM: 75,
      position: { fixTime: new Date(Date.now() - 1000).toISOString() }, availableUntil: new Date(Date.now() + 20000).toISOString(),
    }] });
    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('FIXTURE PLATE');
    expect(fixture.nativeElement.textContent).toContain('Re-entry');
    expect(fixture.nativeElement.textContent).toContain('01K');
    expect(fixture.nativeElement.textContent).toContain('Unknown');
    socket.dispatchEvent(new MessageEvent('message', { data: '{"type":"tracking-changed","schemaVersion":1}' }));
    await vi.advanceTimersByTimeAsync(800);
    http.expectOne(url).flush({}, { status: 403, statusText: 'Forbidden' });
    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('FIXTURE PLATE');
    expect(fixture.nativeElement.textContent).not.toContain('Re-entry');
    expect(fixture.nativeElement.textContent).toContain('access denied');
    expect(socket.close).toHaveBeenCalled();
    fixture.destroy();
    http.verify();
  });
});
