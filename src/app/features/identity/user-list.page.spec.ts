import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of } from 'rxjs';

import { apiError, user } from '../../../testing/fixtures';
import { AuthService } from '../../core/auth/auth.service';
import { UserListPage } from './user-list.page';

const me = user({ id: '00000000-0000-4000-8000-0000000000aa', displayName: 'Me Admin', email: 'me@example.test' });
const operator = user({
  id: '00000000-0000-4000-8000-0000000000bb',
  displayName: 'Omar Operator',
  email: 'omar@example.test',
  roles: ['OPERATOR'],
});

describe('UserListPage', () => {
  let fixture: ComponentFixture<UserListPage>;
  let http: HttpTestingController;
  let confirm: boolean;
  let dialogResult: Observable<boolean> | null;
  let dialogOpens: number;
  let progressOpens: number;
  let progressCloses: number;

  beforeEach(() => {
    confirm = true;
    dialogResult = null;
    dialogOpens = 0;
    progressOpens = 0;
    progressCloses = 0;
    TestBed.configureTestingModule({
      imports: [UserListPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: signal(me) } },
        { provide: MatDialog, useValue: { open: (_component: unknown, config: { disableClose?: boolean }) => {
          if (config.disableClose) progressOpens++; else dialogOpens++;
          return { afterClosed: () => dialogResult ?? of(confirm), close: () => { if (config.disableClose) progressCloses++; } };
        } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(UserListPage);
  });

  afterEach(() => http.verify());

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const el = () => fixture.nativeElement as HTMLElement;
  const component = () => fixture.componentInstance as unknown as {
    changeStatus(u: typeof operator): void;
    updateFilter(key: string, value: string): void;
    applyFilters(): void;
    changePage(event: { pageIndex: number; pageSize: number }): void;
  };

  const expectList = () => http.expectOne(req => req.url === '/api/admin/users');
  const response = (users = [me, operator], total = users.length, page = 1, pageSize = 25) => ({
    users, pagination: { total, page, pageSize, totalPages: Math.ceil(total / pageSize) },
  });
  async function load(users = [me, operator]) {
    await fixture.whenStable();
    expect(text()).toContain('Loading user accounts');
    const req = expectList();
    expect(req.request.params.get('page')).toBe('1');
    expect(req.request.params.get('pageSize')).toBe('25');
    req.flush(response(users));
    await fixture.whenStable();
  }

  it('lists accounts with text status badges', async () => {
    await load();
    const rows = el().querySelectorAll('tr.mat-mdc-row');
    expect(rows.length).toBe(2);
    expect(rows[1].textContent).toContain('Omar Operator');
    expect(rows[1].textContent).toContain('Operator');
    expect(rows[1].querySelector('app-status-badge')?.textContent).toContain('Active');
  });

  it('distinguishes the filtered-empty state from no data', async () => {
    await load();
    component().updateFilter('search', 'nobody');
    http.expectNone(req => req.url === '/api/admin/users');
    component().applyFilters();
    const request = expectList();
    expect(request.request.params.get('q')).toBe('nobody'); request.flush(response([]));
    await fixture.whenStable();
    expect(text()).toContain('No records match these filters');
  });

  it('shows the empty state', async () => {
    await load([]);
    expect(text()).toContain('No user accounts yet');
    expect(el().querySelectorAll('tr[mat-header-row] th').length).toBeGreaterThan(0);
    expect(el().querySelector('app-table-empty')).not.toBeNull();
    const toggle = el().querySelector<HTMLButtonElement>('app-filter-panel button[aria-expanded]');
    expect(toggle?.getAttribute('aria-expanded')).toBe('false');
    expect(el().querySelector<HTMLInputElement>('input[type=search]')?.closest('app-filter-panel')).toBeNull();
    toggle?.click(); await fixture.whenStable();
    expect(toggle?.getAttribute('aria-expanded')).toBe('true');
  });

  it('shows a retryable error with the request ID', async () => {
    await fixture.whenStable();
    http
      .expectOne(req => req.url === '/api/admin/users')
      .flush(apiError('INTERNAL_ERROR', 'An unexpected error occurred', 'req-42'), {
        status: 500,
        statusText: 'Server Error',
      });
    await fixture.whenStable();
    expect(text()).toContain('User accounts could not be loaded');
    expect(text()).toContain('req-42');
    el().querySelector<HTMLButtonElement>('app-page-state button')?.click();
    await fixture.whenStable();
    http.expectOne(req => req.url === '/api/admin/users').flush(response([operator]));
    await fixture.whenStable();
    expect(el().querySelectorAll('tr.mat-mdc-row').length).toBe(1);
  });

  it('shows permission denied on 403', async () => {
    await fixture.whenStable();
    http
      .expectOne(req => req.url === '/api/admin/users')
      .flush(apiError('FORBIDDEN', 'Insufficient role'), { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(text()).toContain('You do not have permission to view this');
  });

  it('disables another account after confirmation and updates the row', async () => {
    await load();
    component().changeStatus(operator);
    const req = http.expectOne(`/api/admin/users/${operator.id}/status`);
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ status: 'DISABLED' });
    expect(progressOpens).toBe(1);
    expect(progressCloses).toBe(0);
    req.flush({ user: { ...operator, status: 'DISABLED' } });
    await fixture.whenStable();
    expect(el().querySelectorAll('tr.mat-mdc-row')[1].textContent).toContain('Disabled');
    expect(progressCloses).toBe(1);
  });

  it('prevents duplicate confirmation and writes while a status change is pending', async () => {
    await load();
    const confirmation = new Subject<boolean>();
    dialogResult = confirmation;

    component().changeStatus(operator);
    component().changeStatus(operator);
    expect(dialogOpens).toBe(1);
    confirmation.next(true);
    confirmation.complete();

    component().changeStatus(operator);
    expect(dialogOpens).toBe(1);
    const request = http.expectOne(`/api/admin/users/${operator.id}/status`);
    request.flush({ user: { ...operator, status: 'DISABLED' } });
    await fixture.whenStable();

    // The stale row cannot reverse the completed operation; the updated row can.
    component().changeStatus(operator);
    expect(dialogOpens).toBe(1);
    dialogResult = of(false);
    component().changeStatus({ ...operator, status: 'DISABLED' });
    expect(dialogOpens).toBe(2);
    http.expectNone(`/api/admin/users/${operator.id}/status`);
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    await load();
    confirm = false;
    component().changeStatus(operator);
    http.expectNone(`/api/admin/users/${operator.id}/status`);
  });

  it('never sends a self-disable request', async () => {
    await load();
    component().changeStatus(me);
    http.expectNone(`/api/admin/users/${me.id}/status`);
  });

  it('keeps a failed status change visible', async () => {
    await load();
    component().changeStatus(operator);
    http
      .expectOne(`/api/admin/users/${operator.id}/status`)
      .flush(apiError('NOT_FOUND', 'User not found', 'req-7'), { status: 404, statusText: 'Not Found' });
    await fixture.whenStable();
    expect(el().querySelector('.inline-alert')?.textContent).toContain('User not found');
    expect(el().querySelectorAll('tr.mat-mdc-row')[1].textContent).toContain('Active');
  });

  it('uses a fixed commuter directory, bounded server page and preserves dual roles', async () => {
    const commuter = user({ id: 'c1', displayName: 'Cora Rider', email: 'cora@example.test', roles: ['COMMUTER'], status: 'DISABLED' });
    const dual = user({ id: 'd1', displayName: 'Dan Dual Role', roles: ['COMMUTER', 'DRIVER'] });
    fixture.componentRef.setInput('directoryRole', 'COMMUTER'); await fixture.whenStable();
    const first = expectList();
    expect(first.request.params.get('role')).toBe('COMMUTER');
    expect(first.request.params.get('pageSize')).toBe('25');
    first.flush(response([commuter, dual], 100000));
    await fixture.whenStable();
    expect(text()).toContain('Commuter accounts');
    expect(text()).not.toContain('Add administrator');
    expect(text()).toContain('100000 matching accounts');
    expect(text()).toContain('Commuter, Driver');
    expect(el().querySelector('a[href="/identity/commuters/c1"]')).not.toBeNull();
    expect(el().querySelectorAll('tr.mat-mdc-row')).toHaveLength(2);
    component().changePage({ pageIndex: 3999, pageSize: 25 });
    const last = expectList();
    expect(last.request.params.get('page')).toBe('4000');
    expect(last.request.params.get('role')).toBe('COMMUTER');
    last.flush(response([dual], 100000, 4000)); await fixture.whenStable();
    expect(el().querySelectorAll('tr.mat-mdc-row')).toHaveLength(1);
    component().updateFilter('role', 'ADMIN');
    component().updateFilter('status', 'DISABLED');
    component().updateFilter('search', '  CORA@EXAMPLE.TEST  ');
    http.expectNone(req => req.url === '/api/admin/users');
    component().applyFilters();
    const filtered = expectList();
    expect(filtered.request.params.get('role')).toBe('COMMUTER');
    expect(filtered.request.params.get('status')).toBe('DISABLED');
    expect(filtered.request.params.get('q')).toBe('CORA@EXAMPLE.TEST');
    expect(filtered.request.params.get('page')).toBe('1');
    filtered.flush(response([commuter])); await fixture.whenStable();
    expect(el().querySelectorAll('tr.mat-mdc-row')).toHaveLength(1);
    expect(el().querySelector('tr.mat-mdc-row a')?.getAttribute('href')).toContain('/identity/commuters/c1');
  });

  it('scopes the separate Admin directory without hiding other roles', async () => {
    fixture.componentRef.setInput('directoryRole', 'ADMIN'); await fixture.whenStable();
    const req = expectList(); expect(req.request.params.get('role')).toBe('ADMIN');
    req.flush(response([{ ...me, roles: ['ADMIN', 'COMMUTER'] }])); await fixture.whenStable();
    expect(text()).toContain('Admin accounts'); expect(text()).toContain('Administrator, Commuter');
    expect(text()).toContain('Add administrator');
    expect(el().querySelector('tr.mat-mdc-row a')?.getAttribute('href')).toContain('/identity/admins/');
  });

  it('cancels stale server responses when search changes', async () => {
    await load(); component().updateFilter('search', 'old'); component().applyFilters();
    const old = expectList(); component().updateFilter('search', 'new'); component().applyFilters();
    expect(old.cancelled).toBe(true); expectList().flush(response([operator]));
    await fixture.whenStable(); expect(text()).toContain('Omar Operator');
  });
});
