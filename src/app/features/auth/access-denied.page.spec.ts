import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router, provideRouter } from '@angular/router';
import { Observable, of, Subject } from 'rxjs';

import { AuthService } from '../../core/auth/auth.service';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { AccessDeniedPage } from './access-denied.page';

describe('AccessDeniedPage', () => {
  async function setup(confirmation: Observable<boolean | undefined>) {
    const logout = vi.fn().mockResolvedValue(undefined);
    const open = vi.fn(() => ({ afterClosed: () => confirmation }));
    const progress = vi.fn((action: () => Observable<unknown>, message: string) => { expect(message).toBe('Signing out.'); return action(); });
    TestBed.configureTestingModule({
      imports: [AccessDeniedPage],
      providers: [provideRouter([]), { provide: AuthService, useValue: { logout } }, { provide: MatDialog, useValue: { open } }, { provide: MutationProgress, useValue: { run: progress } }],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AccessDeniedPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('h1')?.textContent).toContain('Access denied');
    expect(page.querySelector('.brand img')?.getAttribute('src')).toBe('branding/valryde-mark.webp');
    expect(page.querySelector('.brand img')?.getAttribute('alt')).toBe('');
    expect(page.querySelector('.brand')?.textContent).toContain('Valryde Admin');
    expect(page.querySelector('#denied-description')?.textContent).toContain('Administrator accounts only');
    const button = page.querySelector<HTMLButtonElement>('.primary-action')!;
    return { fixture, logout, navigate, open, progress, button };
  }

  it('explains administrator-only access and signs out exactly once after Yes', async () => {
    const confirmed = new Subject<boolean>();
    const { fixture, logout, navigate, open, progress, button } = await setup(confirmed);
    button.click(); button.click();
    expect(open).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledWith(ConfirmDialog, expect.objectContaining({ autoFocus: 'first-tabbable', data: expect.objectContaining({ confirmLabel: 'Yes' }) }));
    expect(logout).not.toHaveBeenCalled();
    confirmed.next(true); confirmed.next(true);
    await fixture.whenStable();
    expect(logout).toHaveBeenCalledOnce();
    expect(progress).toHaveBeenCalledExactlyOnceWith(expect.any(Function), 'Signing out.');
    expect(navigate).toHaveBeenCalledWith('/sign-in');
  });

  it.each([false, undefined])('leaves the protected session unchanged when confirmation is %s', async (answer) => {
    const { fixture, logout, navigate, progress, button } = await setup(of(answer));
    button.click(); await fixture.whenStable();
    expect(logout).not.toHaveBeenCalled();
    expect(progress).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });
});
