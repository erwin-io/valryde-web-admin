import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormControl, NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { firstValueFrom } from 'rxjs';

import { toApiProblem } from '../../core/api/api-problem';
import { AuthService } from '../../core/auth/auth.service';
import { existingPasswordValidator, newPasswordValidator } from '../../core/auth/password.validators';
import { PublicUser } from '../../core/auth/auth.models';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { AdminUsersService } from './admin-users.service';

@Component({
  selector: 'app-create-administrator-dialog',
  imports: [ModalForm, ReactiveFormsModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './create-administrator-dialog.html',
  styleUrl: './create-administrator-dialog.scss',
})
export class CreateAdministratorDialog {
  private readonly auth = inject(AuthService);
  private readonly dialog = inject(MatDialog);
  private readonly ref = inject(MatDialogRef<CreateAdministratorDialog, PublicUser>);
  private readonly progress = inject(MutationProgress);
  private readonly service = inject(AdminUsersService);
  private readonly generation = this.auth.sessionGeneration();
  private readonly fb = inject(NonNullableFormBuilder);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly form = this.fb.group({
    displayName: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254), Validators.pattern(/^[^\s@]+@[^\s@]+\.[^\s@]+$/)]],
    password: ['', newPasswordValidator],
    confirm: ['', Validators.required],
    currentPassword: ['', existingPasswordValidator],
  });

  protected close(): void {
    if (this.saving()) return;
    this.clearSecrets();
    this.ref.close();
  }

  private clearSecrets(): void {
    this.form.controls.password.reset();
    this.form.controls.confirm.reset();
    this.form.controls.currentPassword.reset();
  }

  protected async submit(): Promise<void> {
    if (this.saving()) return;
    this.error.set('');
    if (!this.auth.isCurrentSession(this.generation) || !this.auth.user()?.roles.includes('ADMIN')) {
      this.clearSecrets();
      this.error.set('Your session changed. Close this window and sign in again.');
      return;
    }
    this.form.controls.displayName.setValue(this.form.controls.displayName.value.trim());
    this.form.controls.email.setValue(this.form.controls.email.value.trim().toLowerCase());
    this.form.controls.confirm.updateValueAndValidity();
    if (this.form.controls.password.value !== this.form.controls.confirm.value) {
      this.form.controls.confirm.setErrors({ mismatch: true });
    }
    this.form.markAllAsTouched();
    if (this.form.invalid) return;

    const { displayName, email, password, currentPassword } = this.form.getRawValue();
    this.saving.set(true);
    this.ref.disableClose = true;
    try {
      const data: ConfirmDialogData = {
        title: 'Create administrator?',
        message: `${displayName} (${email}) will have administrator access immediately, with email marked verified without a verification message. Only create accounts for trusted administrators.`,
        confirmLabel: 'Create administrator',
      };
      const confirmed = await firstValueFrom(this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data }).afterClosed());
      if (!confirmed) return;
      if (!this.auth.isCurrentSession(this.generation) || !this.auth.user()?.roles.includes('ADMIN')) {
        this.clearSecrets();
        this.error.set('Your session changed. Close this window and sign in again.');
        return;
      }
      const user = await firstValueFrom(this.progress.run(() => this.service.createAdministrator({ displayName, email, password, currentPassword }), 'Creating administrator…'));
      this.clearSecrets();
      this.ref.close(user);
    } catch (error) {
      const problem = toApiProblem(error);
      this.form.controls.currentPassword.reset();
      if (problem.code === 'INVALID_CREDENTIALS') {
        this.form.controls.currentPassword.setErrors({ incorrect: true });
        this.form.controls.currentPassword.markAsTouched();
      } else if (problem.status === 409) {
        this.form.controls.email.setErrors({ duplicate: true });
        this.form.controls.email.markAsTouched();
      } else {
        this.error.set(problem.status === 429 ? 'Too many attempts. Please wait before trying again.' : 'The administrator could not be created. Please try again.');
      }
    } finally {
      this.saving.set(false);
      this.ref.disableClose = false;
    }
  }

  protected passwordError(control: FormControl<string>): string {
    if (control.hasError('incorrect')) return 'Your current password is incorrect.';
    if (control.hasError('required')) return 'Enter a password.';
    if (control.hasError('minlength')) return 'Use 8–128 characters.';
    if (control.hasError('maxlength')) return 'Use at most 128 characters.';
    return '';
  }
}
