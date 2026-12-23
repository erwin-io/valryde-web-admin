import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { apiError, direction, transitRoute } from '../../../testing/fixtures';
import { DirectionFormPage } from './direction-form.page';
import { RouteFormPage } from './route-form.page';

const LIST = '/api/admin/transit-routes';

describe('transit forms', () => {
  let http: HttpTestingController;
  let confirm: boolean;
  let dialogOpen: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.fn>;

  function create<T>(component: Type<T>): ComponentFixture<T> {
    confirm = true;
    dialogOpen = vi.fn(() => ({ afterClosed: () => of(confirm) }));
    TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MatDialog, useValue: { open: dialogOpen } },
        { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } },
      ],
    });
    TestBed.overrideProvider(MatDialog, { useValue: { open: dialogOpen } });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true) as unknown as ReturnType<typeof vi.fn>;
    return TestBed.createComponent(component);
  }

  function setValue(f: ComponentFixture<unknown>, name: string, value: string) {
    const input = (f.nativeElement as HTMLElement).querySelector<HTMLInputElement | HTMLTextAreaElement>(
      `[formcontrolname="${name}"]`,
    )!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  const submit = async (f: ComponentFixture<unknown>) => {
    (f.nativeElement as HTMLElement).querySelector('form')!.dispatchEvent(new Event('submit'));
    await f.whenStable();
  };
  const text = (f: ComponentFixture<unknown>) => (f.nativeElement as HTMLElement).textContent ?? '';

  afterEach(() => http.verify());

  describe('RouteFormPage (create)', () => {
    async function newForm() {
      const f = create(RouteFormPage);
      await f.whenStable();
      return f;
    }

    it('suggests an unused color without silently changing the Admin choice', async () => {
      const f = await newForm();
      const page = f.componentInstance as unknown as { suggestColor(): void; setColor(color: string): void };
      setValue(f, 'routeColorHex', '#123456'); page.suggestColor();
      http.expectOne(LIST).flush({ routes: [transitRoute({ routeColorHex: '#006b67' })] });
      await f.whenStable(); expect(text(f)).toContain('#1E88E5');
      const input = (f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="routeColorHex"]')!;
      expect(input.value).toBe('#123456'); page.setColor('#1E88E5'); await f.whenStable(); expect(input.value).toBe('#1E88E5');
    });

    it('guards duplicate route creation and preserves entered values after failure', async () => {
      const f = await newForm(); setValue(f, 'routeCode', 'NEW'); setValue(f, 'publicName', 'New route');
      await submit(f); await submit(f);
      http.expectOne(LIST).flush(apiError('FORBIDDEN', 'Denied', 'req-route'), { status: 403, statusText: 'Forbidden' });
      await f.whenStable(); expect(text(f)).toContain('req-route');
      expect((f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="publicName"]')!.value).toBe('New route');
    });

    it('blocks invalid input without calling the API', async () => {
      const f = await newForm();
      setValue(f, 'routeColorHex', 'green');
      await submit(f);
      http.expectNone(LIST);
      expect(text(f)).toContain('Enter a route code');
      expect(text(f)).toContain('Use a six-digit hex color');
    });

    it('posts trimmed values, uppercases the color, omits a blank description, and opens the saved route', async () => {
      const f = await newForm();
      setValue(f, 'routeCode', ' 10F ');
      setValue(f, 'publicName', ' Bulacao - Colon ');
      setValue(f, 'routeColorHex', '#43a047');
      await submit(f);
      const req = http.expectOne(LIST);
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ routeCode: '10F', publicName: 'Bulacao - Colon', routeColorHex: '#43A047' });
      req.flush({ route: transitRoute({ id: 'new-id', directions: undefined }) }, { status: 201, statusText: 'Created' });
      await f.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/transit/routes', 'new-id']);
      expect((f.componentInstance as RouteFormPage).hasUnsavedChanges()).toBe(false);
    });

    it('maps a duplicate route code (409) to the field and keeps the entered values', async () => {
      const f = await newForm();
      setValue(f, 'routeCode', '10F');
      setValue(f, 'publicName', 'Duplicate');
      await submit(f);
      http.expectOne(LIST).flush(apiError('CONFLICT', 'Route code already exists', 'req-dup'), { status: 409, statusText: 'Conflict' });
      await f.whenStable();
      expect(text(f)).toContain('This route code is already in use.');
      expect(text(f)).toContain('req-dup');
      expect((f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="publicName"]')!.value).toBe('Duplicate');
      expect(navigate).not.toHaveBeenCalled();
      expect((f.componentInstance as RouteFormPage).hasUnsavedChanges()).toBe(true);
    });

    it('shows a server RBAC rejection without leaving the page', async () => {
      const f = await newForm();
      setValue(f, 'routeCode', '10F');
      setValue(f, 'publicName', 'Name');
      await submit(f);
      http.expectOne(LIST).flush(apiError('FORBIDDEN', 'This role is not permitted to perform the operation'), { status: 403, statusText: 'Forbidden' });
      await f.whenStable();
      expect(text(f)).toContain('The route was not saved. This role is not permitted');
      expect(navigate).not.toHaveBeenCalled();
    });
  });

  describe('RouteFormPage (edit)', () => {
    async function editForm(route = transitRoute()) {
      const f = create(RouteFormPage);
      f.componentRef.setInput('routeId', route.id);
      await f.whenStable();
      http.expectOne(LIST).flush({ routes: [route] });
      await f.whenStable();
      return f;
    }

    it('loads values and keeps the route code read-only', async () => {
      const f = await editForm();
      const code = (f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="routeCode"]')!;
      expect(code.value).toBe('10F');
      expect(code.disabled).toBe(true);
    });

    it('sends only changed fields and clears a removed description to null', async () => {
      const f = await editForm();
      setValue(f, 'publicName', 'Bulacao - Colon Express');
      setValue(f, 'description', '   ');
      await submit(f);
      const req = http.expectOne(`${LIST}/${transitRoute().id}`);
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({ publicName: 'Bulacao - Colon Express', description: null });
      expect(dialogOpen).not.toHaveBeenCalled();
      req.flush({ route: transitRoute({ publicName: 'Bulacao - Colon Express' }) });
      await f.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/transit/routes', transitRoute().id]);
    });

    it('confirms a status change and sends nothing when cancelled', async () => {
      const f = await editForm();
      const form = (f.componentInstance as unknown as { form: { controls: { status: { setValue(v: string): void; markAsDirty(): void } } } }).form;
      form.controls.status.setValue('ARCHIVED');
      form.controls.status.markAsDirty();
      confirm = false;
      await submit(f);
      expect(dialogOpen).toHaveBeenCalledTimes(1);
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('no longer appear in commuter route lists');
      http.expectNone(`${LIST}/${transitRoute().id}`);

      confirm = true;
      await submit(f);
      const req = http.expectOne(`${LIST}/${transitRoute().id}`);
      expect(req.request.body).toEqual({ status: 'ARCHIVED' });
      req.flush({ route: transitRoute({ status: 'ARCHIVED' }) });
    });

    it('reports a route that no longer exists', async () => {
      const f = await editForm();
      setValue(f, 'publicName', 'Renamed');
      await submit(f);
      http.expectOne(`${LIST}/${transitRoute().id}`).flush(apiError('NOT_FOUND', 'Transit route not found'), { status: 404, statusText: 'Not Found' });
      await f.whenStable();
      expect(text(f)).toContain('Transit route not found');
    });

    it('shows not-found when the route is missing from the list', async () => {
      const f = create(RouteFormPage);
      f.componentRef.setInput('routeId', 'missing');
      await f.whenStable();
      http.expectOne(LIST).flush({ routes: [] });
      await f.whenStable();
      expect(text(f)).toContain('Record not found');
    });
  });

  describe('DirectionFormPage', () => {
    const north = direction();
    const south = direction({ id: 'd2', directionLabel: 'Southbound', originName: 'Colon', destinationName: 'Bulacao', status: 'DRAFT' });

    async function directionForm(id = north.id) {
      const f = create(DirectionFormPage);
      f.componentRef.setInput('directionId', id);
      await f.whenStable();
      http.expectOne(LIST).flush({ routes: [transitRoute({ directions: [north, south] })] });
      await f.whenStable();
      return f;
    }

    it('blocks a duplicate label on the same route before calling the API', async () => {
      const f = await directionForm();
      setValue(f, 'directionLabel', 'Southbound');
      await submit(f);
      expect(text(f)).toContain('Another direction on this route already uses this name.');
      http.expectNone(`/api/admin/route-directions/${north.id}`);
    });

    it('patches only changed metadata and omits unchanged geometry and corridor', async () => {
      const f = await directionForm();
      setValue(f, 'originName', ' Bulacao Terminal ');
      await submit(f);
      const req = http.expectOne(`/api/admin/route-directions/${north.id}`);
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({ originName: 'Bulacao Terminal' });
      req.flush({ direction: direction({ originName: 'Bulacao Terminal' }) });
      await f.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/transit/routes', transitRoute().id]);
    });

    it('confirms activation and keeps the form after a server failure', async () => {
      const f = await directionForm(south.id);
      const form = (f.componentInstance as unknown as { form: { controls: { status: { setValue(v: string): void; markAsDirty(): void } } } }).form;
      form.controls.status.setValue('ACTIVE');
      form.controls.status.markAsDirty();
      await submit(f);
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('visible to commuters if its route is also Active');
      http.expectOne(`/api/admin/route-directions/${south.id}`).flush(apiError('INTERNAL_ERROR', 'An unexpected error occurred', 'req-d'), { status: 500, statusText: 'Error' });
      await f.whenStable();
      expect(text(f)).toContain('The direction was not saved.');
      expect(text(f)).toContain('req-d');
      expect((f.componentInstance as DirectionFormPage).hasUnsavedChanges()).toBe(true);
    });

    it('shows not-found for an unknown direction', async () => {
      const f = await directionForm('missing');
      expect(text(f)).toContain('Record not found');
    });

    it.each(['', '0', '5001', '12.5'])('rejects invalid corridor %s before requesting impact or saving', async value => {
      const f = await directionForm();
      setValue(f, 'corridorM', value);
      await submit(f);
      expect(text(f)).toContain('Enter a whole number');
      http.expectNone(r => r.url.includes('assignment-impact') || r.method === 'PATCH');
    });

    function preview() {
      const req = http.expectOne(r => r.url.endsWith('/assignment-impact'));
      expect(req.request.params.get('page')).toBe('1');
      req.flush({ impact: { routeDirectionId: north.id, activeDirectAssignmentCount: 2,
        activeGroupAssignmentCount: 3, affectedJeepneyCount: 42, affectedJeepneys: [] },
        pagination: { page: 1, pageSize: 20, total: 42, totalPages: 3 } });
    }

    it('shows assignment impact before disabling an active direction and only writes after confirmation', async () => {
      const f = await directionForm();
      const form = (f.componentInstance as unknown as { form: { controls: { status: { setValue(v: string): void; markAsDirty(): void } } } }).form;
      form.controls.status.setValue('ARCHIVED');
      form.controls.status.markAsDirty();
      confirm = false;
      await submit(f);
      http.expectNone({ method: 'PATCH', url: `/api/admin/route-directions/${north.id}` });
      preview();
      expect(dialogOpen.mock.calls[0][1].data).toMatchObject({ destructive: true, confirmLabel: 'Mark Archived' });
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('42 affected jeepneys');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('no longer appear in commuter route lists');
      await f.whenStable();
      http.expectNone({ method: 'PATCH', url: `/api/admin/route-directions/${north.id}` });
      confirm = true;
      await submit(f);
      preview();
      const patch = http.expectOne({ method: 'PATCH', url: `/api/admin/route-directions/${north.id}` });
      expect(patch.request.body).toEqual({ status: 'ARCHIVED' });
      patch.flush({ direction: direction({ status: 'ARCHIVED' }) });
      await f.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/transit/routes', transitRoute().id]);
    });


    it('confirms server totals before persisting a corridor-only patch', async () => {
      const f = await directionForm();
      setValue(f, 'corridorM', '150');
      await submit(f);
      http.expectNone(`/api/admin/route-directions/${north.id}`);
      preview();
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('42 affected jeepneys');
      expect(dialogOpen.mock.calls[0][1].data.message).toContain('100 m to 150 m');
      const req = http.expectOne(`/api/admin/route-directions/${north.id}`);
      expect(req.request.body).toEqual({ corridorM: 150 });
      req.flush({ direction: direction({ corridorM: 150 }) });
      await f.whenStable();
      expect(navigate).toHaveBeenCalled();
    });

    it('keeps the corridor draft after cancelled confirmation and blocks duplicate submissions', async () => {
      const f = await directionForm();
      setValue(f, 'corridorM', '5000');
      confirm = false;
      await submit(f);
      await submit(f);
      preview();
      await f.whenStable();
      http.expectNone(`/api/admin/route-directions/${north.id}`);
      expect((f.componentInstance as DirectionFormPage).hasUnsavedChanges()).toBe(true);
      expect((f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('[formcontrolname="corridorM"]')!.disabled).toBe(false);
    });

    it.each([403, 409, 500])('keeps corridor unsaved when impact returns %s', async status => {
      const f = await directionForm();
      setValue(f, 'corridorM', '150');
      await submit(f);
      http.expectOne(r => r.url.endsWith('/assignment-impact')).flush(apiError(
        status === 409 ? 'ROUTE_ASSIGNMENT_CONFLICT' : 'FORBIDDEN', 'Preview unavailable', 'req-preview'),
        { status, statusText: 'Failure' });
      await f.whenStable();
      http.expectNone(`/api/admin/route-directions/${north.id}`);
      expect(text(f)).toContain('req-preview');
      expect((f.componentInstance as DirectionFormPage).hasUnsavedChanges()).toBe(true);
    });

    it('maps a concurrent D3 server duplicate-label 409 to the name field and retains the draft', async () => {
      const f = await directionForm();
      setValue(f, 'directionLabel', 'New name');
      await submit(f);
      http.expectOne(`/api/admin/route-directions/${north.id}`).flush(
        apiError('CONFLICT', 'Direction label already exists for this route', 'req-d3'),
        { status: 409, statusText: 'Conflict' });
      await f.whenStable();
      expect(text(f)).toContain('Another direction on this route already uses this name');
      expect(text(f)).toContain('req-d3');
      expect((f.componentInstance as DirectionFormPage).hasUnsavedChanges()).toBe(true);
    });
  });
});
