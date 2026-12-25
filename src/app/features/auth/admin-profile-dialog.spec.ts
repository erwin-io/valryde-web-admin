import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogRef } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { Observable } from 'rxjs';
import { user } from '../../../testing/fixtures';
import { AuthService } from '../../core/auth/auth.service';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { AdminProfileDialog } from './admin-profile-dialog';

describe('AdminProfileDialog', () => {
  let fixture: ComponentFixture<AdminProfileDialog>;
  const current = signal(user());
  const loadProfile = vi.fn();
  const updateProfile = vi.fn();
  const changePassword = vi.fn();
  const isCurrentSession = vi.fn();
  const ref = { close: vi.fn(), disableClose: false };
  const navigate = vi.fn().mockResolvedValue(true);
  const progress = vi.fn(<T>(action: () => Observable<T>) => action());

  beforeEach(async () => {
    current.set(user());
    loadProfile.mockReset().mockResolvedValue(user());
    updateProfile.mockReset();
    changePassword.mockReset();
    isCurrentSession.mockReset().mockReturnValue(true);
    ref.close.mockClear();
    navigate.mockClear();
    progress.mockClear();
    await TestBed.configureTestingModule({
      imports: [AdminProfileDialog],
      providers: [
        { provide: AuthService, useValue: { user: current, loadProfile, updateProfile, changePassword, sessionGeneration: () => 1, isCurrentSession } },
        { provide: MutationProgress, useValue: { run: progress } },
        { provide: MatDialogRef, useValue: ref },
        { provide: Router, useValue: { navigate } },
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AdminProfileDialog);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  function button(label: string): HTMLButtonElement {
    return Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find((b) => b.textContent?.trim().includes(label))!;
  }
  function fill(selector: string, value: string): void {
    const field = fixture.nativeElement.querySelector(selector) as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    fixture.detectChanges();
  }
  async function submit(): Promise<void> {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
    await fixture.whenStable();
    // MutationProgress uses a Promise-backed Observable; wait for settlement rather than
    // assuming jsdom's Angular stability tracks an already scheduled Promise continuation.
    await vi.waitFor(() => {
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('form').getAttribute('aria-busy')).toBe('false');
    });
    fixture.detectChanges();
  }

  it('shows verified read-only email and the explicit unavailable email action', () => {
    expect(loadProfile).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).toContain('admin@example.test');
    expect(button('Change email').disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('current-credential verification');
  });

  it('trims and saves a display name, waits for server response, and updates the form', async () => {
    updateProfile.mockImplementation(async (displayName: string) => {
      const changed = user({ displayName });
      current.set(changed);
      return changed;
    });
    fill('input[autocomplete="name"]', '  Updated Admin  ');
    await submit();
    expect(updateProfile).toHaveBeenCalledWith('Updated Admin');
    expect(progress).toHaveBeenCalledTimes(1);
    expect(fixture.nativeElement.textContent).toContain('Profile saved.');
  });

  it('does not submit mismatched new passwords; shows field-specific feedback', async () => {
    button('Change password').click();
    fixture.detectChanges();
    fill('input[formControlName="current"]', 'current-password');
    fill('input[formControlName="next"]', 'new-password-long');
    fill('input[formControlName="confirm"]', 'different-password');
    await submit();
    expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Passwords do not match.');
  });

  it('shows incorrect-current error beside the field, retaining session', async () => {
    changePassword.mockRejectedValue(new HttpErrorResponse({ status: 401, error: { error: { code: 'INVALID_CREDENTIALS' } } }));
    button('Change password').click();
    fixture.detectChanges();
    fill('input[formControlName="current"]', 'wrong-password');
    fill('input[formControlName="next"]', 'new-password-long');
    fill('input[formControlName="confirm"]', 'new-password-long');
    await submit();
    expect(changePassword).toHaveBeenCalledWith('wrong-password', 'new-password-long');
    expect(fixture.nativeElement.textContent).toContain('The current password is incorrect.');
    expect(ref.close).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('rejects seven characters and accepts an eight-character new password with a short current credential', async () => {
    changePassword.mockResolvedValue(undefined);
    button('Change password').click();
    fixture.detectChanges();
    fill('input[formControlName="current"]', '7');
    fill('input[formControlName="next"]', '1234567');
    fill('input[formControlName="confirm"]', '1234567');
    await submit();
    expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Use 8–128 characters.');
    fill('input[formControlName="next"]', '12345678');
    fill('input[formControlName="confirm"]', '12345678');
    await submit();
    expect(changePassword).toHaveBeenCalledWith('7', '12345678');
  });

  it.each([7, 129])('rejects %i Unicode code points in a matched new password', async count => {
    button('Change password').click(); fixture.detectChanges();
    const password = '😀'.repeat(count);
    fill('input[formControlName="current"]', '7');
    fill('input[formControlName="next"]', password);
    fill('input[formControlName="confirm"]', password);
    await submit(); expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(count === 7 ? 'Use 8–128 characters.' : 'Use at most 128 characters.');
  });

  it.each([8, 128])('accepts %i Unicode code points and forwards them exactly', async count => {
    changePassword.mockResolvedValue(undefined);
    button('Change password').click(); fixture.detectChanges();
    const password = '😀'.repeat(count), proof = '😀'.repeat(128);
    fill('input[formControlName="current"]', proof);
    fill('input[formControlName="next"]', password);
    fill('input[formControlName="confirm"]', password);
    await submit(); expect(changePassword).toHaveBeenCalledWith(proof, password);
  });

  it('rejects current proof over 128 Unicode code points', async () => {
    button('Change password').click(); fixture.detectChanges();
    fill('input[formControlName="current"]', '😀'.repeat(129));
    fill('input[formControlName="next"]', '12345678');
    fill('input[formControlName="confirm"]', '12345678');
    await submit(); expect(changePassword).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Use at most 128 characters.');
  });

  it('closes and returns to sign-in after successful password change', async () => {
    changePassword.mockResolvedValue(undefined);
    button('Change password').click();
    fixture.detectChanges();
    fill('input[formControlName="current"]', 'current-password');
    fill('input[formControlName="next"]', 'new-password-long');
    fill('input[formControlName="confirm"]', 'new-password-long');
    await submit();
    expect(ref.close).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(['/sign-in'], { queryParams: { reason: 'password-changed' } });
  });

  it('does not mutate the account if the dialog outlives its original session', async () => {
    isCurrentSession.mockReturnValue(false);
    fill('input[autocomplete="name"]', 'Old dialog name');
    await submit();
    expect(updateProfile).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Your session changed');
  });
});
