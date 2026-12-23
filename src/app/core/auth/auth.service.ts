import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import {
  Observable,
  catchError,
  finalize,
  firstValueFrom,
  map,
  of,
  shareReplay,
  tap,
  throwError,
} from 'rxjs';

import { API_BASE_URL } from '../api/api-config';
import { ApiProblem } from '../api/api-problem';
import { AuthTokens, PublicUser, isAdmin } from './auth.models';

// The refresh token survives reloads within this tab only; the access token and profile stay in memory.
export const REFRESH_KEY = 'valryde.admin.refreshToken';

export const NOT_ADMIN: ApiProblem = {
  status: 403,
  code: 'ADMIN_ROLE_REQUIRED',
  message: 'This account does not have Administrator access to Valryde Admin.',
};

export const SESSION_CHANGED: ApiProblem = {
  status: 401,
  code: 'SESSION_CHANGED',
  message: 'Your session changed. Sign in again to continue.',
};

const activeAdmin = (user: PublicUser | null): user is PublicUser =>
  !!user && user.status === 'ACTIVE' && user.emailVerified === true && isAdmin(user);

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  private readonly accessToken = signal<string | null>(null);
  private readonly currentUser = signal<PublicUser | null>(null);
  private refreshInFlight: Observable<string> | null = null;
  private restoreAttempted = false;
  private generation = 0;
  private profileRevision = 0;
  private signingOut = false;

  readonly user = this.currentUser.asReadonly();
  readonly isAuthenticated = computed(() => this.currentUser() !== null);

  token(): string | null {
    return this.accessToken();
  }

  sessionGeneration(): number {
    return this.generation;
  }

  isCurrentSession(generation: number): boolean {
    return this.generation === generation && !this.signingOut;
  }

  /** Signs in and rejects, with server-side session revocation, any account without active verified ADMIN. */
  async login(email: string, password: string): Promise<PublicUser> {
    this.clear();
    const generation = this.generation;
    const tokens = await firstValueFrom(
      this.http.post<AuthTokens>(`${this.api}/auth/login`, { email, password }),
    );
    if (!this.isCurrentSession(generation)) {
      await this.revoke(tokens.refreshToken);
      throw SESSION_CHANGED;
    }
    if (!activeAdmin(tokens.user)) {
      await this.revoke(tokens.refreshToken);
      throw NOT_ADMIN;
    }
    this.store(tokens);
    return tokens.user;
  }

  /** Restores a session once per page load from the stored refresh token. */
  async ensureSession(): Promise<PublicUser | null> {
    if (this.currentUser() || this.restoreAttempted) return this.currentUser();
    this.restoreAttempted = true;
    if (!readRefreshToken()) return null;
    const generation = this.generation;
    try {
      await firstValueFrom(this.refresh());
    } catch {
      if (this.isCurrentSession(generation)) this.clear();
    }
    return this.currentUser();
  }

  /** Single-flight refresh shared by concurrent 401 retries; emits the new access token. */
  refresh(): Observable<string> {
    if (this.signingOut) return throwError(() => SESSION_CHANGED);
    const refreshToken = readRefreshToken();
    if (!refreshToken) return throwError(() => new Error('No refresh token'));
    if (this.refreshInFlight) return this.refreshInFlight;
    const generation = this.generation;
    const revision = this.profileRevision;
    const account = this.currentUser()?.id;
    const flight = this.http
      .post<AuthTokens>(`${this.api}/auth/refresh`, { refreshToken })
      .pipe(
        tap((tokens) => {
          if (this.generation !== generation) {
            void this.revoke(tokens.refreshToken);
            throw SESSION_CHANGED;
          }
          if (!activeAdmin(tokens.user) || (account && tokens.user.id !== account)) {
            this.clear();
            void this.revoke(tokens.refreshToken);
            throw NOT_ADMIN;
          }
          // The mutation response is authoritative if this refresh began before a newer profile response.
          const current = this.currentUser();
          if (current && this.profileRevision !== revision) {
            this.store({ ...tokens, user: current });
          } else {
            this.store(tokens);
          }
        }),
        map((tokens) => tokens.accessToken),
        finalize(() => { if (this.refreshInFlight === flight) this.refreshInFlight = null; }),
        shareReplay(1),
      );
    this.refreshInFlight = flight;
    return flight;
  }

  /** Load and save only this authenticated account; no admin-directory endpoint or profile persistence. */
  async loadProfile(): Promise<PublicUser> {
    const { generation, id } = this.profileContext();
    const revision = this.profileRevision;
    const { user } = await firstValueFrom(this.http.get<{user: PublicUser}>(`${this.api}/auth/me`));
    return this.acceptProfile(user, generation, id, revision);
  }

  async updateProfile(displayName: string): Promise<PublicUser> {
    const { generation, id } = this.profileContext();
    const revision = ++this.profileRevision;
    const { user } = await firstValueFrom(
      this.http.patch<{user: PublicUser}>(`${this.api}/auth/me`, { displayName: displayName.trim() }),
    );
    return this.acceptProfile(user, generation, id, revision);
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const { generation, id } = this.profileContext();
    const response = await firstValueFrom(this.http.post<void>(`${this.api}/auth/me/change-password`, { currentPassword, newPassword }, { observe: 'response' }));
    if (response.status !== 204) throw new Error('Unexpected password change response');
    if (!this.isCurrentSession(generation) || this.currentUser()?.id !== id) throw SESSION_CHANGED;
    // A 204 revokes all sessions on the server; discard our credentials, do not auto-sign in.
    this.clear();
  }

  private profileContext(): { generation: number; id: string } {
    const user = this.currentUser();
    if (!activeAdmin(user) || this.signingOut) throw SESSION_CHANGED;
    return { generation: this.generation, id: user.id };
  }

  private acceptProfile(user: PublicUser, generation: number, id: string, revision: number): PublicUser {
    if (!this.isCurrentSession(generation) || this.currentUser()?.id !== id || this.profileRevision !== revision) {
      throw SESSION_CHANGED;
    }
    if (!activeAdmin(user) || user.id !== id) throw NOT_ADMIN;
    this.profileRevision++;
    this.currentUser.set(user);
    return user;
  }

  async logout(): Promise<void> {
    if (this.signingOut) return;
    const generation = this.generation;
    this.signingOut = true; // Prevent profile responses/retries from applying during sign-out.
    // A pending refresh rotates the token server-side; wait so the newest token is the one revoked.
    if (this.refreshInFlight) await firstValueFrom(this.refreshInFlight).catch(() => null);
    if (this.generation !== generation) return;
    const refreshToken = readRefreshToken();
    this.clear();
    if (refreshToken) await this.revoke(refreshToken);
  }

  clear(): void {
    this.generation++;
    this.profileRevision = 0;
    this.refreshInFlight = null;
    this.signingOut = false;
    this.accessToken.set(null);
    this.currentUser.set(null);
    try {
      sessionStorage.removeItem(REFRESH_KEY);
    } catch {
      // Storage unavailable; in-memory state is already cleared.
    }
  }

  private store(tokens: AuthTokens): void {
    this.accessToken.set(tokens.accessToken);
    this.currentUser.set(tokens.user);
    try {
      sessionStorage.setItem(REFRESH_KEY, tokens.refreshToken);
    } catch {
      // Without storage the session simply does not survive a reload.
    }
  }

  private revoke(refreshToken: string): Promise<unknown> {
    return firstValueFrom(
      this.http.post(`${this.api}/auth/logout`, { refreshToken }).pipe(catchError(() => of(null))),
    );
  }
}

function readRefreshToken(): string | null {
  try {
    return sessionStorage.getItem(REFRESH_KEY);
  } catch {
    return null;
  }
}
