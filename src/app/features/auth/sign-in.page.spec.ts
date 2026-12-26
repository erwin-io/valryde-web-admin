import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';

import { apiError, user } from '../../../testing/fixtures';
import { AuthService, NOT_ADMIN } from '../../core/auth/auth.service';
import { SignInPage, signInMessage } from './sign-in.page';
import { MutationProgress } from '../../shared/ui/mutation-progress';

describe('SignInPage', () => {
  let fixture: ComponentFixture<SignInPage>;
  let login: ReturnType<typeof vi.fn>;
  let navigate: ReturnType<typeof vi.spyOn>;

  function setup(query: Record<string, string> = {}) {
    login = vi.fn().mockResolvedValue(user());
    TestBed.configureTestingModule({
      imports: [SignInPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { login } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
      ],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    fixture = TestBed.createComponent(SignInPage);
  }

  const el = () => fixture.nativeElement as HTMLElement;

  async function fill(email: string, password: string) {
    await fixture.whenStable();
    const [emailInput, passwordInput] = Array.from(el().querySelectorAll('input'));
    emailInput.value = email;
    emailInput.dispatchEvent(new Event('input'));
    passwordInput.value = password;
    passwordInput.dispatchEvent(new Event('input'));
    el().querySelector('form')?.dispatchEvent(new Event('submit'));
    await fixture.whenStable();
  }

  it('renders the shared brand mark beside accessible brand text', async () => {
    setup();
    await fixture.whenStable();
    const brand = el().querySelector('.brand')!;
    const image = brand.querySelector('img')!;
    expect(image.getAttribute('src')).toBe('branding/valryde-mark.webp');
    expect(image.getAttribute('alt')).toBe('');
    expect(brand.textContent).toContain('Valryde Admin');
  });

  it('does not call the API for empty fields', async () => {
    setup();
    await fill(' ', '');
    expect(login).not.toHaveBeenCalled();
    expect(el().textContent).toContain('Enter your email address.');
    expect(el().textContent).toContain('Enter your password.');
  });

  it('passes shorter existing credentials to the API without format or new-password minimum', async () => {
    setup();
    await fill('  demo-admin  ', '7');
    expect(login).toHaveBeenCalledWith('demo-admin', '7');
  });

  it('accepts existing credentials with 128 Unicode code points', async () => {
    setup(); const password = '😀'.repeat(128);
    await fill('admin@example.test', password);
    expect(login).toHaveBeenCalledWith('admin@example.test', password);
  });

  it('blocks existing credentials exceeding API maximum of 128 Unicode code points', async () => {
    setup(); await fill('admin@example.test', '😀'.repeat(129));
    expect(login).not.toHaveBeenCalled();
    expect(el().textContent).toContain('Use at most 128 characters.');
  });

  it('signs in and honours an internal return URL', async () => {
    setup({ returnUrl: '/identity/users' });
    await fill(' admin@example.test ', 'Demo!123');
    expect(login).toHaveBeenCalledWith('admin@example.test', 'Demo!123');
    expect(navigate).toHaveBeenCalledWith('/identity/users');
  });

  it('ignores an external return URL', async () => {
    setup({ returnUrl: 'https://evil.test' });
    await fill('admin@example.test', 'correct horse battery');
    expect(navigate).toHaveBeenCalledWith('/dashboard');
  });

  it('shows an actionable error and clears the password', async () => {
    setup();
    login.mockRejectedValue(
      new HttpErrorResponse({ status: 401, error: apiError('INVALID_CREDENTIALS', 'Invalid email or password') }),
    );
    await fill('admin@example.test', 'wrong password!!');
    expect(el().querySelector('[role="alert"]')?.textContent).toContain('The email or password is incorrect.');
    expect(el().querySelectorAll('input')[1].value).toBe('');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('shows and hides the password using the accessible Material icon button without submitting', async () => {
    setup();
    await fixture.whenStable();
    const password = el().querySelector<HTMLInputElement>('input[formControlName="password"]')!;
    const toggle = el().querySelector<HTMLButtonElement>('.password-toggle')!;
    password.value = 'Demo!123';
    password.dispatchEvent(new Event('input'));
    expect(password.type).toBe('password');
    expect(toggle.getAttribute('aria-label')).toBe('Show password');

    toggle.click();
    await fixture.whenStable();
    expect(password.type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('Hide password');
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(password.value).toBe('Demo!123');
    expect(login).not.toHaveBeenCalled();

    toggle.click();
    await fixture.whenStable();
    expect(password.type).toBe('password');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
  });

  it('indicates sign-in progress and prevents another submission while awaiting the API', async () => {
    setup();
    const progress = vi.spyOn(TestBed.inject(MutationProgress), 'run');
    let resolveLogin!: (value: ReturnType<typeof user>) => void;
    login.mockReturnValue(new Promise<ReturnType<typeof user>>((resolve) => { resolveLogin = resolve; }));
    await fixture.whenStable();
    const [email, password] = Array.from(el().querySelectorAll('input'));
    email.value = 'admin@example.test';
    email.dispatchEvent(new Event('input'));
    password.value = 'Demo!123';
    password.dispatchEvent(new Event('input'));
    const form = el().querySelector('form')!;
    form.dispatchEvent(new Event('submit'));
    fixture.detectChanges();
    expect(form.getAttribute('aria-busy')).toBe('true');
    expect(el().querySelector('mat-progress-bar[aria-label="Signing in"]')).toBeTruthy();
    expect(el().querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    form.dispatchEvent(new Event('submit'));
    expect(login).toHaveBeenCalledTimes(1);
    expect(progress).toHaveBeenCalledWith(expect.any(Function), 'Signing in.');
    resolveLogin(user());
    await fixture.whenStable();
    expect(form.getAttribute('aria-busy')).toBe('false');
  });

  it('explains a session that ended', async () => {
    setup({ reason: 'session-expired' });
    await fixture.whenStable();
    expect(el().textContent).toContain('Your session ended');
  });
});

describe('signInMessage', () => {
  it('explains a non-Admin account', () => {
    expect(signInMessage(NOT_ADMIN)).toContain('does not have Administrator access');
  });

  it('explains rate limiting', () => {
    expect(signInMessage(new HttpErrorResponse({ status: 429 }))).toContain('Too many sign-in attempts');
  });

  it('explains rate limiting reported as 500 with retry-after (Agent A defect D1)', () => {
    const err = new HttpErrorResponse({
      status: 500,
      headers: new HttpHeaders({ 'retry-after': '60' }),
      error: apiError('INTERNAL_ERROR', 'An unexpected error occurred'),
    });
    expect(signInMessage(err)).toContain('Too many sign-in attempts');
  });

  it('includes the request ID for unknown errors', () => {
    const err = new HttpErrorResponse({ status: 500, error: apiError('INTERNAL_ERROR', 'Boom', 'req-5') });
    expect(signInMessage(err)).toBe('Boom (Request ID: req-5)');
  });
});
