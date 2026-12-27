import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { apiError } from '../../../testing/fixtures';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { RouteChangeListPage } from './route-change-list.page';
import { RouteChangeRequest } from './route-change.models';
import { RouteChangeReviewPage } from './route-change-review.page';

const ID = '10000000-0000-4000-8000-000000000001';
const JEEP = '20000000-0000-4000-8000-000000000001';
const REQUESTS = '/api/route-change-requests';
const REVIEW = '/api/admin/route-change-requests/' + ID + '/review';
const now = '2026-12-26T00:00:00.000Z';
const pending: RouteChangeRequest = {
  id: ID, operatorId: 'op-1', submittedByUserId: 'user-1', submittedByName: 'Sam Submitter',
  jeepneyId: JEEP, groupId: null, currentAssignmentId: 'old', currentRouteId: 'route-1', routeId: 'route-2',
  reason: 'New service area', status: 'PENDING', reviewNotes: null, reviewedByUserId: null,
  reviewedAt: null, approvedAssignmentId: null, createdAt: now, updatedAt: now,
  currentRouteCode: '01K', routeCode: '04L', jeepneyPlateNo: 'QA-0001', groupName: null, operatorName: 'Omar Operator',
};

describe('route change requests', () => {
  let http: HttpTestingController;
  let confirmation: boolean;
  let dialogOpen: ReturnType<typeof vi.fn>;
  function create<T>(component: Type<T>): ComponentFixture<T> {
    confirmation = true;
    dialogOpen = vi.fn(() => ({ afterClosed: () => of(confirmation) }));
    TestBed.configureTestingModule({
      imports: [component],
      providers: [
        provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        { provide: MatDialog, useValue: { open: dialogOpen } },
        { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } },
      ],
    }).overrideComponent(component, { add: { providers: [{ provide: MatDialog, useValue: { open: dialogOpen } }] } });
    http = TestBed.inject(HttpTestingController);
    return TestBed.createComponent(component);
  }
  afterEach(() => http.verify());
  const root = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
  const text = (f: ComponentFixture<unknown>) => root(f).textContent ?? '';
  const expectList = () => http.expectOne(r => r.url === REQUESTS);
  const listResponse = (requests: RouteChangeRequest[], page = 1, total = requests.length) => ({
    requests, pagination: { page, pageSize: 20, total, totalPages: Math.ceil(total / 20) },
  });
  async function reviewPage(request: RouteChangeRequest = pending) {
    const f = create(RouteChangeReviewPage);
    f.componentRef.setInput('requestId', ID);
    await f.whenStable();
    http.expectOne(REQUESTS + '/' + ID).flush({ request });
    await f.whenStable();
    return f;
  }
  const button = (f: ComponentFixture<unknown>, name: string) =>
    [...root(f).querySelectorAll('button')].find(b => b.textContent?.trim() === name)!;
  const fillNotes = (f: ComponentFixture<unknown>, value: string) => {
    const notes = root(f).querySelector('textarea')!;
    notes.value = value; notes.dispatchEvent(new Event('input', { bubbles: true }));
    f.detectChanges();
  };

  it('loads only a bounded pending page, names requester and route, supports target scope and server pagination', async () => {
    const f = create(RouteChangeListPage);
    f.componentRef.setInput('jeepneyId', JEEP);
    await f.whenStable();
    const first = expectList();
    expect(first.request.params.get('status')).toBe('PENDING');
    expect(first.request.params.get('page')).toBe('1');
    expect(first.request.params.get('pageSize')).toBe('20');
    expect(first.request.params.get('jeepneyId')).toBe(JEEP);
    first.flush(listResponse([pending], 1, 60));
    await f.whenStable();
    expect(text(f)).toContain('60 matching requests');
    expect(text(f)).toContain('QA-0001');
    expect(text(f)).toContain('Omar Operator');
    expect(text(f)).toContain('Sam Submitter');
    expect(text(f)).toContain('01K');
    expect(text(f)).toContain('04L');
    expect(root(f).querySelector('tr.mat-mdc-row a')?.getAttribute('href')).toContain('/applications/route-changes/' + ID);
    (f.componentInstance as unknown as { changePage(event: { pageIndex: number; pageSize: number }): void }).changePage({ pageIndex: 1, pageSize: 20 });
    const second = expectList(); expect(second.request.params.get('page')).toBe('2');
    second.flush(listResponse([pending], 2, 60)); await f.whenStable();
    (f.componentInstance as unknown as { changeStatus(status: string): void }).changeStatus('APPROVED');
    const filtered = expectList(); expect(filtered.request.params.get('status')).toBe('APPROVED'); expect(filtered.request.params.get('page')).toBe('1');
    filtered.flush(listResponse([])); await f.whenStable();
    expect(text(f)).toContain('No matching route change requests');
  });

  it('does not mutate while pending and shows target, applicant, routes and reason', async () => {
    const f = await reviewPage();
    expect(text(f)).toContain('QA-0001');
    expect(text(f)).toContain('Omar Operator');
    expect(text(f)).toContain('Sam Submitter');
    expect(text(f)).toContain('01K');
    expect(text(f)).toContain('04L');
    expect(text(f)).toContain('New service area');
    expect(text(f)).toContain('Pending review');
    expect(text(f)).toContain('Pending requests do not alter existing assignments');
    const decision = root(f).querySelector('section[aria-labelledby="review-title"]')!;
    expect(decision.classList.contains('details')).toBe(true);
    expect(decision.querySelector('mat-form-field textarea')).not.toBeNull();
    expect(decision.querySelector('.form-actions')?.contains(button(f, 'Approve request'))).toBe(true);
    http.expectNone(REVIEW);
  });

  it('confirms approval only through the review endpoint and uses the returned reviewed request', async () => {
    const f = await reviewPage();
    button(f, 'Approve request').click();
    await vi.waitFor(() => expect(dialogOpen).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    const mutation = http.expectOne(REVIEW);
    expect(mutation.request.method).toBe('PATCH');
    expect(mutation.request.body).toEqual({ decision: 'APPROVED' });
    mutation.flush({ request: { ...pending, status: 'APPROVED', reviewedAt: now, approvedAssignmentId: 'new' } });
    await vi.waitFor(() => { f.detectChanges(); expect(text(f)).toContain('The route change was approved'); });
    expect(button(f, 'Approve request')).toBeUndefined();
  });

  it('requires rejection reason, allows cancellation, sends trimmed reason, and ends pending state', async () => {
    const f = await reviewPage();
    button(f, 'Reject request').click();
    f.detectChanges();
    expect(text(f)).toContain('Enter a reason for rejection.');
    expect(dialogOpen).not.toHaveBeenCalled(); http.expectNone(REVIEW);
    fillNotes(f, '  No approved service plan  ');
    confirmation = false;
    button(f, 'Reject request').click();
    await vi.waitFor(() => { f.detectChanges(); expect(button(f, 'Reject request').disabled).toBe(false); });
    http.expectNone(REVIEW);
    confirmation = true;
    button(f, 'Reject request').click();
    await Promise.resolve();
    const mutation = http.expectOne(REVIEW);
    expect(mutation.request.body).toEqual({ decision: 'REJECTED', reviewNotes: 'No approved service plan' });
    mutation.flush({ request: { ...pending, status: 'REJECTED', reviewNotes: 'No approved service plan', reviewedAt: now } });
    await vi.waitFor(() => { f.detectChanges(); expect(text(f)).toContain('without changing the route assignment'); });
    expect(text(f)).toContain('No approved service plan');
  });

  it('conflict requires refresh; no repeat mutation or local route change', async () => {
    const f = await reviewPage();
    button(f, 'Approve request').click(); await Promise.resolve();
    http.expectOne(REVIEW).flush(apiError('CONFLICT', 'Assignment changed'), { status: 409, statusText: 'Conflict' });
    await vi.waitFor(() => { f.detectChanges(); expect(text(f)).toContain('Refresh the request before trying another review'); });
    expect(button(f, 'Approve request').disabled).toBe(true);
    expect(button(f, 'Reject request').disabled).toBe(true);
    button(f, 'Approve request').click(); http.expectNone(REVIEW);
    button(f, 'Refresh').click();
    http.expectOne(REQUESTS + '/' + ID).flush({ request: { ...pending, status: 'WITHDRAWN' } });
    await f.whenStable();
    expect(text(f)).toContain('cannot be reviewed');
    expect(button(f, 'Approve request')).toBeUndefined();
  });

  it('denies unauthorized reads and exposes no actions', async () => {
    const f = create(RouteChangeReviewPage);
    f.componentRef.setInput('requestId', ID); await f.whenStable();
    http.expectOne(REQUESTS + '/' + ID).flush(apiError('FORBIDDEN', 'Not permitted'), { status: 403, statusText: 'Forbidden' });
    await f.whenStable();
    expect(text(f)).toContain('You do not have permission');
    expect(button(f, 'Approve request')).toBeUndefined(); http.expectNone(REVIEW);
  });
});
