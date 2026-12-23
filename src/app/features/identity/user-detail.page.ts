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
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Subscription, finalize } from 'rxjs';

import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { PublicUser, Role } from '../../core/auth/auth.models';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { AdminUsersService } from './admin-users.service';
import { STATUS_PRESENTATION, roleList } from './user-presentation';
import { UserStatusChange } from './user-status-change';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error' | 'denied';

/** USER-02: direct bounded Admin account lookup. */
@Component({
  selector: 'app-user-detail-page',
  imports: [RouterLink, DatePipe, MatButtonModule, MatIconModule, PageHeader, PageState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './user-detail.page.html',
  styleUrl: './identity.scss',
})
export class UserDetailPage {
  private readonly service = inject(AdminUsersService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  protected readonly statusChange = inject(UserStatusChange);

  readonly userId = input.required<string>();
  readonly directoryRole = input<Role | ''>('');
  private readonly route = inject(ActivatedRoute);
  protected readonly title = computed(() => this.directoryRole() === 'ADMIN' ? 'Admin accounts' : this.directoryRole() === 'COMMUTER' ? 'Commuter accounts' : 'User accounts');
  protected readonly listRoute = computed(() => this.directoryRole() === 'ADMIN' ? '/identity/admins' : this.directoryRole() === 'COMMUTER' ? '/identity/commuters' : '/identity/users');
  protected readonly returnQuery = Object.fromEntries(['q', 'status', 'role', 'page', 'pageSize']
    .flatMap(key => { const value = this.route.snapshot.queryParamMap.get(key); return value ? [[key, value]] : []; }));

  protected readonly statusPresentation = STATUS_PRESENTATION;
  protected readonly roleList = roleList;
  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly actionProblem = signal<ApiProblem | null>(null);
  protected readonly user = signal<PublicUser | null>(null);
  protected readonly actionBusy = signal(false);
  protected readonly breadcrumbs = computed(() => [
    { label: 'Identity & Access' },
    { label: this.title(), link: this.listRoute() },
    { label: this.user()?.displayName ?? 'Account' },
  ]);

  constructor() {
    effect(() => {
      this.userId(); this.directoryRole();
      untracked(() => this.load());
    });
  }

  protected load(): void {
    const userId = this.userId();
    this.request?.unsubscribe();
    this.state.set('loading');
    this.problem.set(null);
    this.actionProblem.set(null);
    this.user.set(null);
    this.request = this.service
      .detail(userId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (user) => {
          const role = this.directoryRole();
          const matches = user.id === userId && (!role || user.roles.includes(role));
          this.user.set(matches ? user : null);
          this.state.set(matches ? 'ready' : 'not-found');
        },
        error: (err: unknown) => {
          const problem = toApiProblem(err);
          this.problem.set(problem);
          this.state.set(problem.status === 404 ? 'not-found' : problem.status === 403 ? 'denied' : 'error');
        },
      });
  }

  protected changeStatus(user: PublicUser): void {
    if (this.state() !== 'ready' || this.actionBusy() || user.id !== this.user()?.id) return;
    this.actionProblem.set(null);
    this.actionBusy.set(true);
    this.statusChange
      .confirmAndApply(user)
      .pipe(finalize(() => this.actionBusy.set(false)), takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (updated) => { if (this.userId() === updated.id) this.user.set(updated); },
        error: (err: unknown) => { if (this.userId() === user.id) this.actionProblem.set(toApiProblem(err)); },
      });
  }
}
