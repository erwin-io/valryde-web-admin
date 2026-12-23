import { ChangeDetectionStrategy, Component, Injectable, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Observable, ReplaySubject, defer, finalize, share } from 'rxjs';

@Component({
  selector: 'app-mutation-progress-dialog',
  imports: [MatDialogModule, MatProgressSpinnerModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <mat-dialog-content>
      <div role="status" aria-live="polite" class="progress">
        <mat-progress-spinner mode="indeterminate" diameter="44" aria-label="Working" />
        <p>{{ message }}</p>
      </div>
    </mat-dialog-content>
  `,
  styles: `
    .progress { display: grid; justify-items: center; gap: 16px; padding: 16px 24px; text-align: center; }
    p { margin: 0; color: var(--vr-text); }
  `,
})
export class MutationProgressDialog {
  protected readonly message = inject<string>(MAT_DIALOG_DATA);
}

/** Each run is lazy and shared: extra subscribers cannot dispatch a second mutation.
 * Callers guard repeat button clicks with their existing saving state.
 * The operation continues to settlement even if a caller unsubscribes mid-request.
 */
@Injectable({ providedIn: 'root' })
export class MutationProgress {
  private readonly dialog = inject(MatDialog);

  run<T>(action: () => Observable<T>, message = 'Saving changes…'): Observable<T> {
    return defer(() => {
      const ref = this.dialog.open(MutationProgressDialog, {
        data: message, disableClose: true, closeOnNavigation: false, ariaLabel: message,
        autoFocus: 'dialog', restoreFocus: true,
      });
      return defer(action).pipe(finalize(() => ref.close()));
    }).pipe(share({
      connector: () => new ReplaySubject<T>(1),
      resetOnError: false,
      resetOnComplete: false,
      resetOnRefCountZero: false,
    }));
  }
}
