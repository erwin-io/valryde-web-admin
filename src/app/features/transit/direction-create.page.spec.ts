import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router, provideRouter } from '@angular/router';
import { apiError, direction, transitRoute } from '../../../testing/fixtures';
import { GEOMETRY_MAP_ENABLED, GeometryEditorPage as DirectionCreatePage } from './geometry-editor.page';
import { PLAN_ID, PLAN_URL, planDirection, planResponse } from './operating-plan.fixtures';
import { FormControl } from '@angular/forms';
import { MutationProgress } from '../../shared/ui/mutation-progress';

const LIST = '/api/admin/transit-routes';
const POST = `${PLAN_URL}/${PLAN_ID}/directions`;
describe('Create plan-local draft direction', () => {
  let fixture: ComponentFixture<DirectionCreatePage>;
  let http: HttpTestingController;
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const page = () => fixture.componentInstance as unknown as {
    save(): void; addWaypoint(point: [number,number]): void; clear(): void; undo(): void; importFile(event: Event): Promise<void>; form: { patchValue(v: object): void; markAsDirty(): void; controls: Record<'originName' | 'destinationName' | 'directionLabel', FormControl<string>> };
    selectedIndex: { set(value: number): void }; updateSelected(lng: string, lat: string): void;
  };
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [DirectionCreatePage], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(), { provide: GEOMETRY_MAP_ENABLED, useValue: false }, { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } }] });
    http = TestBed.inject(HttpTestingController); fixture = TestBed.createComponent(DirectionCreatePage);
    fixture.componentRef.setInput('routeId', transitRoute().id); fixture.componentRef.setInput('planId',PLAN_ID); await fixture.whenStable();
  });
  afterEach(() => { TestBed.inject(MatDialog).closeAll(); http.verify(); });
  async function ready() { http.expectOne(LIST).flush({ routes: [transitRoute()] }); http.expectOne(`${PLAN_URL}/${PLAN_ID}`).flush(planResponse()); await fixture.whenStable(); }
  function values(extra = {}) {
    page().form.patchValue({ directionLabel: ' Southbound ', originName: ' Colon ', destinationName: ' Bulacao ',
      corridorM: 150, ...extra });
    page().form.markAsDirty();
    page().clear();
    for (const point of direction().geometry.coordinates) page().addWaypoint(point);
  }
  const reverse = (lng: string, lat: string) => http.expectOne(req => req.url === '/api/places/reverse' &&
    req.params.get('lng') === lng && req.params.get('lat') === lat);
  const lookupResult = (name: string) => ({place: {name, label: name, id: 'osm:N:1', lat: 10.3, lng: 123.9}});
  const waitForLookup = () => new Promise(resolve => setTimeout(resolve, 950));

  it('populates A, then B and a destination-based name; only changed endpoints are looked up', async () => {
    await ready();
    page().addWaypoint([123.9, 10.3]);
    await waitForLookup();
    reverse('123.900000', '10.300000').flush(lookupResult('Parkmall'));
    expect(page().form.controls.originName.value).toBe('Parkmall');
    expect(page().form.controls.destinationName.value).toBe('');
    page().addWaypoint([123.91,10.31]);
    page().addWaypoint([123.92,10.32]);
    await waitForLookup();
    http.expectNone(req => req.url === '/api/places/reverse' && req.params.get('lng') === '123.910000');
    reverse('123.920000','10.320000').flush(lookupResult('Urgello'));
    expect(page().form.controls.destinationName.value).toBe('Urgello');
    expect(page().form.controls.directionLabel.value).toBe('To Urgello');
    page().selectedIndex.set(1);
    page().updateSelected('123.915','10.315');
    await waitForLookup();
    http.expectNone(req => req.url === '/api/places/reverse');
    expect(page().form.controls.destinationName.value).toBe('Urgello');
    page().selectedIndex.set(2);
    page().updateSelected('123.93','10.33');
    await waitForLookup();
    reverse('123.930000','10.330000').flush(lookupResult('Colon'));
    expect(page().form.controls.directionLabel.value).toBe('To Colon');
    page().undo();
    expect(page().form.controls.destinationName.value).toBe('Urgello');
    expect(page().form.controls.directionLabel.value).toBe('To Urgello');
  }, 10000);

  it('preserves manually entered names, cancels superseded requests and handles missing providers', async () => {
    await ready();
    page().addWaypoint([123.9,10.3]);
    page().addWaypoint([123.91,10.31]);
    await waitForLookup();
    const old = reverse('123.910000', '10.310000');
    page().form.controls.originName.setValue('Custom terminal');
    reverse('123.900000','10.300000').flush(lookupResult('Parkmall'));
    expect(page().form.controls.originName.value).toBe('Custom terminal');
    page().addWaypoint([123.92, 10.32]);
    expect(old.cancelled).toBe(true);
    await waitForLookup();
    reverse('123.920000','10.320000').flush({}, { status:503, statusText:'Unavailable' });
    expect(page().form.controls.destinationName.value).toBe('');
    page().form.controls.destinationName.setValue('My destination');
    expect(page().form.controls.directionLabel.value).toBe('To My destination');
    page().form.controls.directionLabel.setValue('Custom direction');
    page().form.controls.destinationName.setValue('New destination');
    expect(page().form.controls.directionLabel.value).toBe('Custom direction');
    page().addWaypoint([123.93, 10.33]);
    await waitForLookup();
    http.expectNone(req => req.url === '/api/places/reverse');
    expect(page().form.controls.destinationName.value).toBe('New destination');
  }, 10000);

  it('creates from ordered map waypoints with only approved fields and opens the canonical route', async () => {
    await ready(); values(); const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page().save(); page().save();
    const req = http.expectOne(POST); expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({ directionLabel: 'Southbound', originName: 'Colon', destinationName: 'Bulacao', corridorM: 150, geometry: direction().geometry, expectedRevision:1 });
    req.flush(planResponse({revision:2,directions:[planDirection(direction({directionLabel:'Southbound'}))]}), { status: 201, statusText: 'Created' });
    await fixture.whenStable(); expect(navigate).toHaveBeenCalledWith(['/transit/routes', transitRoute().id], {queryParams:{planId:PLAN_ID}});
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it.each(['not JSON', '{"type":"Point","coordinates":[123,10]}', '{"type":"LineString","coordinates":[[999,10],[123,10]]}'])('rejects malformed/non-LineString/out-of-range geometry: %s', async geojson => {
    await ready(); values(); page().clear();
    await page().importFile(({target:{files:[new File([geojson],'invalid.json')],value:''}}) as unknown as Event);
    page().save(); await fixture.whenStable();
    http.expectNone(POST); expect(text()).toContain('Fix the route line'); expect((fixture.nativeElement as HTMLElement).querySelector('.field-error')).not.toBeNull();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
  });
  it('allows manual waypoint undo, clear and recover, and warns before leaving an unsaved draft', async () => {
    await ready(); values();
    page().clear();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    page().save(); http.expectNone(POST);
    page().undo();
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    page().save();
    const request = http.expectOne(POST);
    request.flush(planResponse({revision:2}));
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
  });
  it('rejects duplicate labels and out-of-range corridor without a POST', async () => {
    await ready(); values({ directionLabel: direction().directionLabel }); page().save(); await fixture.whenStable();
    expect(text()).toContain('Another direction'); http.expectNone(POST);
    values({ directionLabel: 'Other', corridorM: 0 }); page().save(); http.expectNone(POST);
  });
  it.each([403, 409])('retains input after rejected write %s and marks D3 conflict', async status => {
    await ready(); values(); page().save();
    http.expectOne(POST).flush(apiError(status === 409 ? 'CONFLICT' : 'FORBIDDEN', 'Rejected', 'req-create'), { status, statusText: 'Failure' });
    await fixture.whenStable(); expect(text()).toContain('req-create');
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    if (status === 409) expect(text()).toContain('Rejected');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="originName"]')!.value).toBe(' Colon ');
  });
  it('shows the save-time duplicate error on the create editor and preserves the unsaved waypoints', async () => {
    await ready(); values();
    const navigate = vi.spyOn(TestBed.inject(Router),'navigate').mockResolvedValue(true);
    page().save();
    http.expectOne(POST).flush(apiError('VALIDATION_ERROR','Cannot save this direction: its path duplicates the existing direction “To Urgello”.','req-overlap'),{status:400,statusText:'Invalid'});
    await fixture.whenStable();
    expect(text()).toContain('Cannot save this direction');
    expect(text()).toContain('To Urgello');
    expect(navigate).not.toHaveBeenCalled();
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(true);
    expect(page().form.controls.originName.value).toBe(' Colon ');
    const modal = document.querySelector('app-save-error-dialog')!;
    expect(modal.closest('[role="alertdialog"]')).not.toBeNull();
    expect(modal.querySelector('svg[data-tone="error"]')).not.toBeNull();
    expect(modal.textContent).toContain('To Urgello');
    expect((fixture.nativeElement as HTMLElement).querySelector('app-feedback-alert.tone-error')).not.toBeNull();
    modal.querySelector<HTMLButtonElement>('button')!.click();
    await vi.waitFor(() => expect(TestBed.inject(MatDialog).openDialogs).toHaveLength(0));
    page().save();
    http.expectOne(POST).flush(planResponse({revision:2}));
    await fixture.whenStable();
    expect(navigate).toHaveBeenCalled();
  });
  it('shows denied parent-route read without offering creation', async () => {
    const plan = http.expectOne(`${PLAN_URL}/${PLAN_ID}`);
    http.expectOne(LIST).flush(apiError('FORBIDDEN', 'Denied'), { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable(); expect(plan.cancelled).toBe(true); expect(text()).toContain('You do not have permission');
    expect((fixture.nativeElement as HTMLElement).querySelector('form')).toBeNull();
  });
  it('clears the old route and draft when the router reuses the create page', async () => {
    await ready(); values();
    const nextRoute = transitRoute({ id: 'route-next', routeCode: 'NEXT' });
    fixture.componentRef.setInput('routeId', nextRoute.id);
    await fixture.whenStable();
    expect(text()).toContain('Loading route');
    page().save();
    http.expectNone(`${LIST}/${nextRoute.id}/plans/${PLAN_ID}/directions`);
    expect(fixture.componentInstance.hasUnsavedChanges()).toBe(false);
    http.expectOne(LIST).flush({ routes: [transitRoute(), nextRoute] });
    http.expectOne(`${LIST}/${nextRoute.id}/plans/${PLAN_ID}`).flush(planResponse({routeId:nextRoute.id,directions:[]}));
    await fixture.whenStable();
    expect(text()).toContain('NEXT');
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="directionLabel"]')!.value).toBe('');
  });
  it('cancels an old parent-route read before applying a new route ID', async () => {
    const old = http.expectOne(LIST);
    const oldPlan = http.expectOne(`${PLAN_URL}/${PLAN_ID}`);
    fixture.componentRef.setInput('routeId', 'route-next');
    await fixture.whenStable();
    expect(old.cancelled).toBe(true); expect(oldPlan.cancelled).toBe(true);
    http.expectOne(LIST).flush({ routes: [transitRoute({ id: 'route-next', routeCode: 'NEXT' })] });
    http.expectOne(`${LIST}/route-next/plans/${PLAN_ID}`).flush(planResponse({routeId:'route-next',directions:[]}));
    await fixture.whenStable();
    expect(text()).toContain('NEXT');
  });
});
