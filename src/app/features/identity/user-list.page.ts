import { FilterPanel } from '../../shared/ui/filter-panel';
import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';

import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { PublicUser, Role, ROLES, UserStatus } from '../../core/auth/auth.models';
import { PageHeader } from '../../shared/ui/page-header';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { AdminUsersService } from './admin-users.service';
import {
  EMPTY_FILTERS,
  ROLE_LABELS,
  STATUS_PRESENTATION,
  UserFilters,
  roleList,
} from './user-presentation';
import { UserStatusChange } from './user-status-change';
import { CreateAdministratorDialog } from './create-administrator-dialog';

type LoadState = 'loading' | 'ready' | 'error' | 'denied';

/** USER-01: search/filter all accounts and change the supported account status. */
@Component({
  selector: 'app-user-list-page',
  imports: [
    DatePipe,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatMenuModule,
    MatPaginatorModule,
    MatSelectModule,
    MatTableModule,
    MatTooltipModule,
    PageHeader,
    PageState,
    TableFrame,
    TableEmpty,
    FilterPanel,
    RouterLink,
    StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './user-list.page.html',
  styleUrl: './identity.scss',
})
export class UserListPage {
  private readonly service = inject(AdminUsersService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private request?: Subscription;
  readonly directoryRole = input<Role | ''>('');
  protected readonly fixedRole = computed(() => this.directoryRole() || '');
  protected readonly title = computed(() => this.fixedRole() === 'ADMIN' ? 'Admin accounts' : this.fixedRole() === 'COMMUTER' ? 'Commuter accounts' : 'User accounts');
  protected readonly listRoute = computed(() => this.fixedRole() === 'ADMIN' ? '/identity/admins' : this.fixedRole() === 'COMMUTER' ? '/identity/commuters' : '/identity/users');
  protected readonly statusChange = inject(UserStatusChange);

  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly roleList = roleList;
  protected readonly statusOf = (user: PublicUser) => STATUS_PRESENTATION[user.status];
  protected readonly columns = ['user', 'roles', 'status', 'emailVerified', 'createdAt', 'actions'];

  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly actionProblem = signal<ApiProblem | null>(null);
  protected readonly actionBusy = signal(false);
  protected readonly users = signal<PublicUser[]>([]);
  protected readonly filters = signal<UserFilters>({ ...EMPTY_FILTERS });
  protected readonly applied = signal<UserFilters>({ ...EMPTY_FILTERS });
  protected readonly page = signal(1);
  protected readonly pageSize = signal(25);
  protected readonly total = signal(0);
  protected readonly hasFilters = computed(() => {
    const f = this.applied();
    return !!(f.search.trim() || (!this.fixedRole() && f.role) || f.status);
  });
  protected readonly filterChips = computed(() => [
    !this.fixedRole() && this.filters().role ? 'Role: ' + this.filters().role : '',
    this.filters().status ? 'Status: ' + this.filters().status : '',
  ].filter(Boolean));
  protected readonly returnQuery = computed(() => {
    const filters = this.applied();
    return { ...(filters.search.trim() ? { q: filters.search.trim() } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(!this.fixedRole() && filters.role ? { role: filters.role } : {}),
      ...(this.page() !== 1 ? { page: this.page() } : {}),
      ...(this.pageSize() !== 25 ? { pageSize: this.pageSize() } : {}) };
  });

  constructor() {
    effect(() => {
      const role = this.fixedRole();
      untracked(() => {
        const query = this.route.snapshot.queryParamMap;
        const q = query.get('q')?.trim().slice(0, 254) ?? '';
        const status = query.get('status');
        const requestedRole = query.get('role') as Role | null;
        const filters: UserFilters = { search: q, status: status === 'ACTIVE' || status === 'DISABLED' ? status : '',
          role: role || (requestedRole && ROLES.includes(requestedRole) ? requestedRole : '') };
        const requestedPage = Number(query.get('page') ?? 1);
        const requestedSize = Number(query.get('pageSize') ?? 25);
        this.page.set(Number.isInteger(requestedPage) && requestedPage >= 1 && requestedPage <= 1000000 ? requestedPage : 1);
        this.pageSize.set([10, 25, 50, 100].includes(requestedSize) ? requestedSize : 25);
        this.filters.set(filters); this.applied.set(filters);
        this.load();
      });
    });
  }

  protected load(): void {
    this.request?.unsubscribe();
    this.state.set('loading'); this.problem.set(null); this.users.set([]);
    const f = this.applied(), role = this.fixedRole() || f.role;
    const page = this.page(), pageSize = this.pageSize();
    this.request = this.service.list({
      page, pageSize, ...(role ? { role } : {}), ...(f.status ? { status: f.status as UserStatus } : {}),
      ...(f.search.trim() ? { q: f.search.trim().slice(0, 254) } : {}),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ users, pagination }) => {
        // Server is authoritative for membership and total; never infer them from one page.
        this.total.set(pagination.total);
        if (page > 1 && page > Math.max(1, pagination.totalPages)) {
          this.page.set(Math.max(1, pagination.totalPages)); this.load(); return;
        }
        this.page.set(pagination.page); this.pageSize.set(pagination.pageSize);
        this.users.set(users); this.state.set('ready');
      },
      error: (err: unknown) => {
        const problem = toApiProblem(err); this.problem.set(problem);
        this.state.set(problem.status === 403 ? 'denied' : 'error');
      },
    });
  }

  protected updateFilter<K extends keyof UserFilters>(key: K, value: UserFilters[K]): void {
    if (key === 'role' && this.fixedRole()) return;
    this.filters.update((filters) => ({ ...filters, [key]: value }));
  }

  protected applyFilters(): void {
    this.applied.set({ ...this.filters(), search: this.filters().search.trim() });
    this.page.set(1); this.load();
  }

  protected changePage(event: PageEvent): void {
    this.page.set(event.pageIndex + 1); this.pageSize.set(event.pageSize); this.load();
  }

  protected clearFilters(): void {
    this.filters.set({ ...EMPTY_FILTERS, role: this.fixedRole() }); this.applyFilters();
  }

  protected addAdministrator(): void {
    if (this.fixedRole() !== 'ADMIN' || this.state() !== 'ready' || this.actionBusy()) return;
    this.actionBusy.set(true);
    this.dialog.open<CreateAdministratorDialog, undefined, PublicUser>(CreateAdministratorDialog, {
      width: '600px', maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100dvh - 32px)',
    }).afterClosed().pipe(finalize(() => this.actionBusy.set(false)), takeUntilDestroyed(this.destroyRef)).subscribe(user => {
      if (!user || !user.id || this.fixedRole() !== 'ADMIN') return;
      this.snackBar.open('Administrator created and marked verified.', 'Dismiss', { duration: 5000 });
      this.clearFilters();
    });
  }

  protected changeStatus(user: PublicUser): void {
    if (this.state() !== 'ready' || this.actionBusy() || !this.statusChange.canChange(user)) return;
    const current = this.users().find((candidate) => candidate.id === user.id);
    if (!current || current.status !== user.status) return;

    this.actionBusy.set(true);
    this.actionProblem.set(null);
    this.statusChange
      .confirmAndApply(user)
      .pipe(finalize(() => this.actionBusy.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => {
          if (this.applied().status && updated.status !== this.applied().status) { this.load(); return; }
          this.users.update(users => users.map(u => u.id === updated.id ? updated : u));
        },
        error: (err: unknown) => this.actionProblem.set(toApiProblem(err)),
      });
  }
}
