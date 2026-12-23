import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';

import { AuthService } from '../../core/auth/auth.service';
import { AccessDeniedPage } from './access-denied.page';

describe('AccessDeniedPage', () => {
  it('explains administrator-only access and signs out before returning to sign-in', async () => {
    const logout = vi.fn().mockResolvedValue(undefined);
    TestBed.configureTestingModule({
      imports: [AccessDeniedPage],
      providers: [provideRouter([]), { provide: AuthService, useValue: { logout } }],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AccessDeniedPage);
    await fixture.whenStable();
    const page = fixture.nativeElement as HTMLElement;
    expect(page.querySelector('h1')?.textContent).toContain('Access denied');
    expect(page.querySelector('#denied-description')?.textContent).toContain('Administrator accounts only');
    page.querySelector<HTMLButtonElement>('.primary-action')!.click();
    await fixture.whenStable();
    expect(logout).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/sign-in');
  });
});
