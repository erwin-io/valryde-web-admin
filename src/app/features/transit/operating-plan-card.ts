import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';

import { FeedbackAlert } from '../../shared/ui/feedback-alert';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import {
  OperatingPlan, PlanAction, PLAN_SERVICE_TYPES, PLAN_SCHEDULE_STATUS, PLAN_STATUS, planDate,
} from './operating-plan.models';
import { OperatingPlanDialog, OperatingPlanDialogData } from './operating-plan-dialog';
import { OperatingPlanScheduleDialog, PlanScheduleValue } from './operating-plan-schedule-dialog';
import { RecordStatus } from './transit.models';
import { OperatingPlanWorkspace } from './operating-plan.workspace';

@Component({
  selector: 'app-operating-plan-card',
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, PageState, StatusBadge, FeedbackAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './operating-plan-card.html',
  styleUrl: './operating-plan-card.scss',
})
export class OperatingPlanCard {
  readonly routeId = input.required<string>();
  readonly routeStatus = input.required<RecordStatus>();
  protected readonly workspace = inject(OperatingPlanWorkspace);
  private readonly dialog = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  protected readonly dialogOpen = signal(false);
  protected readonly statusMeta = PLAN_STATUS;
  protected readonly types = PLAN_SERVICE_TYPES;
  protected readonly scheduleMeta = PLAN_SCHEDULE_STATUS;
  protected readonly date = planDate;

  protected manage(): void {
    if (this.dialogOpen() || this.workspace.saving()) return;
    this.dialogOpen.set(true);
    this.dialog.open<OperatingPlanDialog, OperatingPlanDialogData, string>(OperatingPlanDialog, {
      data: { routeId: this.routeId(), catalogue: this.workspace.catalogue(), selectedId: this.workspace.selectedId() },
      width: '760px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false,
    }).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(id => {
      this.dialogOpen.set(false);
      if (id) this.workspace.load(this.routeId(), id);
    });
  }

  protected canReturn(plan: OperatingPlan): boolean {
    return !this.workspace.isLive() &&
      plan.status === 'IN_REVIEW';
  }

  protected canArchive(plan: OperatingPlan): boolean {
    return !this.workspace.isLive() && plan.id !== this.workspace.catalogue().defaultPlanId &&
      plan.status !== 'ARCHIVED' && plan.status !== 'LEGACY' && !['SCHEDULED', 'APPLIED', 'OVERDUE'].includes(plan.scheduleStatus);
  }

  protected canActivate(plan: OperatingPlan): boolean {
    if (this.workspace.isLive() || plan.status !== 'APPROVED') return false;
    const live = this.workspace.live();
    return plan.kind === 'NORMAL' || !['SCHEDULED', 'APPLIED', 'OVERDUE'].includes(plan.scheduleStatus) &&
      !(live?.kind === 'EVENT' && ['APPLIED', 'OVERDUE'].includes(live.scheduleStatus));
  }

  protected action(action: PlanAction): void {
    const plan = this.workspace.selected();
    if (!plan || this.workspace.saving() || this.dialogOpen()) return;
    if ((action === 'submit' || action === 'approve') && !plan.validation.canSubmit) return;
    if (action === 'schedule') {
      this.dialogOpen.set(true);
      this.dialog.open<OperatingPlanScheduleDialog, { name: string; effectiveStart: string | null; effectiveEnd: string | null }, PlanScheduleValue>(
        OperatingPlanScheduleDialog, {
          data: { name: plan.name, effectiveStart: plan.effectiveStart, effectiveEnd: plan.effectiveEnd }, width: '540px', maxWidth: '96vw',
        },
      ).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(value => {
        this.dialogOpen.set(false);
        if (value && this.sameVersion(plan)) this.workspace.transition('schedule', value);
      });
      return;
    }

    const confirmations: Record<Exclude<PlanAction, 'schedule'>, ConfirmDialogData> = {
      submit: { title: 'Submit plan for review?', message: `Submit ${plan.name} and its complete direction set for review. Live service is unchanged.`, confirmLabel: 'Submit for review' },
      approve: { title: 'Approve operating plan?', message: `Approve ${plan.name} for publication. Approval alone does not change live service.`, confirmLabel: 'Approve plan' },
      'return-to-draft': { title: 'Return plan to draft?', message: `Return ${plan.name} to editable draft status. It must be reviewed again before activation.`, confirmLabel: 'Return to draft' },
      activate: { title: 'Activate approved operating plan?', message: `Activate ${plan.name}. This replaces the currently effective direction set together. Commuter and authorized tracking clients will use the server’s effective plan.`, confirmLabel: 'Activate plan', destructive: true },
      'cancel-schedule': { title: 'Cancel scheduled plan?', message: `Cancel the scheduled interval for ${plan.name}. If it is currently applied, the server restores the approved Normal plan.`, confirmLabel: 'Cancel schedule', destructive: true },
      archive: { title: 'Archive operating plan?', message: `Archive ${plan.name}. It can no longer be selected for a new activation.`, confirmLabel: 'Archive plan', destructive: true },
    };
    this.dialogOpen.set(true);
    this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
      data: confirmations[action],
    }).afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(ok => {
      this.dialogOpen.set(false);
      if (ok === true && this.sameVersion(plan)) this.workspace.transition(action);
    });
  }

  private sameVersion(plan: OperatingPlan): boolean {
    const current = this.workspace.selected();
    return current?.id === plan.id && current.revision === plan.revision;
  }
}
