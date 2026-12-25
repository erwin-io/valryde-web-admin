import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { of, throwError } from 'rxjs';

import { user } from '../../../testing/fixtures';
import { AuthService } from '../../core/auth/auth.service';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { AdminUsersService } from './admin-users.service';
import { CreateAdministratorDialog } from './create-administrator-dialog';

describe('CreateAdministratorDialog', () => {
  let fixture: ComponentFixture<CreateAdministratorDialog>;
  const authorized = signal(user({roles:['ADMIN']}));
  const create = vi.fn();
  const confirm = vi.fn();
  const close = vi.fn();
  const progress = vi.fn(action => action());
  const current = vi.fn();
  beforeEach(async () => {
    create.mockReset().mockReturnValue(of(user({roles:['ADMIN']})));
    confirm.mockReset().mockReturnValue({afterClosed:()=>of(true)});
    current.mockReset().mockReturnValue(true);
    close.mockClear();
    progress.mockClear();
    await TestBed.configureTestingModule({
      imports:[CreateAdministratorDialog],
      providers:[
        {provide:AuthService,useValue:{sessionGeneration:()=>1,isCurrentSession:current,user:authorized}},
        {provide:MatDialog,useValue:{open:confirm}},
        {provide:MatDialogRef,useValue:{close,disableClose:false}},
        {provide:AdminUsersService,useValue:{createAdministrator:create}},
        {provide:MutationProgress,useValue:{run:progress}},
      ],
    }).overrideComponent(CreateAdministratorDialog, {add:{providers:[{provide:MatDialog,useValue:{open:confirm}}]}}).compileComponents();
    fixture = TestBed.createComponent(CreateAdministratorDialog); fixture.detectChanges();
  });
  const fill = (name:string,value:string) => {
    const input = fixture.nativeElement.querySelector(`input[formControlName="${name}"]`) as HTMLInputElement;
    input.value=value; input.dispatchEvent(new Event('input',{bubbles:true})); fixture.detectChanges();
  };
  const valid = () => {
    fill('displayName',' New Admin '); fill('email',' NEW@example.test ');
    fill('password','12345678'); fill('confirm','12345678'); fill('currentPassword','87654321');
  };
  const submit = async () => {
    fixture.nativeElement.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));
    fixture.detectChanges(); await fixture.whenStable();
    await vi.waitFor(() => { fixture.detectChanges(); expect(fixture.nativeElement.querySelector('form').getAttribute('aria-busy')).toBe('false'); });
    fixture.detectChanges();
  };
  it('rejects seven characters even with matching confirmation', async () => {
    valid(); fill('password','1234567'); fill('confirm','1234567'); await submit();
    expect(create).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('8–128 characters');
  });
  it('rejects mismatched confirmation without mutation', async () => {
    valid(); fill('confirm','different'); await submit();
    expect(create).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Passwords do not match.');
  });
  it('confirms privileged verified creation and sends trimmed name, normalized email, password and proof only', async () => {
    valid(); fill('currentPassword','7'); await submit();
    expect(confirm).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith({displayName:'New Admin',email:'new@example.test',password:'12345678',currentPassword:'7'});
    expect(progress).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect((fixture.nativeElement.querySelector('input[formControlName="password"]') as HTMLInputElement).value).toBe('');
  });
  it.each([7, 129])('blocks %i Unicode code points in a matching new password', async count => {
    valid(); const password = '😀'.repeat(count);
    fill('password', password); fill('confirm', password); await submit();
    expect(confirm).not.toHaveBeenCalled(); expect(create).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain(count === 7 ? 'Use 8–128 characters.' : 'Use at most 128 characters.');
  });
  it.each([8, 128])('accepts %i Unicode code points and preserves the original password', async count => {
    valid(); const password = '😀'.repeat(count); const proof = '😀'.repeat(128);
    fill('password', password); fill('confirm', password); fill('currentPassword', proof); await submit();
    expect(create).toHaveBeenCalledWith({ displayName: 'New Admin', email: 'new@example.test', password, currentPassword: proof });
  });
  it('rejects current proof over 128 Unicode code points without creation', async () => {
    valid(); fill('currentPassword', '😀'.repeat(129)); await submit();
    expect(create).not.toHaveBeenCalled(); expect(confirm).not.toHaveBeenCalled();
    expect(fixture.nativeElement.textContent).toContain('Use at most 128 characters.');
  });
  it('cancel confirmation sends no request', async () => {
    valid(); confirm.mockReturnValue({afterClosed:()=>of(false)}); await submit();
    expect(create).not.toHaveBeenCalled(); expect(close).not.toHaveBeenCalled();
  });
  it('keeps current-password and duplicate feedback near the field', async () => {
    valid(); create.mockReturnValue(throwError(()=>new HttpErrorResponse({status:401,error:{error:{code:'INVALID_CREDENTIALS'}}})));
    await submit(); expect(fixture.nativeElement.textContent).toContain('Your current password is incorrect.');
    expect(close).not.toHaveBeenCalled(); fill('currentPassword','87654321');
    create.mockReturnValue(throwError(()=>new HttpErrorResponse({status:409,error:{error:{code:'CONFLICT'}}})));
    await submit(); expect(fixture.nativeElement.textContent).toContain('An account already uses this email.');
    expect(close).not.toHaveBeenCalled();
  });
  it('never creates through a stale session', async () => {
    valid(); current.mockReturnValue(false); await submit();
    expect(create).not.toHaveBeenCalled(); expect(fixture.nativeElement.textContent).toContain('Your session changed');
  });
});
