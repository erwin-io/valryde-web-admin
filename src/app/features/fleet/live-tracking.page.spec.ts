import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { vi } from 'vitest';
import { API_BASE_URL } from '../../core/api/api-config';
import { AuthService } from '../../core/auth/auth.service';
import { LiveTrackingPage } from './live-tracking.page';

describe('Live tracking page authorization', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('uses authorized REST after socket readiness and invalidation, then clears data on denial', async () => {
    vi.useFakeTimers();
    const auth = signal<string | null>('fixture-token');
    class Socket extends EventTarget {
      send = vi.fn();
      close = vi.fn();
    }
    const socket = new Socket();
    vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: API_BASE_URL, useValue: 'http://localhost/api' },
        { provide: AuthService, useValue: { token: auth } }],
    });
    TestBed.overrideComponent(LiveTrackingPage, { set: { template: '<div #map></div>{{ state() }} @for (v of vehicles(); track v.row.jeepneyId) { {{v.row.plateNo}} }' } });
    const fixture = TestBed.createComponent(LiveTrackingPage);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    socket.dispatchEvent(new Event('open'));
    expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ type: 'authenticate', token: 'fixture-token' }));
    socket.dispatchEvent(new MessageEvent('message', { data: '{"type":"ready","schemaVersion":1,"mode":"push"}' }));
    await vi.advanceTimersByTimeAsync(800);
    const url = 'http://localhost/api/admin/tracking/vehicles';
    http.expectOne(url).flush({ schemaVersion: 1, complete: true, vehicles: [{
      jeepneyId: 'v', plateNo: 'FIXTURE PLATE', operatorId: null, directionId: null,
      trackerStatus: 'UNKNOWN', locationStatus: 'NONE', position: null, availableUntil: null,
    }] });
    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('FIXTURE PLATE');
    socket.dispatchEvent(new MessageEvent('message', { data: '{"type":"tracking-changed","schemaVersion":1}' }));
    await vi.advanceTimersByTimeAsync(800);
    http.expectOne(url).flush({}, { status: 403, statusText: 'Forbidden' });
    await vi.advanceTimersByTimeAsync(1);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('FIXTURE PLATE');
    expect(fixture.nativeElement.textContent).toContain('denied');
    expect(socket.close).toHaveBeenCalled();
    fixture.destroy();
    http.verify();
  });
});
