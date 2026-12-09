import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, signal } from '@angular/core';
import { catchError, map, Observable, throwError } from 'rxjs';
import { environment } from '../../environments/environment';

export interface ApiErrorDetail {
  code: string;
  message: string;
  details: string[];
}

export interface ApiResponse<T> {
  success: boolean;
  data: T | null;
  error: ApiErrorDetail | null;
  correlationId?: string;
  timestamp?: string;
}

export interface PageResult<T> {
  content: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
  last: boolean;
}

export interface LoginRequest {
  empCode: number;
}

export interface LoginResponse {
  empCode: number;
  empName?: string;
  deptCode?: string | number;
  deptName?: string;
  roles: string[];
  active: boolean;
}

const SESSION_KEY = 'ims_auth_session';

/**
 * Manages user login state, session persistence, and role-based UI permission flags.
 */
@Injectable({
  providedIn: 'root'
})
export class AuthService {
  readonly session = signal<LoginResponse | null>(this.readStoredSession());

  // Role-based capability flags used by templates and route guards
  readonly canManageCatalog = computed(() => this.hasAnyRole('ADMIN'));
  readonly canBlockItems = computed(() => this.hasAnyRole('ADMIN', 'STOREKEEPER'));
  readonly canReceiveStock = computed(() => this.hasAnyRole('ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'));
  readonly canIssueStock = computed(() => this.hasAnyRole('ADMIN', 'ITEMISSUER', 'STOREKEEPER'));
  readonly canReviewApprovals = computed(() => this.hasAnyRole('ADMIN', 'APPROVER'));
  readonly canAdminApprove = computed(() => this.hasAnyRole('ADMIN'));
  readonly canReviewReturns = computed(() =>
    this.hasAnyRole('ADMIN', 'APPROVER', 'ITEMRECEIVER', 'STOREKEEPER')
  );
  readonly canViewAuditLogs = computed(() => this.hasAnyRole('ADMIN', 'APPROVER', 'AUDITOR'));

  constructor(private readonly http: HttpClient) {}

  /**
   * Calls POST /user-service/api/v1/auth/login with { empCode }.
   */
  login(empCode: number, rememberMe = true): Observable<LoginResponse> {
    const url = `${environment.userServiceUrl}/api/v1/auth/login`;
    const payload: LoginRequest = { empCode };

    return this.http.post<ApiResponse<LoginResponse>>(url, payload).pipe(
      map((res) => {
        if (!res.success || !res.data || !res.data.active) {
          throw new Error(res.error?.message || 'User not found or has no active roles');
        }
        this.saveSession(res.data, rememberMe);
        return res.data;
      }),
      catchError((err) => this.handleError(err, 'Login failed'))
    );
  }

  logout(): void {
    this.session.set(null);
    try {
      localStorage.removeItem(SESSION_KEY);
      sessionStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  /** Builds X-Emp-Code and X-Roles headers attached by authInterceptor on API calls. */
  getAuthHeaders(): Record<string, string> {
    const current = this.session();
    if (!current?.empCode) return {};
    const headers: Record<string, string> = {
      'X-Emp-Code': String(current.empCode)
    };
    if (current.roles?.length) {
      headers['X-Roles'] = current.roles.join(',');
    }
    return headers;
  }

  hasRole(role: string): boolean {
    const roles = this.session()?.roles ?? [];
    return roles.some((r) => r.toUpperCase() === role.toUpperCase());
  }

  hasAnyRole(...allowed: string[]): boolean {
    const roles = this.session()?.roles ?? [];
    return allowed.some((target) => roles.some((r) => r.toUpperCase() === target.toUpperCase()));
  }

  private handleError(err: unknown, fallback: string): Observable<never> {
    if (err instanceof HttpErrorResponse) {
      const apiErr = err.error as ApiResponse<unknown> | null;
      if (apiErr?.error?.message) {
        return throwError(() => new Error(apiErr.error!.message));
      }
      if (err.status === 0) {
        return throwError(
          () =>
            new Error(
              `Cannot reach user-service at ${environment.userServiceUrl}. Verify backend IP and CORS.`
            )
        );
      }
      return throwError(() => new Error(err.message || `${fallback} (${err.status})`));
    }
    return throwError(() => (err instanceof Error ? err : new Error(fallback)));
  }

  private saveSession(data: LoginResponse, rememberMe: boolean): void {
    this.session.set(data);
    try {
      const serialized = JSON.stringify(data);
      if (rememberMe) {
        localStorage.setItem(SESSION_KEY, serialized);
        sessionStorage.removeItem(SESSION_KEY);
      } else {
        sessionStorage.setItem(SESSION_KEY, serialized);
        localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }

  private readStoredSession(): LoginResponse | null {
    try {
      const raw = localStorage.getItem(SESSION_KEY) ?? sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as LoginResponse;
    } catch {
      return null;
    }
  }
}
