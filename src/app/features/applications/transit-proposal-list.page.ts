import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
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
import { ROUTE_CHANGE_STATUS } from './route-change.models';
import type { TransitProposal, TransitProposalStatus } from './transit-proposal.models';
import { TransitProposalService } from './transit-proposal.service';

@Component({
  selector: 'app-transit-proposal-list-page',
  imports: [DatePipe, FormsModule, MatButtonModule, MatFormFieldModule, MatPaginatorModule, MatSelectModule, MatTableModule,
    RouterLink, PageHeader, PageState, StatusBadge, TableEmpty, TableFrame],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transit-proposal-list.page.html',
  styleUrls: ['../identity/identity.scss', './applications.scss', './route-change.scss'],
})
export class TransitProposalListPage {
  private readonly service = inject(TransitProposalService);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  protected readonly status = signal<TransitProposalStatus | ''>('PENDING');
  protected readonly statuses = Object.entries(ROUTE_CHANGE_STATUS);
  protected readonly statusOf = (proposal: TransitProposal) => ROUTE_CHANGE_STATUS[proposal.status];
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'denied'>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly proposals = signal<TransitProposal[]>([]);
  protected readonly columns = ['route', 'operator', 'status', 'submitted'];
  protected readonly total = signal(0);
  protected readonly page = signal(1);
  protected readonly pageSize = signal(20);

  constructor() { this.load(); }
  protected changeStatus(status: TransitProposalStatus | ''): void {
    this.status.set(status); this.page.set(1); this.load();
  }
  protected changePage(event: PageEvent): void {
    this.page.set(event.pageIndex + 1); this.pageSize.set(event.pageSize); this.load();
  }
  protected load(): void {
    this.request?.unsubscribe();
    this.state.set('loading'); this.problem.set(null); this.proposals.set([]);
    const page = this.page(), pageSize = this.pageSize(), status = this.status();
    this.request = this.service.list({ page, pageSize, ...(status ? { status } : {}) })
      .pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: ({ proposals, pagination }) => {
          this.total.set(pagination.total);
          if (page > Math.max(1, pagination.totalPages)) {
            this.page.set(Math.max(1, pagination.totalPages)); this.load(); return;
          }
          this.page.set(pagination.page); this.pageSize.set(pagination.pageSize);
          this.proposals.set(proposals); this.state.set('ready');
        },
        error: (error: unknown) => {
          const problem = toApiProblem(error); this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : 'error');
        },
      });
  }
}
