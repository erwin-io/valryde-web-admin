import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { Observable, finalize } from 'rxjs';

import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { StatusBadge } from '../../shared/ui/status-badge';
import {
  CreatePlanInput, OperatingPlanList, OperatingPlanResponse, OperatingPlanSummary, PlanKind, PlanServiceType,
  PLAN_SERVICE_TYPES, PLAN_STATUS, fromPhilippineDateTimeInput, toPhilippineDateTimeInput,
} from './operating-plan.models';
import { OperatingPlanService } from './operating-plan.service';

export interface OperatingPlanDialogData {
  routeId: string;
  catalogue: OperatingPlanList;
  selectedId: string | null;
}

@Component({
  selector: 'app-operating-plan-dialog',
  imports: [
    MatButtonModule, MatCheckboxModule, MatDialogModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatSelectModule, ReactiveFormsModule, StatusBadge,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './operating-plan-dialog.html',
  styleUrl: './operating-plan-dialog.scss',
})
export class OperatingPlanDialog {
  protected readonly data = inject<OperatingPlanDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<OperatingPlanDialog, string>>(MatDialogRef);
  private readonly service = inject(OperatingPlanService);
  private readonly progress = inject(MutationProgress);
  private readonly destroy = inject(DestroyRef);

  protected readonly copySource = this.data.catalogue.plans.find(plan => plan.id === this.data.catalogue.defaultPlanId) ?? this.data.catalogue.plans.find(plan => plan.status === 'LEGACY' && plan.id === this.data.catalogue.livePlanId) ?? null;
  protected readonly mode = signal<'list' | 'create' | 'edit'>('list');
  protected readonly editing = signal<OperatingPlanSummary | null>(null);
  protected readonly copyFrom = signal<OperatingPlanSummary | null>(null);
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly scheduleError = signal('');
  protected readonly saving = signal(false);
  protected readonly statusMeta = PLAN_STATUS;
  protected readonly serviceTypeMeta = PLAN_SERVICE_TYPES;
  protected readonly types = Object.keys(PLAN_SERVICE_TYPES) as PlanServiceType[];
  protected readonly form = inject(NonNullableFormBuilder).group({
    name: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)]],
    kind: ['EVENT' as PlanKind],
    serviceType: ['TWO_WAY' as PlanServiceType],
    schedule: [false],
    start: [''],
    end: [''],
  });

  protected startCreate(copy = false): void {
    const normal = this.copySource;
    if (copy && !normal) return;
    this.mode.set('create');
    this.editing.set(null);
    this.copyFrom.set(copy ? normal ?? null : null);
    this.problem.set(null);
    this.scheduleError.set('');
    this.form.reset({
      name: '', kind: normal?.status === 'LEGACY' && copy ? 'NORMAL' : 'EVENT', serviceType: copy && normal ? normal.serviceType : 'TWO_WAY',
      schedule: false, start: '', end: '',
    });
  }

  protected startEdit(plan: OperatingPlanSummary): void {
    if (plan.status !== 'DRAFT' || plan.id === this.data.catalogue.livePlanId) return;
    this.mode.set('edit');
    this.editing.set(plan);
    this.copyFrom.set(null);
    this.problem.set(null);
    this.scheduleError.set('');
    this.form.reset({
      name: plan.name, kind: plan.kind, serviceType: plan.serviceType,
      schedule: !!(plan.effectiveStart && plan.effectiveEnd),
      start: toPhilippineDateTimeInput(plan.effectiveStart),
      end: toPhilippineDateTimeInput(plan.effectiveEnd),
    });
  }

  protected back(): void {
    if (!this.saving()) {
      this.mode.set('list');
      this.problem.set(null);
      this.scheduleError.set('');
    }
  }

  protected choose(planId: string): void { if (!this.saving()) this.ref.close(planId); }

  protected save(): void {
    if (this.saving() || this.mode() === 'list') return;
    this.problem.set(null);
    this.scheduleError.set('');
    this.form.markAllAsTouched();
    if (this.form.invalid) return;
    const value = this.form.getRawValue();
    const selected = this.editing();
    if (this.mode() === 'edit' && selected) {
      const schedule = selected.kind === 'EVENT' && value.schedule;
      const effectiveStart = schedule ? fromPhilippineDateTimeInput(value.start) : null;
      const effectiveEnd = schedule ? fromPhilippineDateTimeInput(value.end) : null;
      if (schedule && (!effectiveStart || !effectiveEnd || effectiveStart >= effectiveEnd)) {
        this.scheduleError.set('Enter a valid planned period. End must be after start (Philippine time).');
        return;
      }
      this.commit(() => this.service.update(this.data.routeId, selected.id, selected.revision, {
        name: value.name.trim(), serviceType: value.serviceType,
        ...(selected.kind === 'EVENT' ? { effectiveStart, effectiveEnd } : {}),
      }));
    } else if (this.mode() === 'create') {
      const create: CreatePlanInput = { name: value.name.trim(), kind: value.kind, serviceType: value.serviceType };
      if (this.copyFrom()) create.copyFromPlanId = this.copyFrom()!.id;
      this.commit(() => this.service.create(this.data.routeId, create));
    }
  }

  private commit(action: () => Observable<OperatingPlanResponse>): void {
    this.saving.set(true);
    this.form.disable();
    this.progress.run(action).pipe(
      finalize(() => { this.form.enable(); this.saving.set(false); }),
      takeUntilDestroyed(this.destroy),
    ).subscribe({
      next: response => this.ref.close(response.plan.id),
      error: error => this.problem.set(toApiProblem(error)),
    });
  }
}
