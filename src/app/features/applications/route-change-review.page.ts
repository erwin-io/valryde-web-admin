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
import { ROUTE_CHANGE_STATUS, RouteChangeDecision, RouteChangeRequest, routeRequestTarget } from './route-change.models';
import { RouteChangeService } from './route-change.service';

@Component({
  selector: 'app-route-change-review-page',
  imports: [DatePipe, MatButtonModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule,
    RouterLink, PageHeader, PageState, StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './route-change-review.page.html',
  styleUrls: ['../identity/identity.scss', './applications.scss', './route-change.scss'],
})
export class RouteChangeReviewPage {
  private readonly service = inject(RouteChangeService);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private readonly snackBar = inject(MatSnackBar);
  private readonly destroyRef = inject(DestroyRef);
  private request?: Subscription;
  readonly requestId = input.required<string>();
  readonly jeepneyId = input<string>();
  readonly groupId = input<string>();
  protected readonly state = signal<'loading' | 'ready' | 'error' | 'denied' | 'not-found'>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly saveProblem = signal<ApiProblem | null>(null);
  protected readonly change = signal<RouteChangeRequest | null>(null);
  protected readonly saving = signal(false);
  protected readonly stale = signal(false);
  protected readonly notes = new FormControl('', { nonNullable: true, validators: [Validators.maxLength(2000)] });
  protected readonly targetOf = routeRequestTarget;
  protected readonly badge = computed(() => this.change() ? ROUTE_CHANGE_STATUS[this.change()!.status] : null);
  protected readonly returnQuery = computed(() => ({
    ...(this.jeepneyId() ? { jeepneyId: this.jeepneyId() } : {}),
    ...(this.groupId() ? { groupId: this.groupId() } : {}),
  }));

  constructor() {
    effect(() => {
      this.requestId();
      untracked(() => { this.notes.reset(); this.saveProblem.set(null); this.load(); });
    });
  }

  protected load(): void {
    this.request?.unsubscribe();
    this.state.set('loading'); this.problem.set(null); this.change.set(null); this.saveProblem.set(null);
    this.stale.set(false);
    this.request = this.service.detail(this.requestId()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: request => { this.change.set(request); this.state.set('ready'); },
      error: (err: unknown) => {
        const problem = toApiProblem(err); this.problem.set(problem);
        this.state.set(problem.status === 403 ? 'denied' : problem.status === 404 ? 'not-found' : 'error');
      },
    });
  }

  protected async review(decision: RouteChangeDecision): Promise<void> {
    const request = this.change();
    if (!request || request.status !== 'PENDING' || this.saving() || this.stale() || this.state() !== 'ready') return;
    const notes = this.notes.value.trim();
    this.notes.setValue(notes);
    this.notes.markAsTouched();
    if (decision === 'REJECTED' && !notes) this.notes.setErrors({ required: true });
    if (this.notes.invalid) return;
    this.saving.set(true);
    this.saveProblem.set(null);
    const approving = decision === 'APPROVED';
    const data: ConfirmDialogData = {
      title: approving ? 'Approve route change?' : 'Reject route change?',
      message: approving
        ? `Approving will replace the current permanent route ${request.currentRouteCode} with ${request.routeCode} for ${routeRequestTarget(request)}. The API checks whether the request is still valid before changing the assignment.`
        : `Reject this request for ${routeRequestTarget(request)}? The current route assignment will not be changed.`,
      confirmLabel: approving ? 'Approve route change' : 'Reject route change',
      destructive: !approving,
    };
    try {
      const confirmed = await firstValueFrom(this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data })
        .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)));
      if (!confirmed || this.requestId() !== request.id || this.change()?.status !== 'PENDING') return;
      const updated = await firstValueFrom(this.progress.run(() => this.service.review(request.id, decision, notes || undefined), 'Reviewing route request…')
        .pipe(takeUntilDestroyed(this.destroyRef)));
      if (this.requestId() !== updated.id) return;
      this.change.set(updated); this.notes.reset();
      this.snackBar.open(approving ? 'Route change approved.' : 'Route change rejected.', 'Dismiss', { duration: 5000 });
    } catch (error) {
      if (this.destroyRef.destroyed || this.requestId() !== request.id) return;
      const problem = toApiProblem(error); this.saveProblem.set(problem);
      // Do not let an ambiguous/stale review be repeated. Read the latest request first.
      if (problem.status === 409 || problem.status === 404 || problem.status === 0 || problem.status >= 500) {
        this.stale.set(true);
      }
    } finally {
      if (!this.destroyRef.destroyed) this.saving.set(false);
    }
  }
}
