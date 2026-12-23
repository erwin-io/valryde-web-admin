import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { tokens, user } from '../../../testing/fixtures';
import { AuthService, NOT_ADMIN, REFRESH_KEY, SESSION_CHANGED } from './auth.service';

describe('AuthService', () => {
  let auth: AuthService;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('stores an Admin session on login', async () => {
    const login = auth.login('admin@example.test', 'correct horse battery');
    const req = http.expectOne('/api/auth/login');
    expect(req.request.body).toEqual({ email: 'admin@example.test', password: 'correct horse battery' });
    req.flush(tokens());
    await expect(login).resolves.toMatchObject({ roles: ['ADMIN'] });
    expect(auth.token()).toBe('access-token-1');
    expect(sessionStorage.getItem(REFRESH_KEY)).toBe(tokens().refreshToken);
  });

  it('rejects a non-Admin account and revokes its session server-side', async () => {
    const operator = user({ roles: ['OPERATOR'] });
    const login = auth.login('op@example.test', 'correct horse battery');
    http.expectOne('/api/auth/login').flush(tokens(operator));
    await Promise.resolve();
    const logout = http.expectOne('/api/auth/logout');
    expect(logout.request.body).toEqual({ refreshToken: tokens(operator).refreshToken });
    logout.flush(null, { status: 204, statusText: 'No Content' });
    await expect(login).rejects.toBe(NOT_ADMIN);
    expect(auth.user()).toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it('restores a session from the stored refresh token', async () => {
    sessionStorage.setItem(REFRESH_KEY, 'stored-refresh-token-value');
    const restore = auth.ensureSession();
    const req = http.expectOne('/api/auth/refresh');
    expect(req.request.body).toEqual({ refreshToken: 'stored-refresh-token-value' });
    req.flush(tokens(user(), '2'));
    await expect(restore).resolves.toMatchObject({ id: user().id });
    expect(auth.token()).toBe('access-token-2');
  });

  it('clears a revoked stored session', async () => {
    sessionStorage.setItem(REFRESH_KEY, 'stored-refresh-token-value');
    const restore = auth.ensureSession();
    http
      .expectOne('/api/auth/refresh')
      .flush({ error: { code: 'SESSION_REVOKED' } }, { status: 401, statusText: 'Unauthorized' });
    await expect(restore).resolves.toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it('revokes the rotated token when sign-out races an in-flight refresh', async () => {
    const login = auth.login('admin@example.test', 'correct horse battery');
    http.expectOne('/api/auth/login').flush(tokens());
    await login;

    const refresh = firstValueFrom(auth.refresh()).catch(() => null);
    const logout = auth.logout();
    http.expectOne('/api/auth/refresh').flush(tokens(user(), '2'));
    await refresh;
    await Promise.resolve();
    const revoke = http.expectOne('/api/auth/logout');
    expect(revoke.request.body).toEqual({ refreshToken: tokens(user(), '2').refreshToken });
    revoke.flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    expect(auth.user()).toBeNull();
    expect(auth.token()).toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it('revokes a refreshed session whose user is no longer an Admin', async () => {
    sessionStorage.setItem(REFRESH_KEY, 'stored-refresh-token-value');
    const restore = auth.ensureSession();
    const demoted = user({ roles: ['OPERATOR'] });
    http.expectOne('/api/auth/refresh').flush(tokens(demoted, '3'));
    const revoke = http.expectOne('/api/auth/logout');
    expect(revoke.request.body).toEqual({ refreshToken: tokens(demoted, '3').refreshToken });
    revoke.flush(null, { status: 204, statusText: 'No Content' });
    await expect(restore).resolves.toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
  });

  it('returns null without calling the API when no session is stored', async () => {
    await expect(auth.ensureSession()).resolves.toBeNull();
  });
  async function signIn() {
    const login = auth.login('admin@example.test', 'current password');
    http.expectOne('/api/auth/login').flush(tokens());
    await login;
  }

  it('loads and updates only the verified active Admin profile in memory', async () => {
    await signIn();
    const load = auth.loadProfile();
    http.expectOne('/api/auth/me').flush({ user: user() });
    await expect(load).resolves.toMatchObject({ id: user().id });
    const update = auth.updateProfile('  Updated Name  ');
    const req = http.expectOne('/api/auth/me');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({ displayName: 'Updated Name' });
    req.flush({ user: user({ displayName: 'Updated Name' }) });
    await expect(update).resolves.toMatchObject({ displayName: 'Updated Name' });
    expect(auth.user()?.displayName).toBe('Updated Name');
    expect(sessionStorage.length).toBe(1);
    expect(sessionStorage.getItem(REFRESH_KEY)).toBe(tokens().refreshToken);
  });

  it.each([
    { id: 'different-user' }, { status: 'DISABLED' as const },
    { roles: ['OPERATOR'] as const }, { emailVerified: false },
  ])('rejects an unacceptable profile response without changing identity: %j', async (override) => {
    await signIn();
    const request = auth.updateProfile('Untrusted');
    http.expectOne('/api/auth/me').flush({ user: user({ ...override, displayName: 'Untrusted' } as Partial<ReturnType<typeof user>>) });
    await expect(request).rejects.toBe(NOT_ADMIN);
    expect(auth.user()).toEqual(user());
  });

  it('ignores old profile responses after logout or another login', async () => {
    await signIn();
    const pending = auth.updateProfile('Stale');
    const old = http.expectOne('/api/auth/me');
    const logout = auth.logout();
    http.expectOne('/api/auth/logout').flush(null, { status: 204, statusText: 'No Content' });
    await logout;
    const login = auth.login('other@example.test', 'new password');
    const other = user({ id: 'new-account', displayName: 'New account' });
    http.expectOne('/api/auth/login').flush(tokens(other, '2'));
    await login;
    old.flush({ user: user({ displayName: 'Stale' }) });
    await expect(pending).rejects.toBe(SESSION_CHANGED);
    expect(auth.user()).toEqual(other);
  });

  it('retains the newer profile when an earlier refresh response arrives later', async () => {
    await signIn();
    const refresh = firstValueFrom(auth.refresh());
    const earlier = http.expectOne('/api/auth/refresh');
    const update = auth.updateProfile('Name saved');
    http.expectOne('/api/auth/me').flush({ user: user({ displayName: 'Name saved' }) });
    await update;
    earlier.flush(tokens(user(), '2'));
    await refresh;
    expect(auth.user()?.displayName).toBe('Name saved');
    expect(auth.token()).toBe('access-token-2');
  });

  it('clears credentials on successful password change without automatic login', async () => {
    await signIn();
    const change = auth.changePassword('old-password', 'new-password123');
    const req = http.expectOne('/api/auth/me/change-password');
    expect(req.request.body).toEqual({ currentPassword: 'old-password', newPassword: 'new-password123' });
    req.flush(null, { status: 204, statusText: 'No Content' });
    await expect(change).resolves.toBeUndefined();
    expect(auth.user()).toBeNull();
    expect(auth.token()).toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
    http.expectNone('/api/auth/login');
  });

  it('revokes a late rotated token after successful password change without restoring session', async () => {
    await signIn();
    const refresh = firstValueFrom(auth.refresh()).catch((error) => error);
    const late = http.expectOne('/api/auth/refresh');
    const change = auth.changePassword('old-password', 'new-password123');
    http.expectOne('/api/auth/me/change-password').flush(null, { status: 204, statusText: 'No Content' });
    await change;
    late.flush(tokens(user(), 'late'));
    const revoke = http.expectOne('/api/auth/logout');
    expect(revoke.request.body).toEqual({ refreshToken: tokens(user(), 'late').refreshToken });
    revoke.flush(null, { status: 204, statusText: 'No Content' });
    expect(await refresh).toBe(SESSION_CHANGED);
    expect(auth.user()).toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBeNull();
  });
  it('does not claim password success from an unexpected 200 response', async () => {
    await signIn();
    const change = auth.changePassword('old-password', 'new-password123');
    http.expectOne('/api/auth/me/change-password').flush({});
    await expect(change).rejects.toThrow('Unexpected password change response');
    expect(auth.user()).not.toBeNull();
    expect(sessionStorage.getItem(REFRESH_KEY)).toBe(tokens().refreshToken);
  });

  it('does not clear a new session after an old password change completes', async () => {
    await signIn();
    const change = auth.changePassword('old-password', 'new-password123');
    const old = http.expectOne('/api/auth/me/change-password');
    const login = auth.login('other@example.test', 'new password');
    const other = user({ id: 'new-account' });
    http.expectOne('/api/auth/login').flush(tokens(other, '2'));
    await login;
    old.flush(null, { status: 204, statusText: 'No Content' });
    await expect(change).rejects.toBe(SESSION_CHANGED);
    expect(auth.user()).toEqual(other);
    expect(sessionStorage.getItem(REFRESH_KEY)).toBe(tokens(other, '2').refreshToken);
  });
});
