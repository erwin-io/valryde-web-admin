import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';

import { user } from '../../../testing/fixtures';
import { AuthService } from '../../core/auth/auth.service';
import { OperatorEntry } from './directory.models';
import { OperatorLifecycle } from './operator-lifecycle';

describe('Operator lifecycle', () => {
  function setup(admin = true) {
    TestBed.configureTestingModule({
      imports: [OperatorLifecycle],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { user: signal(user({ roles: admin ? ['ADMIN'] : ['OPERATOR'] })) } },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(true) }) } }],
    });
    const fixture = TestBed.createComponent(OperatorLifecycle);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const click = (label: string) => {
      const button = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
      expect(button).toBeDefined();
      button?.click();
      fixture.detectChanges();
    };
    const fill = (field: string, value: string) => {
      const input = host.querySelector<HTMLInputElement>('input[formcontrolname="' + field + '"]');
      if (!input) throw new Error('Missing field');
      input.value = value;
      input.dispatchEvent(new Event('input'));
    };
    return { fixture, host, click, fill, http: TestBed.inject(HttpTestingController) };
  }
  it('validates the invitation and accurately reports submitted vs delivery', () => {
    const {fixture, host, click, fill, http} = setup();
    click('Invite operator');
    click('Send invitation');
    http.expectNone('/api/admin/operators/invitations');
    fill('email', 'new@example.test');
    fill('displayName', ' New Operator ');
    click('Send invitation');
    const request = http.expectOne('/api/admin/operators/invitations');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ email: 'new@example.test', displayName: 'New Operator' });
    request.flush({user:user(),verificationEmail:'SUBMITTED'});
    fixture.detectChanges();
    expect(host.textContent).toContain('inbox delivery is not confirmed');
    http.verify();
  });
  it('edits the shared display name using the account ID and handles denial', () => {
    const {fixture, host, click, fill, http} = setup();
    const row: OperatorEntry = { ownerUserId:'owner-account',operatorId:'operator-business',email:'old@example.test',
      displayName:'Current name',status:'ACTIVE',userStatus:'ACTIVE',createdAt:'2026-12-22',
      driverCount:0,jeepneyCount:0,groupCount:0 };
    fixture.componentRef.setInput('selected', row);
    fixture.detectChanges();
    fill('displayName', 'Updated name');
    click('Save name');
    const request = http.expectOne('/api/admin/operators/accounts/owner-account');
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({displayName:'Updated name'});
    request.flush(null,{status:403,statusText:'Forbidden'});
    fixture.detectChanges();
    expect(host.textContent).toContain('This session cannot manage operator accounts.');
    http.verify();
  });
  it('shows no lifecycle controls to a non-Admin even if rendered directly', () => {
    const {host,http} = setup(false);
    expect(host.textContent).not.toContain('Invite operator');
    http.verify();
  });
});
