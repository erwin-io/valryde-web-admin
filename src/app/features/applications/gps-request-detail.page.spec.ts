import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { gpsRequest } from '../../../testing/application-fixtures';
import { apiError, jeepney } from '../../../testing/fixtures';
import { DeviceMapping, GpsSetupRequest } from './applications.models';
import { GpsRequestDetailPage } from './gps-request-detail.page';

const GPS = '/api/gps-setup-requests';
const JEEPS = '/api/jeepneys';
const ID = 'g1';
const BASE = `/api/admin/gps-setup-requests/${ID}`;
const unit = jeepney({ id: 'j1', plateNo: 'ABC 1234' });
const savedMapping: DeviceMapping = { id: 'm1', gpsSetupRequestId: ID, gpsDeviceId: 'd1', jeepneyId: 'j1',
  imei: '860000000000001', serialNumber: 'VAL-TEST-0001', traccarUniqueId: 'valryde-test-device-0001',
  mappedAt: '2026-11-02T10:00:00.000Z' };

describe('GpsRequestDetailPage', () => {
  let fixture: ComponentFixture<GpsRequestDetailPage>;
  let http: HttpTestingController;
  let confirm: boolean;
  let dialogOpen: ReturnType<typeof vi.fn>;

  async function open(request: Partial<GpsSetupRequest>, mapping: DeviceMapping | null = null) {
    confirm = true;
    dialogOpen = vi.fn(() => ({ afterClosed: () => of(confirm), close: vi.fn() }));
    TestBed.configureTestingModule({
      imports: [GpsRequestDetailPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MatDialog, useValue: { open: dialogOpen } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GpsRequestDetailPage);
    fixture.componentRef.setInput('requestId', ID);
    await fixture.whenStable();
    flushLoad(request, mapping);
    await fixture.whenStable();
  }

  function flushLoad(request: Partial<GpsSetupRequest>, mapping: DeviceMapping | null = null) {
    http.expectOne(GPS).flush({ requests: [gpsRequest({ id: ID, jeepneyId: 'j1', ...request })] });
    http.expectOne(JEEPS).flush({ jeepneys: [unit] });
    http.expectOne(`${BASE}/device-mapping`).flush({ mapping });
  }

  afterEach(() => http.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const text = () => el().textContent ?? '';
  const buttons = () => Array.from(el().querySelectorAll('button')).map((b) => b.textContent?.trim());
  const click = async (label: string) => {
    Array.from(el().querySelectorAll('button')).find((b) => b.textContent?.trim() === label)!.click();
    await fixture.whenStable();
  };
  const page = () =>
    fixture.componentInstance as unknown as {
      transitionForm: { patchValue(v: object): void };
      mappingForm: { setValue(v: object): void };
      verificationForm: { setValue(v: object): void };
    };
  const submitForm = async (selector: string) => {
    el().querySelector(`section[aria-labelledby="${selector}"] form`)!.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
  };

  it('offers only Approve and Reject for a pending request', async () => {
    await open({ status: 'PENDING' });
    expect(buttons()).toEqual(expect.arrayContaining(['Approve installation', 'Reject request']));
    expect(buttons()).not.toContain('Schedule installation');
    expect(text()).not.toContain('Device mapping');
    expect(text()).not.toContain('Record verification');
  });

  it('approves after confirmation and re-reads the request', async () => {
    await open({ status: 'PENDING' });
    await click('Approve installation');
    const req = http.expectOne(`${BASE}/status`);
    expect(req.request.body).toEqual({ status: 'APPROVED' });
    expect(dialogOpen.mock.calls[1][1].disableClose).toBe(true);
    const progressClose = dialogOpen.mock.results[1].value.close;
    req.flush({ request: gpsRequest({ id: ID, status: 'APPROVED' }) });
    await fixture.whenStable();
    flushLoad({ status: 'APPROVED' });
    await fixture.whenStable();
    expect(buttons()).toContain('Schedule installation');
    expect(progressClose).toHaveBeenCalledOnce();
  });

  it('requires a reason to reject and sends it trimmed', async () => {
    await open({ status: 'APPROVED' });
    await click('Reject request');
    expect(dialogOpen).not.toHaveBeenCalled();
    expect(text()).toContain('Enter a reason');
    page().transitionForm.patchValue({ rejectedReason: '  Unit unavailable  ' });
    await click('Reject request');
    expect(dialogOpen.mock.calls[0][1].data.destructive).toBe(true);
    const req = http.expectOne(`${BASE}/status`);
    expect(req.request.body).toEqual({ status: 'REJECTED', rejectedReason: 'Unit unavailable' });
    req.flush({ request: gpsRequest({ id: ID, status: 'REJECTED' }) });
    await fixture.whenStable();
    flushLoad({ status: 'REJECTED', rejectedReason: 'Unit unavailable' });
    await fixture.whenStable();
    expect(text()).toContain('Unit unavailable');
    expect(buttons()).not.toContain('Reject request');
  });

  it('requires a date to schedule and sends it as ISO 8601', async () => {
    await open({ status: 'APPROVED' });
    await click('Schedule installation');
    expect(text()).toContain('Choose when the installation will happen.');
    page().transitionForm.patchValue({ scheduledAt: '2026-11-02T09:30' });
    await click('Schedule installation');
    const req = http.expectOne(`${BASE}/status`);
    expect(req.request.body).toEqual({ status: 'SCHEDULED', scheduledAt: new Date('2026-11-02T09:30').toISOString() });
    req.flush({ request: gpsRequest({ id: ID, status: 'SCHEDULED' }) });
    await fixture.whenStable();
    flushLoad({ status: 'SCHEDULED' });
  });

  it('sends nothing when a transition is cancelled', async () => {
    await open({ status: 'SCHEDULED' });
    confirm = false;
    await click('Mark installed');
    http.expectNone(`${BASE}/status`);
  });

  it('surfaces an invalid transition (409) and re-reads', async () => {
    await open({ status: 'SCHEDULED' });
    await click('Mark installed');
    http.expectOne(`${BASE}/status`).flush(apiError('CONFLICT', 'Invalid GPS setup transition: INSTALLED to INSTALLED', 'req-t'), { status: 409, statusText: 'Conflict' });
    await fixture.whenStable();
    flushLoad({ status: 'INSTALLED', verificationStatus: 'PENDING' });
    await fixture.whenStable();
    expect(text()).toContain('Invalid GPS setup transition');
  });

  it('marks a scheduled installation and rereads the installed status', async () => {
    await open({ status: 'SCHEDULED', scheduledAt: '2026-11-02T10:00:00.000Z' }, savedMapping);
    await click('Mark installed');
    const patch = http.expectOne({ method: 'PATCH', url: BASE + '/status' });
    expect(patch.request.body).toEqual({ status: 'INSTALLED' });
    patch.flush({ request: gpsRequest({ id: ID, status: 'INSTALLED', verificationStatus: 'PENDING' }) });
    await fixture.whenStable();
    flushLoad({ status: 'INSTALLED', verificationStatus: 'PENDING', installedAt: '2026-11-02T11:00:00.000Z' }, savedMapping);
    await fixture.whenStable();
    expect(buttons()).not.toContain('Mark installed');
    expect(buttons()).toContain('Record verification');
  });


  describe('device mapping', () => {
    it('keeps the three outlined mapping fields in full-width vertical form rows with helper and error text', async () => {
      await open({ status: 'SCHEDULED' });
      const form = el().querySelector('section[aria-labelledby="mapping-title"] form')!;
      const fields = Array.from(form.querySelectorAll('mat-form-field'));
      expect(fields).toHaveLength(3);
      expect(fields.map(field => field.querySelector('input')?.getAttribute('formcontrolname')))
        .toEqual(['imei', 'serialNumber', 'traccarUniqueId']);
      for (const field of fields) {
        expect(field.parentElement).toBe(form);
        expect(field.classList.contains('full')).toBe(true);
        expect(field.querySelector('.mat-mdc-form-field-subscript-dynamic-size')).not.toBeNull();
        expect(field.querySelector('mat-hint')).not.toBeNull();
      }
      const imei = form.querySelector<HTMLInputElement>('input[formcontrolname="imei"]')!;
      expect(imei.required).toBe(false);
      expect(form.querySelector<HTMLInputElement>('input[formcontrolname="serialNumber"]')!.required).toBe(true);
      expect(form.querySelector<HTMLInputElement>('input[formcontrolname="traccarUniqueId"]')!.required).toBe(true);
      await submitForm('mapping-title');
      expect(text()).not.toContain('Enter 14 to 17 digits.');
      expect(text()).toContain('Optional; 14–17 digits if available.');
      expect(text()).toContain('Enter a serial number of up to 128 characters.');
      expect(text()).toContain('Enter an identifier of up to 128 characters.');
      expect(dialogOpen).not.toHaveBeenCalled();
      http.expectNone(BASE + '/device-mapping');
    });

    it('validates the IMEI before calling the API', async () => {
      await open({ status: 'SCHEDULED' });
      page().mappingForm.setValue({ imei: '12345', serialNumber: 'S-1', traccarUniqueId: 'dev-1' });
      await submitForm('mapping-title');
      expect(text()).toContain('Enter 14 to 17 digits.');
      expect(dialogOpen).not.toHaveBeenCalled();
    });

    it.each(['', '   '])('maps with unavailable IMEI %j, omits it from the request, and shows the null saved IMEI', async (imei) => {
      await open({ status: 'SCHEDULED' });
      page().mappingForm.setValue({ imei, serialNumber: ' VAL-TEST-0001 ', traccarUniqueId: ' fixture-id ' });
      await submitForm('mapping-title');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('IMEI not provided');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('fixture-id');
      const req = http.expectOne({ method: 'POST', url: BASE + '/device-mapping' });
      expect(req.request.body).toEqual({ serialNumber: 'VAL-TEST-0001', traccarUniqueId: 'fixture-id' });
      const unavailable = { ...savedMapping, imei: null, traccarUniqueId: 'fixture-id' };
      req.flush({ mapping: unavailable }, { status: 201, statusText: 'Created' });
      await fixture.whenStable();
      flushLoad({ status: 'SCHEDULED' }, unavailable);
      await fixture.whenStable();
      expect(text()).toContain('Device mapped');
      expect(text()).toContain('Not provided');
      expect(text()).toContain('fixture-id');
      expect(el().querySelector('section[aria-labelledby="mapping-title"]')).toBeNull();
    });

    it('maps after confirmation and reconciles the saved mapping through G10', async () => {
      await open({ status: 'SCHEDULED' });
      page().mappingForm.setValue({ imei: '860000000000001', serialNumber: ' VAL-TEST-0001 ', traccarUniqueId: ' valryde-test-device-0001 ' });
      await submitForm('mapping-title');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('no operation to change or remove a mapping');
      const req = http.expectOne(`${BASE}/device-mapping`);
      expect(req.request.body).toEqual({ imei: '860000000000001', serialNumber: 'VAL-TEST-0001', traccarUniqueId: 'valryde-test-device-0001' });
      req.flush({
        mapping: { id: 'm1', gpsSetupRequestId: ID, gpsDeviceId: 'd1', jeepneyId: 'j1', imei: '860000000000001', serialNumber: 'VAL-TEST-0001', traccarUniqueId: 'valryde-test-device-0001', mappedAt: '2026-11-02T10:00:00.000Z' },
      }, { status: 201, statusText: 'Created' });
      await fixture.whenStable();
      flushLoad({ status: 'SCHEDULED' }, savedMapping);
      await fixture.whenStable();
      expect(text()).toContain('Device mapped');
      expect(text()).toContain('Saved mapping from the application API');
      expect(el().querySelector('section[aria-labelledby="mapping-title"]')).toBeNull();
    });

    it('explains a duplicate device or jeepney mapping (409 DEVICE_MAPPING_CONFLICT)', async () => {
      await open({ status: 'INSTALLED', verificationStatus: 'PENDING' });
      page().mappingForm.setValue({ imei: '860000000000001', serialNumber: 'S-1', traccarUniqueId: 'dev-1' });
      await submitForm('mapping-title');
      http.expectOne(`${BASE}/device-mapping`).flush(apiError('DEVICE_MAPPING_CONFLICT', 'Device or Traccar identity is already mapped', 'req-m'), { status: 409, statusText: 'Conflict' });
      await fixture.whenStable();
      flushLoad({ status: 'INSTALLED', verificationStatus: 'PENDING' }, savedMapping);
      await fixture.whenStable();
      expect(text()).toContain('Device mapped');
      expect(el().querySelector('section[aria-labelledby="mapping-title"]')).toBeNull();
    });
  });

  describe('verification', () => {
    it('requires a saved device mapping before allowing verification', async () => {
      await open({ status: 'INSTALLED', verificationStatus: 'PENDING' });
      expect(text()).toContain('Map a device before recording verification');
      expect(el().querySelector('section[aria-labelledby="verify-title"] form')).toBeNull();
      expect(dialogOpen).not.toHaveBeenCalled();
      http.expectNone(BASE + '/verification');
    });


    it('activates only when all four checks pass', async () => {
      await open({ status: 'INSTALLED', verificationStatus: 'PENDING' }, savedMapping);
      page().verificationForm.setValue({ powerOk: true, simOk: true, serverOk: true, gpsFixOk: true, notes: '' });
      await submitForm('verify-title');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('will be activated');
      const req = http.expectOne(`${BASE}/verification`);
      expect(req.request.body).toEqual({ powerOk: true, simOk: true, serverOk: true, gpsFixOk: true });
      req.flush({ request: gpsRequest({ id: ID, status: 'INSTALLED', verificationStatus: 'VERIFIED' }) });
      await fixture.whenStable();
      flushLoad({ status: 'INSTALLED', verificationStatus: 'VERIFIED', verifiedAt: '2026-11-02T11:00:00.000Z', verificationChecks: { powerOk: true, simOk: true, serverOk: true, gpsFixOk: true } });
      await fixture.whenStable();
      expect(el().querySelector('section[aria-labelledby="verify-title"]')).toBeNull();
      expect(text()).toContain('Pass — Valid GPS fix');
    });

    it('records a failure with notes when a check fails', async () => {
      await open({ status: 'INSTALLED', verificationStatus: 'PENDING' }, savedMapping);
      page().verificationForm.setValue({ powerOk: true, simOk: true, serverOk: true, gpsFixOk: false, notes: 'No fix indoors' });
      await submitForm('verify-title');
      expect(dialogOpen.mock.calls[0][1].data.destructive).toBe(true);
      expect(http.expectOne(`${BASE}/verification`).request.body).toEqual({ powerOk: true, simOk: true, serverOk: true, gpsFixOk: false, notes: 'No fix indoors' });
    });

    it('shows the server explanation and refetches on a stale mapping (409 GPS_NOT_INSTALLED)', async () => {
      await open({ status: 'INSTALLED', verificationStatus: 'PENDING' }, savedMapping);
      page().verificationForm.setValue({ powerOk: true, simOk: true, serverOk: true, gpsFixOk: true, notes: '' });
      await submitForm('verify-title');
      http.expectOne(`${BASE}/verification`).flush(apiError('GPS_NOT_INSTALLED', 'A device mapping is required before verification'), { status: 409, statusText: 'Conflict' });
      await fixture.whenStable();
      flushLoad({ status: 'INSTALLED', verificationStatus: 'PENDING' });
      await fixture.whenStable();
      expect(text()).toContain('Verification was not recorded. A device mapping is required before verification');
      expect(el().querySelector('section[aria-labelledby="verify-title"]')).toBeNull();
    });
  });

  it('shows no actions for a rejected request and never claims live device status', async () => {
    await open({ status: 'REJECTED', rejectedReason: 'Duplicate request' });
    expect(text()).toContain('Duplicate request');
    expect(el().querySelectorAll('form')).toHaveLength(0);
    expect(el().querySelector('.contract-gate')?.textContent).toContain('Live device connectivity');
    const terms = Array.from(el().querySelectorAll('dt')).map((d) => d.textContent ?? '').join(' ');
    expect(terms).not.toMatch(/online|last position|speed|battery/i);
  });

  it('reads an existing mapping on a fresh visit and never offers duplicate mapping', async () => {
    await open({ status: 'INSTALLED', verificationStatus: 'VERIFIED' }, savedMapping);
    expect(text()).toContain(savedMapping.serialNumber);
    expect(text()).toContain('Saved mapping from the application API');
    expect(el().querySelector('section[aria-labelledby="mapping-title"]')).toBeNull();
  });

  it('does not send duplicate writes and restores actions after cancellation', async () => {
    await open({ status: 'PENDING' });
    await click('Approve installation');
    (fixture.componentInstance as unknown as { transition(s: string): void }).transition('APPROVED');
    const req = http.expectOne(`${BASE}/status`);
    req.flush(apiError('FORBIDDEN', 'Denied', 'req-permission'), { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(text()).toContain('req-permission');
    confirm = false;
    await click('Approve installation');
    http.expectNone(`${BASE}/status`);
    expect(Array.from(el().querySelectorAll('button')).find(b => b.textContent?.trim() === 'Approve installation')!.disabled).toBe(false);
  });

  it.each([403, 500])('fails closed when the mapping read returns %s and can retry', async status => {
    await open({ status: 'SCHEDULED' });
    (fixture.componentInstance as unknown as { load(): void }).load();
    http.expectOne(GPS).flush({ requests: [gpsRequest({ id: ID, jeepneyId: 'j1', status: 'SCHEDULED' })] });
    http.expectOne(JEEPS).flush({ jeepneys: [unit] });
    http.expectOne(`${BASE}/device-mapping`).flush(apiError('FORBIDDEN', 'Mapping read failed', 'req-read'), { status, statusText: 'Failure' });
    await fixture.whenStable();
    expect(el().querySelectorAll('form')).toHaveLength(0);
    expect(text()).toContain(status === 403 ? 'You do not have permission' : 'could not be loaded');
    (fixture.componentInstance as unknown as { load(): void }).load();
    flushLoad({ status: 'SCHEDULED' }, savedMapping);
    await fixture.whenStable();
    expect(text()).toContain('Device mapped');
  });

  it('shows not-found and permission states', async () => {
    confirm = true;
    TestBed.configureTestingModule({
      imports: [GpsRequestDetailPage],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GpsRequestDetailPage);
    fixture.componentRef.setInput('requestId', 'missing');
    await fixture.whenStable();
    http.expectOne(GPS).flush({ requests: [] });
    http.expectOne(JEEPS).flush({ jeepneys: [] });
    await fixture.whenStable();
    expect(text()).toContain('Record not found');
    (fixture.componentInstance as unknown as { load(): void }).load();
    http.expectOne(JEEPS).flush({ jeepneys: [] });
    http.expectOne(GPS).flush(apiError('FORBIDDEN', 'No'), { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(text()).toContain('You do not have permission to view this');
  });
});
