import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { PLAN_ID, PLAN_ROUTE_ID, PLAN_URL, operatingPlan, planCatalogue, planResponse, planDirection } from './operating-plan.fixtures';
import { OperatingPlanWorkspace } from './operating-plan.workspace';
import { fromPhilippineDateTimeInput, toPhilippineDateTimeInput } from './operating-plan.models';

describe('Operating plan workspace', () => {
  let workspace: OperatingPlanWorkspace;
  let http: HttpTestingController;
  const live = operatingPlan({ id: 'live-normal', name: 'Normal', status: 'APPROVED', kind: 'NORMAL' });
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      OperatingPlanWorkspace, provideHttpClient(), provideHttpClientTesting(),
      { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } },
    ] });
    workspace = TestBed.inject(OperatingPlanWorkspace);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  function loadDraft() {
    workspace.load(PLAN_ROUTE_ID, PLAN_ID);
    http.expectOne(PLAN_URL).flush({ ...planCatalogue(), plans: [live, operatingPlan()], livePlanId: live.id, defaultPlanId: live.id });
    http.expectOne(PLAN_URL + '/' + PLAN_ID).flush({ ...planResponse(), livePlanId: live.id, defaultPlanId: live.id });
  }

  it('selects a draft independently of the current live pointer; selection never mutates', () => {
    loadDraft();
    expect(workspace.editable()).toBe(true);
    expect(workspace.live()?.name).toBe('Normal');
    expect(workspace.isLive()).toBe(false);
    workspace.select(live.id);
    http.expectOne({ method: 'GET', url: PLAN_URL + '/' + live.id }).flush({ plan: live, livePlanId: live.id, defaultPlanId: live.id });
    expect(workspace.editable()).toBe(false);
    expect(workspace.isLive()).toBe(true);
    http.expectNone(r => r.method !== 'GET');
  });

  it('submits, approves and activates with separate revisions and server-owned live pointers', () => {
    loadDraft();
    workspace.transition('submit');
    const submit = http.expectOne(PLAN_URL + '/' + PLAN_ID + '/submit');
    expect(submit.request.body).toEqual({ expectedRevision: 1 });
    submit.flush({ ...planResponse({ revision: 2, status: 'IN_REVIEW' }), livePlanId: live.id, defaultPlanId: live.id });
    expect(workspace.isLive()).toBe(false);
    workspace.transition('approve');
    const approve = http.expectOne(PLAN_URL + '/' + PLAN_ID + '/approve');
    expect(approve.request.body).toEqual({ expectedRevision: 2 });
    approve.flush({ ...planResponse({ revision: 3, status: 'APPROVED' }), livePlanId: live.id, defaultPlanId: live.id });
    expect(workspace.isLive()).toBe(false);
    workspace.transition('activate');
    const activate = http.expectOne(PLAN_URL + '/' + PLAN_ID + '/activate');
    expect(activate.request.body).toEqual({ expectedRevision: 3 });
    activate.flush({ ...planResponse({ revision: 4, status: 'APPROVED' }), livePlanId: PLAN_ID, defaultPlanId: live.id });
    expect(workspace.isLive()).toBe(true);
  });

  it('fails closed on stale revision and never retries automatically', () => {
    loadDraft();
    workspace.removeDirection(planDirection());
    const req = http.expectOne(r => r.method === 'DELETE');
    expect(req.request.params.get('expectedRevision')).toBe('1');
    req.flush({ error: { code: 'CONFLICT', message: 'Revision changed' } }, { status: 409, statusText: 'Conflict' });
    expect(workspace.state()).toBe('error');
    expect(workspace.editable()).toBe(false);
    http.expectNone(r => r.method !== 'GET');
  });

  it('cancels replaced plan requests and installs only the latest selection', () => {
    loadDraft();
    workspace.select(live.id);
    const pending = http.expectOne(PLAN_URL + '/' + live.id);
    workspace.select(PLAN_ID);
    expect(pending.cancelled).toBe(true);
    http.expectOne(PLAN_URL + '/' + PLAN_ID).flush(planResponse());
    expect(workspace.selected()?.id).toBe(PLAN_ID);
  });

  it('uses Philippine time independently of the host browser timezone', () => {
    expect(fromPhilippineDateTimeInput('2026-12-25T10:00')).toBe('2026-12-25T02:00:00.000Z');
    expect(toPhilippineDateTimeInput('2026-12-25T02:00:00.000Z')).toBe('2026-12-25T10:00');
    expect(fromPhilippineDateTimeInput('2026-02-31T10:00')).toBeNull();
  });
});
