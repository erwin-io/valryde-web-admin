import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { fromPhilippineDateTimeInput, toPhilippineDateTimeInput } from './operating-plan.models';

export interface PlanScheduleValue { effectiveStart: string; effectiveEnd: string }

@Component({
  selector: 'app-operating-plan-schedule-dialog',
  imports: [MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, ReactiveFormsModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './operating-plan-schedule-dialog.html',
  styleUrl: './operating-plan-schedule-dialog.scss',
})
export class OperatingPlanScheduleDialog {
  protected readonly data = inject<{ name: string; effectiveStart: string | null; effectiveEnd: string | null }>(MAT_DIALOG_DATA);
  private readonly ref = inject<MatDialogRef<OperatingPlanScheduleDialog, PlanScheduleValue>>(MatDialogRef);
  protected readonly error = signal('');
  protected readonly form = inject(NonNullableFormBuilder).group({
    start: [toPhilippineDateTimeInput(this.data.effectiveStart)],
    end: [toPhilippineDateTimeInput(this.data.effectiveEnd)],
  });
  protected confirm(): void {
    const value = this.form.getRawValue();
    const effectiveStart = fromPhilippineDateTimeInput(value.start);
    const effectiveEnd = fromPhilippineDateTimeInput(value.end);
    if (!effectiveStart || !effectiveEnd || effectiveStart >= effectiveEnd) {
      this.error.set('Enter a valid start and end. End must be after start.');
      return;
    }
    this.ref.close({ effectiveStart, effectiveEnd });
  }
}
