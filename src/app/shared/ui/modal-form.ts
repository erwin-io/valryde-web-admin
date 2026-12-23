import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';

/** Dialog body/actions shell. Host owns form state and mutation result; call dialogRef.close only on success/cancel. */
@Component({
  selector: 'app-modal-form',
  imports: [MatButtonModule, MatDialogModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ title() }}</h2>
    <form (submit)="onSubmit($event)" [attr.aria-busy]="saving()">
      <mat-dialog-content>
        <fieldset [disabled]="saving()"><ng-content /></fieldset>
        @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" [disabled]="saving()" (click)="cancelled.emit()">Cancel</button>
        <button mat-flat-button type="submit" [disabled]="disabled() || saving()">{{ submitLabel() }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    fieldset { min-width: 0; border: 0; padding: 0; margin: 0; }
    .error { color: var(--vr-error); background: var(--vr-error-bg); border-radius: 8px; padding: 12px; }
  `,
})
export class ModalForm {
  readonly title = input.required<string>();
  readonly submitLabel = input('Save');
  readonly disabled = input(false);
  readonly saving = input(false);
  readonly error = input('');
  readonly save = output();
  readonly cancelled = output();

  protected onSubmit(event: Event): void {
    event.preventDefault();
    if (!this.saving() && !this.disabled()) this.save.emit();
  }
}
