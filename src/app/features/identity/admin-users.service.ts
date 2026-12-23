import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { PublicUser, Role, UserStatus } from '../../core/auth/auth.models';

export interface CreateAdministrator {
  displayName: string; email: string; password: string; currentPassword: string;
}

export interface AdminUserQuery { role?: Role; status?: UserStatus; q?: string; page: number; pageSize: number; }
export interface AdminUserPage { users: PublicUser[]; pagination: { page: number; pageSize: number; total: number; totalPages: number }; }

/** Admin account directory; every read is bounded or a single account, never an unpaged scan. */
@Injectable({ providedIn: 'root' })
export class AdminUsersService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  list(query: AdminUserQuery): Observable<AdminUserPage> {
    let params = new HttpParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== '') params = params.set(key, String(value));
    return this.http.get<AdminUserPage>(`${this.api}/admin/users`, { params }).pipe(map(body => {
      if (!body.pagination || !Array.isArray(body.users) || body.users.length > query.pageSize) {
        throw new Error('The paginated account directory is not available.');
      }
      return body;
    }));
  }

  createAdministrator(input: CreateAdministrator): Observable<PublicUser> {
    return this.http.post<{ user: PublicUser }>(`${this.api}/admin/users/administrators`, input)
      .pipe(map(body => body.user));
  }

  detail(userId: string): Observable<PublicUser> {
    return this.http.get<{ user: PublicUser }>(`${this.api}/admin/users/${encodeURIComponent(userId)}`).pipe(map(body => body.user));
  }

  updateStatus(userId: string, status: UserStatus): Observable<PublicUser> {
    return this.http
      .patch<{ user: PublicUser }>(`${this.api}/admin/users/${encodeURIComponent(userId)}/status`, {
        status,
      })
      .pipe(map((body) => body.user));
  }
}
