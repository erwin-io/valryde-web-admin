import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { firstValueFrom, from } from 'rxjs';

import { toApiProblem } from '../../core/api/api-problem';
import { AuthService } from '../../core/auth/auth.service';
import { existingPasswordValidator, newPasswordValidator } from '../../core/auth/password.validators';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';

@Component({
  selector: 'app-admin-profile-dialog',
  imports: [
    ModalForm, ReactiveFormsModule, MatButtonModule, MatFormFieldModule,
    MatIconModule, MatInputModule, MatProgressSpinnerModule,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './admin-profile-dialog.html',
  styleUrl: './admin-profile-dialog.scss',
})
export class AdminProfileDialog {
  private readonly auth = inject(AuthService);
  private readonly ref = inject(MatDialogRef<AdminProfileDialog>);
  private readonly progress = inject(MutationProgress);
  private readonly router = inject(Router);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly openingGeneration = this.auth.sessionGeneration();
  protected readonly user = this.auth.user;
  protected readonly loading = signal(true);
  protected readonly loaded = signal(false);
  protected readonly saving = signal(false);
  protected readonly passwordMode = signal(false);
  protected readonly error = signal('');
  protected readonly saved = signal(false);
  protected readonly name = this.fb.control('', [Validators.required, Validators.maxLength(120)]);
  protected readonly passwords = this.fb.group({
    current: ['', existingPasswordValidator],
    next: ['', newPasswordValidator],
    confirm: ['', Validators.required],
  });

  constructor() {
    void this.load();
  }

  protected async load(): Promise<void> {
    if (!this.auth.isCurrentSession(this.openingGeneration)) {
      this.loaded.set(false);
      this.loading.set(false);
      this.error.set('Your session changed. Close this window and sign in again.');
      return;
    }
    this.loading.set(true);
    this.error.set('');
    try {
      const user = await this.auth.loadProfile();
      this.name.setValue(user.displayName);
      this.loaded.set(true);
    } catch {
      this.error.set('The profile could not be loaded. Please try again.');
    } finally {
      this.loading.set(false);
    }
  }

  protected showPasswordForm(): void {
    this.saved.set(false);
    this.error.set('');
    this.passwords.reset();
    this.passwordMode.set(true);
  }

  protected showProfile(): void {
    this.passwords.reset();
    this.error.set('');
    this.passwordMode.set(false);
  }

  protected close(): void {
    if (!this.saving()) {
      this.passwords.reset();
      this.ref.close();
    }
  }

  protected async submit(): Promise<void> {
    if (!this.loaded() || this.loading() || this.saving()) return;
    if (!this.auth.isCurrentSession(this.openingGeneration)) {
      this.loaded.set(false);
      this.passwords.reset();
      this.error.set('Your session changed. Close this window and sign in again.');
      return;
    }
    this.saved.set(false);
    this.error.set('');
    if (this.passwordMode()) {
      this.passwords.markAllAsTouched();
      this.passwords.controls.confirm.updateValueAndValidity();
      if (this.passwords.controls.next.value !== this.passwords.controls.confirm.value) {
        this.passwords.controls.confirm.setErrors({ mismatch: true });
      }
      if (this.passwords.invalid) return;
    } else {
      this.name.setValue(this.name.value.trim());
      this.name.markAsTouched();
      if (this.name.invalid) return;
    }
    this.saving.set(true);
    this.ref.disableClose = true;
    try {
      if (this.passwordMode()) {
        const { current, next } = this.passwords.getRawValue();
        await firstValueFrom(this.progress.run(() => from(this.auth.changePassword(current, next)), 'Changing password.'));
        this.passwords.reset();
        this.ref.close();
        await this.router.navigate(['/sign-in'], { queryParams: { reason: 'password-changed' } });
      } else {
        const user = await firstValueFrom(this.progress.run(() => from(this.auth.updateProfile(this.name.value)), 'Saving profile.'));
        this.name.setValue(user.displayName);
        this.name.markAsPristine();
        this.saved.set(true);
      }
    } catch (error) {
      const problem = toApiProblem(error);
      if (this.passwordMode()) {
        this.passwords.controls.current.reset();
        if (problem.code === 'INVALID_CREDENTIALS') {
          this.passwords.controls.current.setErrors({ incorrect: true });
          this.passwords.controls.current.markAsTouched();
        } else {
          this.error.set('The password could not be changed. Please try again.');
        }
      } else {
        this.error.set('The profile could not be saved. Please try again.');
      }
    } finally {
      this.saving.set(false);
      this.ref.disableClose = false;
    }
  }

  protected passwordError(control: FormControl<string>, label: string): string {
    if (control.hasError('incorrect')) return 'The current password is incorrect.';
    if (control.hasError('required')) return `Enter your ${label}.`;
    if (control.hasError('minlength')) return 'Use 8–128 characters.';
    if (control.hasError('maxlength')) return 'Use at most 128 characters.';
    return '';
  }
}
