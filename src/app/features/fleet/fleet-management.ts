import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { finalize } from 'rxjs';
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
  imports: [FormsModule, MatButtonModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="management">
      @if (!opened()) {
        <button mat-stroked-button type="button" (click)="open()">{{ title() }}</button>
      } @else {
        <h3>{{ title() }}</h3>
        <form (ngSubmit)="submit()" #form="ngForm">
          @if (mode() === 'create-jeepney' || mode() === 'create-group') {
            <label>Operator record ID {{ mode() === 'create-jeepney' ? '(optional)' : '' }}
              <input name="operatorId" [(ngModel)]="operatorId" [required]="mode() === 'create-group'" />
            </label>
            <a routerLink="/fleet/operators">Find operator record ID</a>
          }
          @if (mode() === 'create-jeepney') {
            <label>Plate number <input name="plateNo" [(ngModel)]="plateNo" required maxlength="32" /></label>
          }
          @if (mode() === 'create-jeepney' || mode() === 'edit-jeepney') {
            <label>Color hex <input name="colorHex" [(ngModel)]="colorHex" required maxlength="7" placeholder="#006644" /></label>
          }
          @if (mode() === 'create-group' || mode() === 'edit-group') {
            <label>Group name <input name="name" [(ngModel)]="name" required maxlength="120" /></label>
          }
          @if (mode().startsWith('create-') || mode().startsWith('edit-')) {
            <label>Description <textarea name="description" [(ngModel)]="description" maxlength="1000"></textarea></label>
          }
          @if (mode() === 'edit-jeepney' || mode() === 'edit-group') {
            <label>Status <select name="status" [(ngModel)]="status" required>
              @for (item of (mode() === 'edit-jeepney' ? jeepneyStatuses : groupStatuses); track item[0]) {
                <option [value]="item[0]">{{ item[1].label }}</option>
              }
            </select></label>
          }
          @if (mode() === 'assign-driver' || mode() === 'group-members') {
            @if (mode() === 'assign-driver' && !jeepney()?.operatorId) {
              <p role="status">This jeepney must belong to an operator before a driver can be assigned.</p>
            } @else {
              <label>Action <select name="operation" [(ngModel)]="operation">
                <option value="add">{{ mode() === 'assign-driver' ? 'Assign / replace driver' : 'Add member' }}</option>
                <option value="remove">{{ mode() === 'assign-driver' ? 'Unassign active driver' : 'Remove member' }}</option>
              </select></label>
              @if (mode() === 'group-members') {
                <label>Member type <select name="memberType" [(ngModel)]="memberType"><option value="drivers">Driver</option><option value="jeepneys">Jeepney</option></select></label>
              }
              @if (mode() === 'group-members' || operation === 'add') {
                <label>Business record ID <input name="memberId" [(ngModel)]="memberId" required /></label>
                <a [routerLink]="memberType === 'jeepneys' && mode() === 'group-members' ? '/fleet/jeepneys' : '/fleet/drivers'">Find record ID</a>
              }
              <p>{{ mode() === 'assign-driver' ? 'Assignment replaces existing assignments for this jeepney and driver. Both must belong to the same operator.' : 'Membership must belong to the group operator; the API will reject conflicting inherited routes.' }}</p>
            }
          }
          @if (problem()) { <p role="alert">{{ problem() }}</p> }
          <button mat-flat-button type="submit" [disabled]="busy() || form.invalid || !request()">Save</button>
          <button mat-button type="button" (click)="opened.set(false)" [disabled]="busy()">Cancel</button>
        </form>
      }
      @if (notice()) { <p role="status">{{ notice() }}</p> }
    </section>
  `,
  styles: `.management { margin-block: 12px; } form { display:grid; gap:12px; max-width:520px; } label{display:grid;gap:4px} input,select,textarea{font:inherit;color:inherit;background:transparent;border:1px solid var(--vr-border);padding:8px;border-radius:4px} h3{margin-top:0}`,
})
export class FleetManagement {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly destroy = inject(DestroyRef);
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
    const j = this.jeepney(), g = this.group();
    this.operatorId = ''; this.plateNo = ''; this.colorHex = j?.colorHex ?? '#006644';
    this.name = g?.name ?? ''; this.description = j?.description ?? g?.description ?? '';
    this.status = j?.status ?? g?.status ?? ''; this.memberId = ''; this.memberType = 'drivers'; this.operation = 'add';
    this.problem.set(''); this.notice.set(''); this.opened.set(true);
  }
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
    this.http.request(request.method, this.api+request.path, {body:request.body})
      .pipe(takeUntilDestroyed(this.destroy), finalize(()=>this.busy.set(false))).subscribe({
        next:()=>{this.opened.set(false);this.notice.set('Saved. Refreshing server records.');this.saved.emit();},
        error:(error:unknown)=>{const p=toApiProblem(error);this.problem.set(p.status===409 ? 'Conflict: '+p.message : p.message);},
      });
  }
}
