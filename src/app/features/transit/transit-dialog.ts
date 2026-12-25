import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';

export interface TransitDialogData { routeId?: string; planId?: string; directionId?: string }

/** Keep modified-click links usable for direct URLs; ordinary clicks open a modal. */
export function useDialog(event: MouseEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return false;
  event.preventDefault();
  return true;
}

export async function cancelTransitDialog<T>(dialog: MatDialog, ref: MatDialogRef<T, boolean>, dirty: boolean): Promise<void> {
  if (dirty) {
    const discard = await firstValueFrom(dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
      data: { title: 'Discard unsaved changes?', message: 'Your edits have not been saved and will be lost.', confirmLabel: 'Discard changes', destructive: true },
    }).afterClosed());
    if (discard !== true) return;
  }
  ref.close(false);
}
