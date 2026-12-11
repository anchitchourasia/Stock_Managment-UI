import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { ApiResponse, AuthService } from './auth.service';

/**
 * Attaches X-Emp-Code and X-Roles headers expected by UserContextFilter
 * and enforces standard error handling across Utkarsh IMS Backend services.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const headers = auth.getAuthHeaders();

  const authReq = Object.keys(headers).length ? req.clone({ setHeaders: headers }) : req;

  return next(authReq).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        const apiErr = err.error as ApiResponse<unknown> | null;
        const isLoginCall = req.url.includes('/auth/login');

        if (err.status === 401 && !isLoginCall) {
          auth.logout();
          void router.navigate(['/login']);
          return throwError(() => new Error(apiErr?.error?.message || 'Session expired. Please sign in again.'));
        }
        if (err.status === 403) {
          return throwError(() => new Error('Permission Denied'));
        }
        if (err.status === 400 && apiErr?.error?.details?.length) {
          return throwError(() => new Error(apiErr.error!.details.join(', ')));
        }
        if (err.status === 409) {
          return throwError(() => new Error(apiErr?.error?.message || 'Duplicate or conflicting record'));
        }
        if (err.status === 429) {
          return throwError(
            () => new Error(apiErr?.error?.message || 'Too many requests. Please wait a few seconds and try again.')
          );
        }
        if (apiErr?.error?.message) {
          return throwError(() => new Error(apiErr.error!.message));
        }
      }
      return throwError(() => err);
    })
  );
};
