import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, TemplateRef, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { EMPTY, finalize, of, switchMap } from 'rxjs';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { FleetGroup, Jeepney, JEEPNEY_STATUS, GROUP_STATUS } from './fleet.models';

type Mode = 'create-jeepney' | 'edit-jeepney' | 'create-group' | 'edit-group' | 'assign-driver' | 'group-members';
interface Mutation { method: 'POST' | 'PATCH' | 'DELETE'; path: string; body?: Record<string, string | null> }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const color = /^#[0-9a-f]{6}$/i;
const bounded = (value: string, max: number) => value.trim().length > 0 && value.length <= max;

/** Admin fleet mutations use the existing server-authorized contracts. No route changes. */
@Component({
  selector: 'app-fleet-management',
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, RouterLink, ModalForm],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button mat-flat-button type="button" (click)="open()" [disabled]="opened()">{{ title() }}</button>
    @if (notice()) { <p role="status">{{ notice() }}</p> }
    <ng-template #editor>
      <app-modal-form [title]="title()" [disabled]="!request()" [saving]="busy()" [error]="problem()"
        (save)="submit()" (cancelled)="close()">
        <div class="fields">
          @if (mode() === 'create-jeepney' || mode() === 'create-group') {
            <mat-form-field appearance="outline"><mat-label>Operator record ID {{ mode() === 'create-jeepney' ? '(optional)' : '' }}</mat-label>
              <input matInput name="operatorId" [(ngModel)]="operatorId" [required]="mode() === 'create-group'" />
            </mat-form-field>
            <a routerLink="/fleet/operators" target="_blank">Find operator record ID</a>
          }
          @if (mode() === 'create-jeepney') {
            <mat-form-field appearance="outline"><mat-label>Plate number</mat-label><input matInput name="plateNo" [(ngModel)]="plateNo" required maxlength="32" /></mat-form-field>
          }
          @if (mode() === 'create-jeepney' || mode() === 'edit-jeepney') {
            <mat-form-field appearance="outline"><mat-label>Color hex</mat-label><input matInput name="colorHex" [(ngModel)]="colorHex" required maxlength="7" placeholder="#006644" /></mat-form-field>
          }
          @if (mode() === 'create-group' || mode() === 'edit-group') {
            <mat-form-field appearance="outline"><mat-label>Group name</mat-label><input matInput name="name" [(ngModel)]="name" required maxlength="120" /></mat-form-field>
          }
          @if (mode().startsWith('create-') || mode().startsWith('edit-')) {
            <mat-form-field appearance="outline"><mat-label>Description</mat-label><textarea matInput name="description" [(ngModel)]="description" maxlength="1000"></textarea></mat-form-field>
          }
          @if (mode() === 'edit-jeepney' || mode() === 'edit-group') {
            <mat-form-field appearance="outline"><mat-label>Status</mat-label><mat-select name="status" [(ngModel)]="status" required>
              @for (item of (mode() === 'edit-jeepney' ? jeepneyStatuses : groupStatuses); track item[0]) {
                <mat-option [value]="item[0]">{{ item[1].label }}</mat-option>
              }
            </mat-select></mat-form-field>
          }
          @if (mode() === 'assign-driver' || mode() === 'group-members') {
            @if (mode() === 'assign-driver' && !jeepney()?.operatorId) {
              <p role="status">This jeepney must belong to an operator before a driver can be assigned.</p>
            } @else {
              <mat-form-field appearance="outline"><mat-label>Action</mat-label><mat-select name="operation" [(ngModel)]="operation">
                <mat-option value="add">{{ mode() === 'assign-driver' ? 'Assign / replace driver' : 'Add member' }}</mat-option>
                <mat-option value="remove">{{ mode() === 'assign-driver' ? 'Unassign active driver' : 'Remove member' }}</mat-option>
              </mat-select></mat-form-field>
              @if (mode() === 'group-members') {
                <mat-form-field appearance="outline"><mat-label>Member type</mat-label><mat-select name="memberType" [(ngModel)]="memberType"><mat-option value="drivers">Driver</mat-option><mat-option value="jeepneys">Jeepney</mat-option></mat-select></mat-form-field>
              }
              @if (mode() === 'group-members' || operation === 'add') {
                <mat-form-field appearance="outline"><mat-label>Business record ID</mat-label><input matInput name="memberId" [(ngModel)]="memberId" required /></mat-form-field>
                <a [routerLink]="memberType === 'jeepneys' && mode() === 'group-members' ? '/fleet/jeepneys' : '/fleet/drivers'" target="_blank">Find record ID</a>
              }
              <p>{{ mode() === 'assign-driver' ? 'Assignment replaces existing assignments for this jeepney and driver. Both must belong to the same operator.' : 'Membership must belong to the group operator; the API will reject conflicting inherited routes.' }}</p>
            }
          }
        </div>
      </app-modal-form>
    </ng-template>
  `,
  styles: `.fields { display:grid; gap:12px; min-width:0; } mat-form-field { width:100%; } p { margin:0; } :host { display:inline-block; }`,
})
export class FleetManagement {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly destroy = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private readonly editor = viewChild.required<TemplateRef<unknown>>('editor');
  private dialogRef?: MatDialogRef<unknown>;
  readonly mode = input.required<Mode>();
  readonly jeepney = input<Jeepney>();
  readonly group = input<FleetGroup>();
  readonly saved = output<void>();
  protected readonly opened = signal(false);
  protected readonly busy = signal(false);
  protected readonly problem = signal('');
  protected readonly notice = signal('');
  protected readonly jeepneyStatuses = Object.entries(JEEPNEY_STATUS);
  protected readonly groupStatuses = Object.entries(GROUP_STATUS);
  protected operatorId = '';
  protected plateNo = '';
  protected colorHex = '#006644';
  protected name = '';
  protected description = '';
  protected status = '';
  protected memberId = '';
  protected memberType = 'drivers';
  protected operation = 'add';

  protected title(): string {
    return { 'create-jeepney': 'Create jeepney', 'edit-jeepney': 'Edit registration', 'create-group': 'Create fleet group',
      'edit-group': 'Edit fleet group', 'assign-driver': 'Manage driver assignment', 'group-members': 'Manage membership' }[this.mode()];
  }
  protected open(): void {
    if (this.opened()) return;
    const j = this.jeepney(), g = this.group();
    this.operatorId = ''; this.plateNo = ''; this.colorHex = j?.colorHex ?? '#006644';
    this.name = g?.name ?? ''; this.description = j?.description ?? g?.description ?? '';
    this.status = j?.status ?? g?.status ?? ''; this.memberId = ''; this.memberType = 'drivers'; this.operation = 'add';
    this.problem.set(''); this.notice.set(''); this.opened.set(true);
    this.dialogRef = this.dialog.open(this.editor(), { width: '560px', maxWidth: '95vw', disableClose: true });
    this.dialogRef.afterClosed().pipe(takeUntilDestroyed(this.destroy)).subscribe(() => this.opened.set(false));
  }
  protected close(): void {
    if (this.busy()) return;
    this.dialogRef?.close();
    this.opened.set(false);
  }
  constructor() { this.destroy.onDestroy(() => this.dialogRef?.close()); }
  protected request(): Mutation | null {
    const mode = this.mode(), j = this.jeepney(), g = this.group();
    const operator = this.operatorId.trim(), member = this.memberId.trim();
    const description = this.description.trim();
    if (this.description.length > 1000) return null;
    if (mode === 'create-jeepney') {
      if (!bounded(this.plateNo, 32) || !color.test(this.colorHex) || (operator && !uuid.test(operator))) return null;
      return { method:'POST', path:'/jeepneys', body:{plateNo:this.plateNo.trim(),colorHex:this.colorHex,
        ...(operator ? {operatorId:operator} : {}), ...(description ? {description} : {})} };
    }
    if (mode === 'create-group') {
      if (!uuid.test(operator) || !bounded(this.name,120)) return null;
      return { method:'POST', path:'/fleet-groups', body:{operatorId:operator,name:this.name.trim(),...(description ? {description} : {})} };
    }
    if (mode === 'edit-jeepney' && j) {
      if (!color.test(this.colorHex) || !Object.hasOwn(JEEPNEY_STATUS,this.status)) return null;
      const body: Record<string,string|null> = {};
      if (this.colorHex.toUpperCase() !== j.colorHex.toUpperCase()) body['colorHex'] = this.colorHex;
      if ((description || null) !== j.description) body['description'] = description || null;
      if (this.status !== j.status) body['status'] = this.status;
      return Object.keys(body).length ? { method:'PATCH',path:'/jeepneys/'+encodeURIComponent(j.id),body } : null;
    }
    if (mode === 'edit-group' && g) {
      if (!bounded(this.name,120) || !Object.hasOwn(GROUP_STATUS,this.status)) return null;
      const body: Record<string,string|null> = {};
      if (this.name.trim() !== g.name) body['name'] = this.name.trim();
      if ((description || null) !== g.description) body['description'] = description || null;
      if (this.status !== g.status) body['status'] = this.status;
      return Object.keys(body).length ? {method:'PATCH',path:'/fleet-groups/'+encodeURIComponent(g.id),body} : null;
    }
    if (mode === 'assign-driver' && j?.operatorId) {
      const path='/jeepneys/'+encodeURIComponent(j.id)+'/driver-assignment';
      if (this.operation==='remove') return {method:'DELETE',path};
      return uuid.test(member) ? {method:'POST',path,body:{driverId:member}} : null;
    }
    if (mode === 'group-members' && g && uuid.test(member) && ['drivers','jeepneys'].includes(this.memberType)) {
      const path='/fleet-groups/'+encodeURIComponent(g.id)+'/'+this.memberType;
      return this.operation==='remove' ? {method:'DELETE',path:path+'/'+encodeURIComponent(member)} :
        {method:'POST',path,body:this.memberType==='drivers'?{driverId:member}:{jeepneyId:member}};
    }
    return null;
  }
  protected submit(): void {
    const request = this.request();
    if (!request || this.busy()) return;
    this.busy.set(true); this.notice.set(''); this.problem.set('');
    const removal = request.method === 'DELETE';
    const replacement = this.mode() === 'assign-driver' && request.method === 'POST';
    const statusChange = ['INACTIVE','REJECTED'].includes(request.body?.['status'] ?? '');
    const destructive = removal || replacement || statusChange;
    const target = this.jeepney()?.plateNo ?? this.group()?.name ?? 'selected record';
    const confirmation: ConfirmDialogData = {
      title: removal ? 'Remove assignment or membership?' : replacement ? 'Replace driver assignment?' : 'Confirm status change?',
      message: removal ? 'Remove the selected relationship from ' + target + '?'
        : replacement ? 'Assign this driver to ' + target + '? This replaces existing assignments for this jeepney and driver.'
        : 'Change ' + target + ' to ' + this.status + '? This may affect operations.',
      confirmLabel: removal ? 'Remove' : replacement ? 'Assign driver' : 'Update status', destructive: true,
    };
    const confirm = destructive ? this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data: confirmation }).afterClosed() : of(true);
    confirm.pipe(switchMap(accepted => accepted ? this.progress.run(() =>
      this.http.request(request.method, this.api+request.path, {body:request.body}), 'Saving fleet changes…') : EMPTY))
      .pipe(takeUntilDestroyed(this.destroy), finalize(()=>this.busy.set(false))).subscribe({
        next:()=>{this.dialogRef?.close();this.opened.set(false);this.notice.set('Saved. Refreshing server records.');this.saved.emit();},
        error:(error:unknown)=>{const p=toApiProblem(error);this.problem.set(p.status===409 ? 'Conflict: '+p.message : p.message);},
      });
  }
}
