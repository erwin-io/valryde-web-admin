import { HttpErrorResponse, HttpInterceptorFn, HttpRequest } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';

import { API_BASE_URL } from '../api/api-config';
import { toApiProblem } from '../api/api-problem';
import { AuthService, SESSION_CHANGED } from './auth.service';

const PUBLIC_AUTH_PATHS = ['/auth/login', '/auth/refresh', '/auth/logout'];

/** Refresh only genuine authentication failures, never a rejected current password. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const api = inject(API_BASE_URL);

  if (!req.url.startsWith(api + '/') || PUBLIC_AUTH_PATHS.some((p) => req.url === api + p)) {
    return next(req);
  }

  const generation = auth.sessionGeneration();
  const incorrectCurrentPassword = (error: HttpErrorResponse) =>
    req.method === 'POST' && [api + '/auth/me/change-password', api + '/admin/users/administrators'].includes(req.url) &&
    error.status === 401 && toApiProblem(error).code === 'INVALID_CREDENTIALS';

  return next(withToken(req, auth.token())).pipe(
    catchError((error: unknown) => {
      if (!(error instanceof HttpErrorResponse) || error.status !== 401 ||
          incorrectCurrentPassword(error) || !auth.isCurrentSession(generation)) {
        return throwError(() => error);
      }
      return auth.refresh().pipe(
        catchError(() => {
          if (auth.isCurrentSession(generation)) {
            auth.clear();
            void router.navigate(['/sign-in'], {
              queryParams: { returnUrl: router.url, reason: 'session-expired' },
            });
          }
          return throwError(() => error);
        }),
        switchMap((token) => auth.isCurrentSession(generation)
          ? next(withToken(req, token))
          : throwError(() => SESSION_CHANGED)),
      );
    }),
  );
};

function withToken(req: HttpRequest<unknown>, token: string | null): HttpRequest<unknown> {
  return token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;
}
