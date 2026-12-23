import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, output, signal, TemplateRef, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { finalize, timeout } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { PublicUser } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { OperatorEntry } from './directory.models';

@Component({
  selector: 'app-operator-lifecycle',
  imports: [ReactiveFormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, ModalForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: `:host { display:block; min-inline-size:0; max-inline-size:100%; } .operator-action { display:grid; justify-items:end; gap:12px; } p { margin:0; max-inline-size:30rem; overflow-wrap:anywhere; } .editor-fields { display:grid; gap:16px; min-width:0; } .editor-fields mat-form-field { width:100%; min-width:0; }`,
  template: `
    @if (canManage()) {
      <div class="operator-action">
        @if (message()) { <p role="status">{{ message() }}</p> }

        <button mat-stroked-button type="button" (click)="openInvite()">Invite operator</button>
        <ng-template #editor>
          <app-modal-form [title]="target() ? 'Edit operator name' : 'Invite operator'"
            [submitLabel]="target() ? 'Save name' : 'Send invitation'" [saving]="busy()" [error]="problem()"
            (save)="submit()" (cancelled)="close()">
            <div class="editor-fields" [formGroup]="form">
              @if (target(); as entry) {
                <p>Editing {{ entry.email }}. Email, roles and vehicle approvals are unchanged.</p>
              } @else {
                <p>Creates an operator account and requests an invitation email. No vehicle is approved.</p>
                <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Operator email</mat-label>
                  <input matInput type="email" autocomplete="email" maxlength="254" formControlName="email" />
                  <mat-error>Enter a valid email address.</mat-error>
                </mat-form-field>
              }
              <mat-form-field appearance="outline" subscriptSizing="dynamic"><mat-label>Display name</mat-label>
                <input matInput maxlength="120" formControlName="displayName" />
                <mat-error>Enter a display name of 1-120 characters.</mat-error>
              </mat-form-field>
            </div>
          </app-modal-form>
        </ng-template>
      </div>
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
  private readonly editor = viewChild<TemplateRef<unknown>>('editor');
  private readonly progress = inject(MutationProgress);
  private editorRef?: MatDialogRef<unknown>;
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
    this.destroy.onDestroy(() => this.editorRef?.close());
    effect(() => { if (!this.canManage()) this.editorRef?.close(); });
    effect(() => {
      const entry = this.selected();
      if (!entry || untracked(this.busy) || !this.canManage()) return;
      this.target.set(entry);
      this.form.reset({ email: entry.email, displayName: entry.displayName });
      this.message.set('');
      this.problem.set('');
      this.showEditor();
    });
  }

  protected openInvite() {
    this.target.set(null);
    this.message.set('');
    this.problem.set('');
    this.form.reset();
    this.showEditor();
  }

  private showEditor() {
    const template = this.editor();
    if (!template || this.editorRef) return;
    const ref = this.dialog.open(template, { disableClose: true, maxWidth: 'calc(100vw - 2rem)', width: '32rem' });
    this.editorRef = ref;
    ref.afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(() => { this.editorRef = undefined; });

  }

  protected close() {
    this.editorRef?.close();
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

    const operation = () => entry
      ? this.http.patch<{user: PublicUser}>(this.api + '/admin/operators/accounts/' + encodeURIComponent(entry.ownerUserId), { displayName })
      : this.http.post<{user: PublicUser; verificationEmail: 'SUBMITTED' | 'NOT_SUBMITTED'}>(
        this.api + '/admin/operators/invitations', { email, displayName },
      );
    this.progress.run(() => operation().pipe(timeout(8000)), entry ? 'Saving operator…' : 'Sending invitation…').pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false))).subscribe({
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
