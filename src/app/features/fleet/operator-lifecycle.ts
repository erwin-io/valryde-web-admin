import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { EMPTY, finalize, switchMap, timeout } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { PublicUser } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { OperatorEntry } from './directory.models';

@Component({
  selector: 'app-operator-lifecycle',
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (canManage()) {
      <section aria-labelledby="operator-actions-title">
        <h2 id="operator-actions-title">Operator accounts</h2>
        <p>Operators can register themselves. Inviting an operator is optional and does not approve vehicles.</p>
        @if (message()) { <p role="status">{{ message() }}</p> }
        @if (problem()) { <p role="alert">{{ problem() }}</p> }
        @if (!open()) {
          <button mat-stroked-button type="button" (click)="openInvite()">Invite operator</button>
        } @else {
          <form [formGroup]="form" (ngSubmit)="submit()">
            @if (target(); as entry) {
              <p>Editing account for {{ entry.email }}. Email, roles and vehicle approvals are unchanged.</p>
            } @else {
              <mat-form-field appearance="outline"><mat-label>Operator email</mat-label>
                <input matInput type="email" autocomplete="email" maxlength="254" formControlName="email" />
                <mat-error>Enter a valid email address.</mat-error>
              </mat-form-field>
            }
            <mat-form-field appearance="outline"><mat-label>Display name</mat-label>
              <input matInput maxlength="120" formControlName="displayName" />
              <mat-error>Enter a display name of 1–120 characters.</mat-error>
            </mat-form-field>
            <div>
              <button mat-flat-button type="submit" [disabled]="busy()">{{ target() ? 'Save name' : 'Send invitation' }}</button>
              <button mat-button type="button" [disabled]="busy()" (click)="close()">Cancel</button>
            </div>
          </form>
        }
      </section>
    }
  `,
})
export class OperatorLifecycle {
  readonly selected = input<OperatorEntry | null>(null);
  readonly changed = output<void>();
  readonly dismissed = output<void>();
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly auth = inject(AuthService);
  private readonly dialog = inject(MatDialog);
  private readonly destroy = inject(DestroyRef);
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly target = signal<OperatorEntry | null>(null);
  protected readonly message = signal('');
  protected readonly problem = signal('');
  protected readonly canManage = () => this.auth.user()?.roles.includes('ADMIN') === true;
  protected readonly form = inject(FormBuilder).nonNullable.group({
    email: ['', [Validators.required, Validators.email, Validators.maxLength(254)]],
    displayName: ['', [Validators.required, Validators.pattern(/\S/), Validators.maxLength(120)]],
  });

  constructor() {
    effect(() => {
      const entry = this.selected();
      if (!entry || untracked(this.busy)) return;
      this.target.set(entry);
      this.form.reset({ email: entry.email, displayName: entry.displayName });
      this.message.set('');
      this.problem.set('');
      this.open.set(true);
    });
  }

  protected openInvite() {
    this.target.set(null);
    this.message.set('');
    this.problem.set('');
    this.form.reset();
    this.open.set(true);
  }

  protected close() {
    this.open.set(false);
    this.target.set(null);
    this.form.reset();
    this.dismissed.emit();
  }

  protected submit() {
    if (this.busy() || !this.canManage()) return;
    const entry = this.target();
    const displayName = this.form.controls.displayName.value.trim();
    const email = this.form.controls.email.value.trim();
    this.form.controls.displayName.setValue(displayName);
    this.form.controls.email.setValue(email);
    this.form.markAllAsTouched();
    if (this.form.controls.displayName.invalid || (!entry && this.form.controls.email.invalid)) return;
    this.busy.set(true);
    this.problem.set('');
    this.message.set('');
    const operation = entry
      ? this.http.patch<{user: PublicUser}>(this.api + '/admin/operators/accounts/' + encodeURIComponent(entry.ownerUserId), { displayName }).pipe(timeout(8000))
      : this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data: {
        title: 'Invite this operator?', message: 'Create an operator account and request an invitation email to ' + email + '.',
        confirmLabel: 'Send invitation',
      } }).afterClosed().pipe(switchMap(confirmed => confirmed && this.canManage()
        ? this.http.post<{user: PublicUser; verificationEmail: 'SUBMITTED' | 'NOT_SUBMITTED'}>(
          this.api + '/admin/operators/invitations', { email, displayName },
        ) : EMPTY));
    operation.pipe( takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
      next: result => {
        if (!this.canManage()) return;
        this.message.set('verificationEmail' in result
          ? result.verificationEmail === 'SUBMITTED'
            ? 'Operator account created. Invitation email submitted; inbox delivery is not confirmed.'
            : 'Operator account created, but the invitation email could not be submitted. Do not create a duplicate account.'
          : 'Operator display name updated.');
        this.close();
        this.changed.emit();
      },
      error: error => {
        const problem = toApiProblem(error);
        this.problem.set([401, 403].includes(problem.status) ? 'This session cannot manage operator accounts.'
          : problem.status === 409 ? 'An account with this email already exists. Search the directory instead.'
          : problem.status === 404 ? 'This operator account is no longer editable.'
          : 'The operation could not be confirmed. Check the directory before retrying.');
      },
    });
  }
}
