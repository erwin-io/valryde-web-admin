import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { RouterLink } from '@angular/router';
import { Subscription, firstValueFrom } from 'rxjs';
import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { ROUTE_CHANGE_STATUS } from './route-change.models';
import type { TransitProposal, TransitProposalDecision } from './transit-proposal.models';
import { TransitProposalService } from './transit-proposal.service';

@Component({
  selector: 'app-transit-proposal-review-page',
  imports: [DatePipe, MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule,
    RouterLink, PageHeader, PageState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './transit-proposal-review.page.html',
  styleUrls: ['../identity/identity.scss', './applications.scss', './route-change.scss'],
})
export class TransitProposalReviewPage {
  private readonly service = inject(TransitProposalService);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  readonly proposalId = input.required<string>();
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'denied' | 'not-found'>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly saveProblem = signal<ApiProblem | null>(null);
  protected readonly proposal = signal<TransitProposal | null>(null);
  protected readonly saving = signal(false);
  protected readonly stale = signal(false);
  protected readonly notes = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(2000)] });
  protected readonly badge = computed(() => this.proposal() ? ROUTE_CHANGE_STATUS[this.proposal()!.status] : null);

  constructor() {
    effect(() => {
      this.proposalId();
      untracked(() => { this.notes.reset(); this.load(); });
    });
  }

  protected load(): void {
    this.request?.unsubscribe();
    this.state.set('loading'); this.problem.set(null); this.proposal.set(null); this.saveProblem.set(null); this.stale.set(false);
    this.request = this.service.detail(this.proposalId()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: proposal => { this.proposal.set(proposal); this.state.set('ready'); },
      error: (err: unknown) => {
        const problem = toApiProblem(err); this.problem.set(problem);
        this.state.set(problem.status === 403 ? 'denied' : problem.status === 404 ? 'not-found' : 'error');
      },
    });
  }

  protected async review(decision: TransitProposalDecision): Promise<void> {
    const proposal = this.proposal();
    if (!proposal || proposal.status !== 'PENDING' || this.saving() || this.stale() || this.state() !== 'ready') return;
    const notes = this.notes.value.trim();
    this.notes.setValue(notes);
    this.notes.markAsTouched();
    if (decision === 'REJECTED' && !notes) this.notes.setErrors({ required: true });
    if (this.notes.invalid) return;
    this.saving.set(true); this.saveProblem.set(null);
    const approving = decision === 'APPROVED';
    const data: ConfirmDialogData = {
      title: approving ? 'Approve proposal for planning?' : 'Reject new route proposal?',
      message: approving
        ? `Approve "${proposal.publicName}" for further planning? This records the review only. No route or assignment will be created or changed.`
        : `Reject "${proposal.publicName}"? The operator will see your reason and the proposal will be closed.`,
      confirmLabel: approving ? 'Approve proposal' : 'Reject proposal', destructive: !approving,
    };
    try {
      const confirmed = await firstValueFrom(this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data })
        .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)));
      if (!confirmed || this.proposalId() !== proposal.id || this.proposal()?.status !== 'PENDING') return;
      const updated = await firstValueFrom(this.progress.run(
        () => this.service.review(proposal.id, decision, notes || undefined), 'Reviewing route proposal…')
        .pipe(takeUntilDestroyed(this.destroyRef)));
      if (this.proposalId() !== updated.id) return;
      this.proposal.set(updated); this.notes.reset();
      this.snackBar.open(approving ? 'Proposal approved for planning.' : 'Proposal rejected.', 'Dismiss', { duration: 5000 });
    } catch (err: unknown) {
      if (this.destroyRef.destroyed || this.proposalId() !== proposal.id) return;
      const problem = toApiProblem(err); this.saveProblem.set(problem);
      if (problem.status === 409 || problem.status === 404 || problem.status === 0 || problem.status >= 500) this.stale.set(true);
    } finally {
      if (!this.destroyRef.destroyed) this.saving.set(false);
    }
  }
}
