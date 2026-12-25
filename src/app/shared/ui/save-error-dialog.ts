import { ChangeDetectionStrategy, Component, DestroyRef, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { FeedbackIcon } from './feedback-alert';
import { ApiProblem } from '../../core/api/api-problem';

export interface SaveErrorDialogData {
  title: string;
  message: string;
  requestId?: string;
}

/** Failed mutations need acknowledgement, not a second confirmation or retry. */
@Component({
  selector: 'app-save-error-dialog',
  imports: [MatButtonModule, MatDialogModule, FeedbackIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title><span class="heading">
      <span class="danger-icon"><app-feedback-icon /></span>
      <span>{{ data.title }}</span>
    </span></h2>
    <mat-dialog-content>
      <p>{{ data.message }}</p>
      <p class="help">Your edits remain in the editor. Correct the issue before trying to save again.</p>
      @if (data.requestId) { <p class="request-id">Request ID: <code>{{ data.requestId }}</code></p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-flat-button type="button" mat-dialog-close cdkFocusInitial>Back to editing</button>
    </mat-dialog-actions>
  `,
  styles: `
    .heading { display: flex; align-items: center; gap: 12px; }
    .danger-icon { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 40px;
      width: 40px; height: 40px; border-radius: 50%; color: var(--vr-error); background: var(--vr-error-bg); }
    mat-dialog-content { overflow-wrap: anywhere; }
    p { margin: 0 0 12px; color: var(--vr-text); }
    .help, .request-id { color: var(--vr-text-secondary); font: var(--mat-sys-body-small); }
    .request-id { margin-bottom: 0; }
  `,
})
export class SaveErrorDialog {
  protected readonly data = inject<SaveErrorDialogData>(MAT_DIALOG_DATA);
}

/** Let the mutation-progress dialog's finalize handler close before opening
 * the error dialog. Avoid opening it for a destroyed/reused editor. */
export function openSaveError(
  dialog: MatDialog, destroy: DestroyRef, problem: ApiProblem, title: string, isCurrent = () => true,
): void {
  queueMicrotask(() => {
    if (destroy.destroyed || !isCurrent()) return;
    dialog.open<SaveErrorDialog, SaveErrorDialogData>(SaveErrorDialog, {
      data: { title, message: problem.message, requestId: problem.requestId },
      role: 'alertdialog', width: '480px', maxWidth: 'calc(100vw - 32px)', restoreFocus: true,
    });
  });
}
