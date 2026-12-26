import { BreakpointObserver } from '@angular/cdk/layout';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BehaviorSubject, of, Subject } from 'rxjs';

import { AuthService } from '../core/auth/auth.service';
import { AdminProfileDialog } from '../features/auth/admin-profile-dialog';
import { ConfirmDialog } from '../shared/ui/confirm-dialog';
import { MutationProgress } from '../shared/ui/mutation-progress';
import { user } from '../../testing/fixtures';
import { AppShell } from './app-shell';

@Component({ template: 'Page content' })
class TestPage {}

describe('AppShell navigation', () => {
  const breakpoint = new BehaviorSubject({ matches: false, breakpoints: {} });
  const logout = vi.fn().mockResolvedValue(undefined);
  const open = vi.fn();
  const currentUser = signal(user());

  beforeEach(() => {
    breakpoint.next({ matches: false, breakpoints: {} });
    currentUser.set(user());
    logout.mockClear();
    open.mockReset();
    TestBed.configureTestingModule({
      providers: [
        { provide: BreakpointObserver, useValue: { observe: () => breakpoint } },
        { provide: AuthService, useValue: { user: currentUser, logout } },
        { provide: MatDialog, useValue: { open } },
        { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } },
        provideRouter([{ path: 'sign-in', component: TestPage }, { path: '', component: AppShell, children: [
          { path: 'tracking', component: TestPage },
          { path: 'tracking/deviations', component: TestPage },
          { path: 'transit/directions/:id/geometry', component: TestPage },
        ] }]),
      ],
    });
  });

  async function requestSignOut(harness: RouterTestingHarness) {
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button.user-button')!.click();
    harness.detectChanges();
    const signOut = Array.from(document.querySelectorAll<HTMLButtonElement>('button[mat-menu-item]'))
      .find((button) => button.textContent?.includes('Sign out'))!;
    signOut.click();
    harness.detectChanges();
  }

  it('renders the owner brand mark without changing the dashboard link', async () => {
    const harness = await RouterTestingHarness.create('/tracking');
    const brand = harness.routeNativeElement!.querySelector('a.brand')!;
    expect(brand.getAttribute('href')).toBe('/dashboard');
    expect(brand.querySelector('img')?.getAttribute('src')).toBe('branding/valryde-mark.webp');
    expect(brand.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(brand.textContent?.replace(/\s+/g, ' ').trim()).toBe('Valryde Admin');
  });

  it('confirms sign out with Yes or Cancel and stays signed in on cancel', async () => {
    open.mockReturnValue({ afterClosed: () => of(false) });
    const harness = await RouterTestingHarness.create('/tracking');
    await requestSignOut(harness);
    expect(open).toHaveBeenCalledWith(ConfirmDialog, expect.objectContaining({ data: expect.objectContaining({ confirmLabel: 'Yes' }) }));
    expect(logout).not.toHaveBeenCalled();
    expect(currentUser()).toBeTruthy();
    expect(harness.routeNativeElement!.querySelector('a[aria-current="page"]')?.getAttribute('href')).toBe('/tracking');
  });

  it('performs existing sign out once after confirmation', async () => {
    const closed = new Subject<boolean>();
    open.mockReturnValue({ afterClosed: () => closed });
    const harness = await RouterTestingHarness.create('/tracking');
    await requestSignOut(harness);
    expect(logout).not.toHaveBeenCalled();
    closed.next(true);
    closed.next(true);
    await harness.fixture.whenStable();
    expect(logout).toHaveBeenCalledTimes(1);
    expect(harness.routeNativeElement!.querySelector('app-shell')).toBeNull();
  });

  it('marks only one actual menu link and switches on navigation', async () => {
    const harness = await RouterTestingHarness.create('/tracking/deviations');
    const active = () => Array.from(harness.routeNativeElement!.querySelectorAll('a[aria-current="page"]'))
      .map((link) => link.getAttribute('href'));
    expect(active()).toEqual(['/tracking/deviations']);
    await harness.navigateByUrl('/tracking?status=ACTIVE');
    expect(active()).toEqual(['/tracking']);
    await harness.navigateByUrl('/transit/directions/42/geometry');
    expect(active()).toEqual(['/transit/routes']);
  });

  it('collapses to an accessible rail and automatically closes the mobile drawer', async () => {
    const harness = await RouterTestingHarness.create('/tracking');
    const root = () => harness.routeNativeElement!;
    const toggle = () => root().querySelector<HTMLButtonElement>('button[aria-controls="app-navigation"]')!;
    toggle().click();
    harness.detectChanges();
    expect(root().querySelector('mat-sidenav')?.classList.contains('rail')).toBe(true);
    expect(root().querySelector('a[href="/tracking"]')?.getAttribute('aria-label')).toBe('Live tracking map');
    breakpoint.next({ matches: true, breakpoints: {} });
    harness.detectChanges();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    toggle().click();
    harness.detectChanges();
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    await harness.navigateByUrl('/tracking/deviations');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });
  it('opens the self-profile modal from the account menu', async () => {
    const harness = await RouterTestingHarness.create('/tracking');
    harness.routeNativeElement!.querySelector<HTMLButtonElement>('button.user-button')!.click();
    harness.detectChanges();
    const profile = Array.from(document.querySelectorAll<HTMLButtonElement>('button[mat-menu-item]'))
      .find((button) => button.textContent?.includes('My profile'))!;
    profile.click();
    expect(open).toHaveBeenCalledWith(AdminProfileDialog, expect.objectContaining({ width: '480px' }));
  });
});
