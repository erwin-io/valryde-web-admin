import { BreakpointObserver } from '@angular/cdk/layout';
import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatMenuModule } from '@angular/material/menu';
import { MatSidenavModule } from '@angular/material/sidenav';
import { MatToolbarModule } from '@angular/material/toolbar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, firstValueFrom, from, map, tap } from 'rxjs';

import { AuthService } from '../core/auth/auth.service';
import { AdminProfileDialog } from '../features/auth/admin-profile-dialog';
import { ConfirmDialog, ConfirmDialogData } from '../shared/ui/confirm-dialog';
import { MutationProgress } from '../shared/ui/mutation-progress';
import { activeNavigation, NAVIGATION } from './navigation';

export const COMPACT_QUERY = '(max-width: 959.98px)';

/** Sticky toolbar, persistent collapsible drawer on desktop, overlay drawer below 960 px. */
@Component({
  selector: 'app-shell',
  imports: [
    MatButtonModule,
    MatIconModule,
    MatListModule,
    MatMenuModule,
    MatSidenavModule,
    MatToolbarModule,
    MatTooltipModule,
    RouterLink,
    RouterOutlet,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app-shell.html',
  styleUrl: './app-shell.scss',
})
export class AppShell {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private signingOut = false;

  protected readonly navigation = NAVIGATION;
  protected readonly user = this.auth.user;
  protected readonly compact = toSignal(
    inject(BreakpointObserver).observe(COMPACT_QUERY).pipe(map((state) => state.matches)),
    { initialValue: false },
  );
  protected readonly collapsed = signal(false);
  protected readonly overlayOpen = signal(false);
  protected readonly rail = computed(() => !this.compact() && this.collapsed());
  private readonly routeUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      tap(() => this.navigated()),
      map((event) => event.urlAfterRedirects),
    ),
    { initialValue: this.router.url },
  );
  protected readonly currentItem = computed(() => activeNavigation(this.routeUrl()));
  protected readonly currentGroup = computed(() => {
    const item = this.currentItem();
    return item && this.navigation.find((group) => group.items.includes(item))?.label;
  });
  protected readonly toggleLabel = computed(() =>
    this.compact()
      ? this.overlayOpen() ? 'Close navigation' : 'Open navigation'
      : this.rail() ? 'Expand navigation' : 'Collapse navigation',
  );
  protected readonly initials = computed(() =>
    (this.user()?.displayName || '?').trim().split(/\s+/).slice(0, 2).map((name) => name[0]).join('').toUpperCase(),
  );

  constructor() {
    // A mobile drawer must not reopen unexpectedly after a desktop resize.
    effect(() => {
      if (!this.compact()) this.overlayOpen.set(false);
    });
  }

  protected toggleNavigation(): void {
    if (this.compact()) this.overlayOpen.update((open) => !open);
    else this.collapsed.update((collapsed) => !collapsed);
  }

  protected navigated(): void {
    if (this.compact()) this.overlayOpen.set(false);
  }

  protected openProfile(): void {
    if (this.signingOut || !this.user()) return;
    this.dialog.open(AdminProfileDialog, { width: '480px', maxWidth: 'calc(100vw - 24px)', autoFocus: 'dialog', restoreFocus: true });
  }

  protected async signOut(): Promise<void> {
    if (this.signingOut) return;
    this.signingOut = true;
    try {
      const confirmed = await firstValueFrom(this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
        data: { title: 'Sign out?', message: 'You will need to sign in again to continue.', confirmLabel: 'Yes' },
        autoFocus: 'first-tabbable',
      }).afterClosed());
      if (confirmed !== true) return;
      await firstValueFrom(this.progress.run(() => from(this.auth.logout()), 'Signing out.'));
      await this.router.navigateByUrl('/sign-in');
    } finally {
      this.signingOut = false;
    }
  }
}
