import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiResponse, PageResult } from './auth.service';

export interface AuditLogResponse {
  auditId: number;
  userId: number | null;
  actionType: string;
  tableName: string;
  recordId: number | null;
  actionDate: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface DashboardSummaryResponse {
  totalInventoryValue: number;
  totalStockItems: number;
  lowStockCount: number;
  pendingApprovalsCount: number;
  categoryValuation: Array<{ name: string; value: number; percent: number }>;
  topUsedItems: Array<{ itemId: number; itemCode: string; itemName: string; quantity: number }>;
  lowStockItems: Array<{
    itemId: number;
    itemCode: string;
    itemName: string;
    quantity: number;
    minStockLevel: number;
  }>;
  recentActivity: AuditLogResponse[];
}

export interface DashboardAnalyticsResponse {
  categoryConsumption: Array<{ name: string; quantity: number; value: number }>;
  departmentConsumption: Array<{
    departmentId: number;
    departmentName: string;
    quantity: number;
    value: number;
  }>;
  monthlyUsage: Array<{
    month: string;
    inQty: number;
    outQty: number;
    outValue: number;
  }>;
}

export interface AuditLogFilter {
  fromDate?: string;
  toDate?: string;
  actionType?: string;
  tableName?: string;
  userId?: string;
  recordId?: string;
  page?: number;
  size?: number;
}

/**
 * Client for audit-service (:8084): immutable audit log queries and dashboard aggregations.
 */
@Injectable({
  providedIn: 'root'
})
export class AuditService {
  private readonly baseUrl = `${environment.auditServiceUrl}/api/v1`;

  constructor(private readonly http: HttpClient) {}

  getAuditLogs(filter: AuditLogFilter = {}): Observable<PageResult<AuditLogResponse>> {
    let params = new HttpParams()
      .set('page', String(filter.page ?? 0))
      .set('size', String(filter.size ?? 20));

    if (filter.fromDate) params = params.set('fromDate', filter.fromDate);
    if (filter.toDate) params = params.set('toDate', filter.toDate);
    if (filter.actionType && filter.actionType !== 'ALL') {
      params = params.set('actionType', filter.actionType);
    }
    if (filter.tableName && filter.tableName !== 'ALL') {
      params = params.set('tableName', filter.tableName);
    }
    if (filter.userId?.trim()) {
      params = params.set('userId', filter.userId.trim());
    }
    if (filter.recordId?.trim()) {
      params = params.set('recordId', filter.recordId.trim());
    }

    return this.http
      .get<ApiResponse<PageResult<AuditLogResponse>>>(`${this.baseUrl}/audit-logs`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load audit logs')));
  }

  getDashboardSummary(): Observable<DashboardSummaryResponse> {
    return this.http
      .get<ApiResponse<DashboardSummaryResponse>>(`${this.baseUrl}/dashboard/summary`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load dashboard summary')));
  }

  getDashboardAnalytics(): Observable<DashboardAnalyticsResponse> {
    return this.http
      .get<ApiResponse<DashboardAnalyticsResponse>>(`${this.baseUrl}/dashboard/analytics`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load dashboard analytics')));
  }

  private unwrap<T>(res: ApiResponse<T>, fallback: string): T {
    if (!res.success || res.data === null || res.data === undefined) {
      throw new Error(res.error?.message || fallback);
    }
    return res.data;
  }
}
