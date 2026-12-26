import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { ROUTE_CHANGE_STATUS, RouteChangeRequest, RouteChangeStatus, routeRequestTarget } from './route-change.models';
import { RouteChangeService } from './route-change.service';

@Component({
  selector: 'app-route-change-list-page',
  imports: [DatePipe, FormsModule, MatButtonModule, MatFormFieldModule, MatPaginatorModule, MatSelectModule,
    MatTableModule, RouterLink, PageHeader, PageState, StatusBadge, TableEmpty, TableFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './route-change-list.page.html',
  styleUrls: ['../identity/identity.scss', './applications.scss', './route-change.scss'],
})
export class RouteChangeListPage {
  private readonly service = inject(RouteChangeService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  readonly jeepneyId = input<string>();
  readonly groupId = input<string>();
  protected readonly status = signal<RouteChangeStatus | ''>('PENDING');
  protected readonly statuses = Object.entries(ROUTE_CHANGE_STATUS);
  protected readonly statusOf = (request: RouteChangeRequest) => ROUTE_CHANGE_STATUS[request.status];
  protected readonly targetOf = routeRequestTarget;
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'denied'>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly requests = signal<RouteChangeRequest[]>([]);
  protected readonly columns = ['target', 'operator', 'currentRoute', 'requestedRoute', 'status', 'submitted'];
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly pageSize = signal(20);
  protected readonly scoped = computed(() => !!(this.jeepneyId() || this.groupId()));
  protected readonly detailQuery = computed(() => ({
    ...(this.jeepneyId() ? { jeepneyId: this.jeepneyId() } : {}),
    ...(this.groupId() ? { groupId: this.groupId() } : {}),
  }));

  constructor() {
    effect(() => {
      this.jeepneyId(); this.groupId();
      untracked(() => { this.page.set(1); this.load(); });
    });
  }

  protected changeStatus(status: RouteChangeStatus | ''): void {
    this.status.set(status); this.page.set(1); this.load();
  }

  protected changePage(event: PageEvent): void {
    this.page.set(event.pageIndex + 1); this.pageSize.set(event.pageSize); this.load();
  }

  protected load(): void {
    this.request?.unsubscribe();
    this.state.set('loading'); this.problem.set(null); this.requests.set([]);
    const page = this.page(), pageSize = this.pageSize(), status = this.status();
    const jeepneyId = this.jeepneyId(), groupId = this.groupId();
    this.request = this.service.list({ page, pageSize, ...(status ? { status } : {}),
      ...(jeepneyId ? { jeepneyId } : {}), ...(groupId ? { groupId } : {}) })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ requests, pagination }) => {
          this.total.set(pagination.total);
          if (page > Math.max(1, pagination.totalPages)) {
            this.page.set(Math.max(1, pagination.totalPages)); this.load(); return;
          }
          this.page.set(pagination.page); this.pageSize.set(pagination.pageSize);
          this.requests.set(requests); this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = toApiProblem(err); this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : 'error');
        },
      });
  }
}
