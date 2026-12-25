import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { apiError, direction, transitRoute } from '../../../testing/fixtures';
import { PLAN_ID, PLAN_URL, planDirection, planResponse } from './operating-plan.fixtures';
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
    const north = planDirection();
    const south = planDirection(direction({ id: 'd2', directionLabel: 'Southbound', originName: 'Colon', destinationName: 'Bulacao', status: 'DRAFT' }));
    const url = (id: string) => `${PLAN_URL}/${PLAN_ID}/directions/${id}`;

    async function directionForm(id = north.id, status: 'DRAFT' | 'APPROVED' = 'DRAFT') {
      const f = create(DirectionFormPage);
      f.componentRef.setInput('routeId', transitRoute().id);
      f.componentRef.setInput('planId', PLAN_ID);
      f.componentRef.setInput('directionId', id);
      await f.whenStable();
      http.expectOne(LIST).flush({ routes: [transitRoute()] });
      http.expectOne(`${PLAN_URL}/${PLAN_ID}`).flush(planResponse({ directions: [north, south], status }));
      await f.whenStable();
      return f;
    }

    it('blocks a duplicate label in the selected plan', async () => {
      const f = await directionForm();
      setValue(f, 'directionLabel', 'Southbound');
      await submit(f);
      expect(text(f)).toContain('Another direction');
      http.expectNone(r => r.method === 'PATCH');
    });

    it('patches only changed metadata with revision, never the canonical route', async () => {
      const f = await directionForm();
      setValue(f, 'originName', ' Bulacao Terminal ');
      await submit(f);
      const req = http.expectOne(url(north.id));
      expect(req.request.method).toBe('PATCH');
      expect(req.request.body).toEqual({ expectedRevision: 1, originName: 'Bulacao Terminal' });
      req.flush(planResponse({ revision: 2, directions: [{ ...north, originName: 'Bulacao Terminal' }, south] }));
      await f.whenStable();
      expect(navigate).toHaveBeenCalledWith(['/transit/routes', transitRoute().id], { queryParams: { planId: PLAN_ID } });
      http.expectNone(r => r.url.includes('/route-directions/'));
    });

    it('does not allow editing an approved plan', async () => {
      const f = await directionForm(north.id, 'APPROVED');
      expect((f.nativeElement as HTMLElement).querySelector('form')).toBeNull();
      http.expectNone(r => r.method === 'PATCH');
    });

    it('shows not-found for an unknown direction', async () => {
      const f = await directionForm('missing');
      expect(text(f)).toContain('Record not found');
    });

    it.each(['', '0', '5001', '12.5'])('rejects invalid corridor %s before saving', async value => {
      const f = await directionForm();
      setValue(f, 'corridorM', value);
      await submit(f);
      expect(text(f)).toContain('Enter a whole number');
      http.expectNone(r => r.method === 'PATCH');
    });

    it('keeps draft corridor on stale revision without canonical impact or writes', async () => {
      const f = await directionForm();
      setValue(f, 'corridorM', '150');
      await submit(f);
      await submit(f);
      const req = http.expectOne(url(north.id));
      expect(req.request.body).toEqual({ expectedRevision: 1, corridorM: 150 });
      req.flush(apiError('CONFLICT', 'Plan changed; reload', 'req-plan'), { status: 409, statusText: 'Conflict' });
      await f.whenStable();
      expect(text(f)).toContain('req-plan');
      expect(f.componentInstance.hasUnsavedChanges()).toBe(true);
      http.expectNone(r => r.url.includes('/assignment-impact') || r.url.includes('/route-directions/'));
    });
  });
});
