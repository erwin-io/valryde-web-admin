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
    <form novalidate (submit)="onSubmit($event)" [attr.aria-busy]="saving()">
      <mat-dialog-content>
        @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
        <fieldset [disabled]="saving()"><ng-content /></fieldset>
      </mat-dialog-content>
      <mat-dialog-actions align="end">
        <button mat-button type="button" [disabled]="saving()" (click)="cancelled.emit()">Cancel</button>
        <button mat-flat-button type="submit" [disabled]="disabled() || saving()">{{ submitLabel() }}</button>
      </mat-dialog-actions>
    </form>
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); }
    h2[mat-dialog-title] { flex: 0 0 auto; }
    form { display: flex; flex-direction: column; flex: 0 1 auto; min-height: 0; margin: 0; }
    mat-dialog-content { flex: 0 1 auto; min-height: 0; max-height: none; overflow-y: auto; }
    mat-dialog-actions { flex: 0 0 auto; gap: 12px; flex-wrap: wrap; }
    mat-dialog-actions > button + button { margin-left: 0; }
    /* Material focus/ripple and subscript elements can paint beyond their layout box.
       Reserve that space in the intrinsic height rather than hiding real overflow. */
    fieldset { min-width: 0; border: 0; padding: 4px 0 12px; margin: 0; }
    .error { color: var(--vr-error); background: var(--vr-error-bg); border-radius: 8px; padding: 12px; margin: 0 0 12px; }
    @media (max-width: 599px) {
      :host { max-height: calc(100vh - 16px); max-height: calc(100dvh - 16px); }
    }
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
