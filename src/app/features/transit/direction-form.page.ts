import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { NgTemplateOutlet } from '@angular/common';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router, RouterLink } from '@angular/router';
import { finalize, forkJoin } from 'rxjs';

import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { HasUnsavedChanges } from '../../shared/forms/unsaved-changes.guard';
import { FeedbackAlert } from '../../shared/ui/feedback-alert';
import { openSaveError } from '../../shared/ui/save-error-dialog';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import {
  AdminTransitRoute,
  RECORD_STATUS,
  RECORD_STATUSES,
  RecordStatus,

} from './transit.models';
import { TransitService } from './transit.service';
import { PlaceLabelField } from './place-label-field';
import { OperatingPlan, PlanDirection, PlanDirectionPatch } from './operating-plan.models';
import { OperatingPlanService } from './operating-plan.service';
import { cancelTransitDialog, TransitDialogData } from './transit-dialog';

const NOT_BLANK = /\S/;
type LoadState = 'loading' | 'ready' | 'not-found' | 'error' | 'denied';

/**
 * Draft-only direction metadata and corridor. Live geometry is never mutated here.
 */
@Component({
  selector: 'app-direction-form-page',
  imports: [
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
    PageHeader,
    PageState,
    ReactiveFormsModule,
    RouterLink,
    ModalForm,
    NgTemplateOutlet,
    PlaceLabelField,
    FeedbackAlert,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './direction-form.page.html',
  styleUrls: ['../identity/identity.scss', './transit.scss'],
})
export class DirectionFormPage implements OnInit, HasUnsavedChanges {
  private readonly service = inject(TransitService);
  private readonly planService = inject(OperatingPlanService);
  private readonly dialog = inject(MatDialog);
  private readonly snackBar = inject(MatSnackBar);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly dialogRef = inject<MatDialogRef<DirectionFormPage, boolean>>(MatDialogRef, { optional: true });
  private readonly dialogData = inject<TransitDialogData>(MAT_DIALOG_DATA, { optional: true });
  private readonly progress = inject(MutationProgress);

  readonly routeId = input(this.dialogData?.routeId ?? '');
  readonly planId = input(this.dialogData?.planId ?? '');
  readonly directionId = input(this.dialogData?.directionId ?? '');

  protected readonly statuses = RECORD_STATUSES;
  protected readonly statusMeta = RECORD_STATUS;
  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly saveProblem = signal<ApiProblem | null>(null);
  protected readonly saving = signal(false);
  protected readonly route = signal<AdminTransitRoute | null>(null);
  protected readonly direction = signal<PlanDirection | null>(null);
  protected readonly plan = signal<OperatingPlan | null>(null);
  private saved = false;

  protected readonly form = inject(NonNullableFormBuilder).group({
    directionLabel: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(NOT_BLANK), this.uniqueLabel()]],
    originName: ['', [Validators.required, Validators.maxLength(160), Validators.pattern(NOT_BLANK)]],
    destinationName: ['', [Validators.required, Validators.maxLength(160), Validators.pattern(NOT_BLANK)]],
    status: ['DRAFT' as RecordStatus],
    corridorM: [100, [Validators.required, Validators.min(1), Validators.max(5000), Validators.pattern(/^\d+$/)]],
  });

  protected readonly breadcrumbs = computed(() => {
    const route = this.route();
    return [
      { label: 'Transit Network' },
      { label: 'Routes & directions', link: '/transit/routes' },
      { label: route?.routeCode ?? 'Route', link: route ? `/transit/routes/${route.id}` : undefined },
      { label: this.plan()?.name ?? 'Operating plan' },
      { label: `Edit ${this.direction()?.directionLabel ?? 'direction'}` },
    ];
  });

  ngOnInit(): void {
    this.load();
  }

  hasUnsavedChanges(): boolean {
    return this.form.dirty && !this.saved;
  }

  protected cancel(): void {
    if (this.dialogRef && !this.saving()) void cancelTransitDialog(this.dialog, this.dialogRef, this.hasUnsavedChanges());
  }

  protected load(): void {
    this.state.set('loading');
    this.problem.set(null);
    const routeId = this.routeId(), planId = this.planId();
    if (!routeId || !planId) { this.state.set('not-found'); return; }
    forkJoin({ routes: this.service.listRoutes(), response: this.planService.get(routeId, planId) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ routes, response }) => {
          const route = routes.find(r => r.id === routeId) ?? null;
          const plan = response.plan;
          const direction = plan.directions.find(d => d.id === this.directionId()) ?? null;
          if (!route || !direction || plan.routeId !== routeId || plan.id !== planId) {
            this.state.set('not-found'); return;
          }
          this.route.set(route); this.plan.set(plan);
          if (plan.status !== 'DRAFT' || plan.id === response.livePlanId) {
            this.state.set('denied'); return;
          }
          this.direction.set(direction);
          this.form.reset({
            directionLabel: direction.directionLabel, originName: direction.originName,
            destinationName: direction.destinationName, status: direction.status, corridorM: direction.corridorM,
          });
          this.state.set('ready');
        },
        error: (err: unknown) => {
          const problem = toApiProblem(err);
          this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : problem.status === 404 ? 'not-found' : 'error');
        },
      });
  }

  protected changes(): PlanDirectionPatch {
    const d = this.direction();
    if (!d) return {};
    const v = this.form.getRawValue();
    const patch: PlanDirectionPatch = {};
    if (v.directionLabel.trim() !== d.directionLabel) patch.directionLabel = v.directionLabel.trim();
    if (v.originName.trim() !== d.originName) patch.originName = v.originName.trim();
    if (v.destinationName.trim() !== d.destinationName) patch.destinationName = v.destinationName.trim();
    if (v.status !== d.status) patch.status = v.status;
    if (v.corridorM !== d.corridorM) patch.corridorM = v.corridorM;
    return patch;
  }

  protected submit(): void {
    if (this.saving()) return;
    this.saveProblem.set(null);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const d = this.direction();
    const route = this.route();
    const patch = this.changes();
    const plan = this.plan();
    if (!d || !route || !plan || plan.status !== 'DRAFT' || this.state() !== 'ready' || Object.keys(patch).length === 0) return;

    this.saving.set(true);
    this.form.disable();
    this.progress.run(() => this.planService.updateDirection(route.id, plan.id, d.id, plan.revision, patch))
      .pipe(
        finalize(() => { this.saving.set(false); if (this.form.disabled) this.form.enable(); }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: response => {
          const saved = response.plan.directions.find(item => item.id === d.id);
          if (!saved || response.plan.id !== plan.id || response.plan.routeId !== route.id) {
            this.saveProblem.set(toApiProblem(new Error('Saved plan direction did not match the selected draft.')));
            return;
          }
          this.saved = true;
          this.snackBar.open(`Draft direction ${saved.directionLabel} updated.`, 'Dismiss', { duration: 5000 });
          if (this.dialogRef) this.dialogRef.close(true);
          else void this.router.navigate(['/transit/routes', route.id], { queryParams: { planId: plan.id } });
        },
        error: (err: unknown) => {
          this.form.enable();
          const problem = toApiProblem(err);
          this.saveProblem.set(problem);
          openSaveError(this.dialog, this.destroyRef, problem, 'Direction not saved', () => this.saveProblem() === problem);
        },
      });
  }

  private uniqueLabel() {
    return (control: AbstractControl<string>): ValidationErrors | null => {
      const label = control.value?.trim();
      const taken = this.plan()?.directions.some(
        (d) => d.id !== this.directionId() && d.directionLabel === label,
      );
      return taken ? { duplicate: true } : null;
    };
  }
}
