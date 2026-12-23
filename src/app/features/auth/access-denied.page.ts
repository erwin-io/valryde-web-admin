import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { Router } from '@angular/router';
import { firstValueFrom, from } from 'rxjs';

import { AuthService } from '../../core/auth/auth.service';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';

/** Shown when a signed-in session lacks the ADMIN role. Reveals nothing about protected data. */
@Component({
  selector: 'app-access-denied-page',
  imports: [MatButtonModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <main class="auth-layout">
      <section class="auth-panel" aria-labelledby="denied-title" aria-describedby="denied-description">
        <div class="brand">
          <div class="brand-mark" aria-hidden="true"><mat-icon>directions_bus</mat-icon></div>
          <strong>Valryde <span>Admin</span></strong>
        </div>
        <h1 id="denied-title">Access denied</h1>
        <p class="hint" id="denied-description">
          Valryde Admin is available to Administrator accounts only. Sign in with an
          Administrator account, or contact the system owner if you need access.
        </p>
        <div class="actions">
          <button mat-flat-button class="primary-action" type="button" [disabled]="signingOut()" (click)="signInAgain()">
            Sign in with another account
          </button>
        </div>
      </section>
    </main>
  `,
  styleUrl: './auth-pages.scss',
})
export class AccessDeniedPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  protected readonly signingOut = signal(false);

  protected async signInAgain(): Promise<void> {
    if (this.signingOut()) return;
    this.signingOut.set(true);
    try {
      const confirmed = await firstValueFrom(this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
        data: { title: 'Sign out?', message: 'You will need to sign in again to continue.', confirmLabel: 'Yes' },
        autoFocus: 'first-tabbable',
      }).afterClosed());
      if (confirmed !== true) return;
      await firstValueFrom(this.progress.run(() => from(this.auth.logout()), 'Signing out.'));
      await this.router.navigateByUrl('/sign-in');
    } finally {
      this.signingOut.set(false);
    }
  }
}
