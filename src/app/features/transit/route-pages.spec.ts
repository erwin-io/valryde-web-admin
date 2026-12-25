import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';

import { apiError, direction, transitRoute } from '../../../testing/fixtures';
import { PLAN_ID, planDirection, planResponse, planCatalogue } from './operating-plan.fixtures';
import { RouteDetailPage } from './route-detail.page';
import { RouteListPage } from './route-list.page';

const LIST = '/api/admin/transit-routes';
const r10 = transitRoute();
const r11 = transitRoute({ id: 'r11', routeCode: '11A', publicName: 'Talamban - Carbon', status: 'DRAFT', directions: [] });
const r12 = transitRoute({ id: 'r12', routeCode: '12B', publicName: 'Mandaue Loop', status: 'ARCHIVED', description: null });

describe('transit route pages', () => {
  let http: HttpTestingController;

  function create<T>(component: Type<T>): ComponentFixture<T> {
    TestBed.configureTestingModule({
      imports: [component],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    return TestBed.createComponent(component);
  }

  async function flush<T>(f: ComponentFixture<T>, body: object, init?: { status: number; statusText: string }) {
    await f.whenStable();
    http.expectOne(LIST).flush(body, init);
    await f.whenStable();
  }

  const text = <T>(f: ComponentFixture<T>) => (f.nativeElement as HTMLElement).textContent ?? '';
  const rows = <T>(f: ComponentFixture<T>) =>
    Array.from((f.nativeElement as HTMLElement).querySelectorAll('tr.mat-mdc-row')).filter(r => !r.querySelector('app-table-empty')).map((r) => r.textContent ?? '');

  afterEach(() => {
    // Always dispose overlay/dialog subscriptions and fixtures, even if an assertion or timeout fails.
    try {
      TestBed.inject(MatDialog).closeAll();
      http.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  describe('RouteListPage', () => {
    it('opens the create modal without leaving the grid, confirms dirty cancel, and refreshes only after success', async () => {
      const f = create(RouteListPage);
      await flush(f, { routes: [r10] });
      const page = f.nativeElement as HTMLElement;
      page.querySelector<HTMLAnchorElement>('a[href="/transit/routes/new"]')!.click();
      await f.whenStable();
      const modal = () => document.querySelector<HTMLElement>('app-route-form-page')!;
      expect(modal().querySelector('app-modal-form')).not.toBeNull();
      const submit = modal().querySelector<HTMLButtonElement>('button[type="submit"]')!;
      submit.click(); await f.whenStable();
      expect(modal().querySelector('[formcontrolname="routeCode"]')?.closest('mat-form-field')?.querySelector('mat-error')?.textContent).toContain('Enter a route code');
      http.expectNone({ method: 'POST', url: LIST });
      const input = modal().querySelector<HTMLInputElement>('[formcontrolname="routeCode"]')!;
      input.value = 'NEW'; input.dispatchEvent(new Event('input'));
      const button = (root: ParentNode, text: string) => Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.trim() === text)!;
      button(modal(), 'Cancel').click();
      await f.whenStable();
      button(document.querySelector('app-confirm-dialog')!, 'Cancel').click();
      await f.whenStable();
      expect(input.value).toBe('NEW');
      http.expectNone(LIST);
      const name = modal().querySelector<HTMLInputElement>('[formcontrolname="publicName"]')!;
      name.value = 'New route'; name.dispatchEvent(new Event('input'));
      button(modal(), 'Create route').click();
      await f.whenStable();
      expect(document.querySelector('app-mutation-progress-dialog mat-progress-spinner')).not.toBeNull();
      const req = http.expectOne({ method: 'POST', url: LIST });
      req.flush({ route: transitRoute({ id: 'new-id', routeCode: 'NEW', publicName: 'New route' }) });
      await f.whenStable();
      await vi.waitFor(() => expect(document.querySelector('app-route-form-page')).toBeNull(), { timeout: 5000 });
      http.expectOne({ method: 'GET', url: LIST }).flush({ routes: [r10, transitRoute({ id: 'new-id', routeCode: 'NEW' })] });
      await f.whenStable();
      expect(rows(f)).toHaveLength(2);
    }, 15_000);

    it('lists every status with direction counts, detail links, and a create action', async () => {
      const f = create(RouteListPage);
      await flush(f, { routes: [r10, r11, r12] });
      expect(rows(f)).toHaveLength(3);
      expect(rows(f)[0]).toContain('10F');
      expect(rows(f)[2]).toContain('Archived');
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector('tr.mat-mdc-row a')?.getAttribute('href')).toBe(`/transit/routes/${r10.id}`);
      expect(el.querySelector('a[href="/transit/routes/new"]')).not.toBeNull();
    });

    it('filters by code/name and status', async () => {
      const f = create(RouteListPage);
      await flush(f, { routes: [r10, r11, r12] });
      const filterPanel = (f.nativeElement as HTMLElement).querySelector('app-filter-panel')!;
      expect(filterPanel.querySelector('button[aria-expanded="false"]')).not.toBeNull();
      const page = f.componentInstance as unknown as { search: { set(v: string): void }; status: { set(v: string): void } };
      page.search.set('carbon');
      await f.whenStable();
      expect(rows(f)).toEqual([expect.stringContaining('11A')]);
      page.search.set('');
      page.status.set('ARCHIVED');
      await f.whenStable();
      expect(rows(f)).toEqual([expect.stringContaining('12B')]);
      expect(filterPanel.querySelector('mat-chip')?.textContent).toContain('Archived');
      Array.from(filterPanel.querySelectorAll<HTMLButtonElement>('button')).find(b => b.textContent?.includes('Clear all'))!.click();
      await f.whenStable();
      expect(rows(f)).toHaveLength(3);
    });

    it('shows empty, denied, and retryable error states', async () => {
      const f = create(RouteListPage);
      await flush(f, apiError('INTERNAL_ERROR', 'Boom', 'req-t'), { status: 500, statusText: 'Error' });
      expect(text(f)).toContain('Routes could not be loaded');
      (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('app-page-state button')!.click();
      await flush(f, { routes: [] });
      expect(text(f)).toContain('No routes yet');
      (f.componentInstance as unknown as { load(): void }).load();
      await flush(f, apiError('FORBIDDEN', 'No'), { status: 403, statusText: 'Forbidden' });
      expect(text(f)).toContain('You do not have permission to view this');
    });
  });

  describe('RouteDetailPage', () => {
    function detail(id: string) {
      const f = create(RouteDetailPage);
      f.componentRef.setInput('routeId', id);
      return f;
    }

    async function flushDetail(f: ComponentFixture<RouteDetailPage>, body: { routes: ReturnType<typeof transitRoute>[] }) {
      await flush(f, body);
      const route = body.routes.find(r => r.id === f.componentInstance.routeId());
      if (!route) return;
      const overrides = { routeId: route.id, directions: route.directions.map(d => planDirection(d)) };
      const url = `${LIST}/${route.id}/plans`;
      http.expectOne(url).flush(planCatalogue(overrides));
      await f.whenStable();
      http.expectOne(`${url}/${PLAN_ID}`).flush(planResponse(overrides));
      await f.whenStable();
    }

    it('shows route fields, directions with line size, edit links, and the geometry gate', async () => {
      const f = detail(r10.id);
      await flushDetail(f, { routes: [transitRoute({ directions: [direction(), direction({ id: 'd2', directionLabel: 'Southbound', status: 'DRAFT' })] })] });
      expect(text(f)).toContain('10F · Bulacao - Colon');
      expect(rows(f)).toHaveLength(2);
      expect(rows(f)[0]).toContain('Bulacao → Colon');
      expect(rows(f)[0]).toContain('3 points · 100 m corridor');
      const el = f.nativeElement as HTMLElement;
      expect(el.querySelector(`a[href="/transit/routes/${r10.id}/edit"]`)).not.toBeNull();
      expect(el.querySelector(`a[href="/transit/routes/${r10.id}/plans/${PLAN_ID}/directions/${planDirection().id}/edit"]`)).not.toBeNull();
      expect(el.querySelector(`a[href="/transit/routes/${r10.id}/plans/${PLAN_ID}/directions/${planDirection().id}/geometry"]`)).not.toBeNull();
      expect(el.querySelector('.contract-gate')?.textContent).toContain('Geometry scope is intentionally bounded');
      expect(el.querySelector(`a[href="/transit/routes/${transitRoute().id}/plans/${PLAN_ID}/directions/new"]`)).not.toBeNull();
    });

    it('marks conflicting draft rows invalid and disables submission while keeping map editing available', async () => {
      const f = detail(r10.id);
      await flush(f, { routes: [r10] });
      const directions = [
        planDirection(direction(), {status:'DRAFT',directionLabel:'Full'}),
        planDirection(direction({id:'short'}), {status:'DRAFT',directionLabel:'Short'}),
        planDirection(direction({id:'reverse'}), {status:'ACTIVE',directionLabel:'Reverse'}),
      ];
      const overrides = { routeId:r10.id, directions, validation: {
        canSubmit:false, requiredDirectionCount:2, errors:['Short duplicates the start of the same directed path with Full.'],
        matches:[{disposition:'error' as const,samePlan:true,candidateDirectionId:directions[0].id,matchedDirectionId:directions[1].id}],
      }};
      const url = `${LIST}/${r10.id}/plans`;
      http.expectOne(url).flush(planCatalogue(overrides)); await f.whenStable();
      http.expectOne(`${url}/${PLAN_ID}`).flush(planResponse(overrides)); await f.whenStable();
      expect(rows(f).filter(row=>row.includes('Invalid overlap'))).toHaveLength(2);
      expect(rows(f).find(row=>row.includes('Reverse'))).not.toContain('Invalid overlap');
      expect(text(f)).toContain('Short duplicates the start');
      const el=f.nativeElement as HTMLElement;
      expect(Array.from(el.querySelectorAll('button')).find(b=>b.textContent?.includes('Submit for review'))?.disabled).toBe(true);
      expect(el.querySelector(`a[href="/transit/routes/${r10.id}/plans/${PLAN_ID}/directions/${directions[1].id}/geometry"]`)).not.toBeNull();
    });

    it('explains a route without directions or description', async () => {
      const f = detail('r11');
      await flushDetail(f, { routes: [r11, transitRoute({ id: 'r11x', description: null })] });
      expect(text(f)).toContain('No directions yet');
      expect((f.nativeElement as HTMLElement).querySelector('tr.mat-mdc-header-row')).not.toBeNull();
    });

    it('filters direction names and endpoints without losing the grid header', async () => {
      const f = detail(r10.id);
      await flushDetail(f, { routes: [transitRoute({ directions: [direction(), direction({ id: 'd2', directionLabel: 'Southbound' })] })] });
      const page = f.componentInstance as unknown as { search: { set(value: string): void }; status: { set(value: string): void } };
      page.search.set('southbound'); await f.whenStable();
      expect(rows(f)).toEqual([expect.stringContaining('Southbound')]);
      page.search.set('not-found'); await f.whenStable();
      expect(rows(f)).toHaveLength(0);
      expect((f.nativeElement as HTMLElement).querySelector('tr.mat-mdc-header-row')).not.toBeNull();
      expect(text(f)).toContain('No directions match these filters');
      page.search.set(''); page.status.set('ACTIVE'); await f.whenStable();
      expect(rows(f)).toHaveLength(2);
      expect((f.nativeElement as HTMLElement).querySelector('app-filter-panel mat-chip')?.textContent).toContain('Active');
    });

    it('opens metadata edit dialogs and links New direction to a dedicated route workspace', async () => {
      const f = detail(r10.id);
      await flushDetail(f, { routes: [r10] });
      const page = f.nativeElement as HTMLElement;
      expect(page.querySelector(`a[href="/transit/routes/${r10.id}/plans/${PLAN_ID}/directions/new"]`)?.textContent).toContain('Add direction');
      for (const [href, selector, inputName, expected] of [
        [`/transit/routes/${r10.id}/edit`, 'app-route-form-page', 'routeCode', r10.routeCode],
        [`/transit/routes/${r10.id}/plans/${PLAN_ID}/directions/${planDirection().id}/edit`, 'app-direction-form-page', 'directionLabel', direction().directionLabel],
      ]) {
        page.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)!.click();
        await f.whenStable();
        http.expectOne(LIST).flush({ routes: [r10] });
        if (selector === 'app-direction-form-page') http.expectOne(`${LIST}/${r10.id}/plans/${PLAN_ID}`).flush(planResponse());
        await f.whenStable();
        const modal = document.querySelector<HTMLElement>(selector)!;
        expect(modal.querySelector('app-modal-form')).not.toBeNull();
        expect(modal.querySelector<HTMLInputElement>(`[formcontrolname="${inputName}"]`)!.value).toBe(expected);
        Array.from(modal.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === 'Cancel')!.click();
        await vi.waitFor(() => expect(document.querySelector(selector)).toBeNull());
        http.expectNone(LIST);
      }
    });

    it('cancels stale route reads when navigation reuses the detail page', async () => {
      const f = detail(r10.id);
      await f.whenStable();
      const previous = http.expectOne(LIST);
      f.componentRef.setInput('routeId', r11.id);
      await f.whenStable();
      expect(previous.cancelled).toBe(true);
      http.expectOne(LIST).flush({ routes: [r10, r11] });
      await f.whenStable();
      http.expectOne(`${LIST}/${r11.id}/plans`).flush(planCatalogue({ routeId: r11.id, directions: [] }));
      await f.whenStable();
      http.expectOne(`${LIST}/${r11.id}/plans/${PLAN_ID}`).flush(planResponse({ routeId: r11.id, directions: [] }));
      await f.whenStable();
      expect(text(f)).toContain('11A · Talamban - Carbon');
      expect(text(f)).not.toContain('10F · Bulacao - Colon');
    });

    it('shows not-found', async () => {
      const f = detail('missing');
      await flushDetail(f, { routes: [r10] });
      expect(text(f)).toContain('Record not found');
    });
  });
});
