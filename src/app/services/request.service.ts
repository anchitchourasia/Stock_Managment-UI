import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiResponse, PageResult } from './auth.service';

export type RequestStatus =
  | 'PENDING_HOD'
  | 'MODIFY'
  | 'HOD_APPROVED'
  | 'APPROVED'
  | 'ISSUED'
  | 'PARTIALLY_ISSUED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'PENDING'
  | 'PARTIAL';
export type ReturnType = 'DEPARTMENT_RETURN' | 'SUPPLIER_RETURN';
export type ReturnStatus = 'DRAFT' | 'SUBMITTED' | 'RECEIVED' | 'APPROVED' | 'CANCELLED';

export interface RequestSummary {
  requestId: number;
  requestDate: string;
  departmentId: number;
  departmentName?: string | null;
  requestedBy: number;
  approvedBy: number | null;
  status: RequestStatus;
  purpose: string | null;
  createdAt: string;
}

export interface RequestItemView {
  requestItemId: number;
  stockId: number;
  batchId: number | null;
  requestQty: number;
  approvedQty: number;
  issuedQty: number;
  remarks: string | null;
}

export interface RequestHistoryView {
  id: number;
  action: 'SUBMITTED' | 'MODIFY_REQUESTED' | 'RESUBMITTED' | 'HOD_CONFIRMED' | 'HOD_MODIFIED' | 'APPROVED' | 'REJECTED' | 'ISSUED' | 'PARTIALLY_ISSUED' | 'CANCELLED' | string;
  actionBy: number;
  actionByName?: string | null;
  actionAt: string;
  remark: string | null;
}

export interface RequestResponse extends RequestSummary {
  version: number;
  items: RequestItemView[];
  history: RequestHistoryView[];
}

export interface CreateRequestDto {
  departmentId?: number;
  requestDate?: string;
  purpose?: string;
  items: Array<{
    itemId: number;
    quantity: number;
    remarks?: string;
  }>;
}

export interface ApproveRequestDto {
  remark?: string;
  items: Array<{
    requestItemId: number;
    approvedQty: number;
  }>;
}

export interface RejectRequestDto {
  reason: string;
  remark?: string;
}

export interface ReturnItemView {
  returnItemId?: number;
  stockId: number;
  batchId: number;
  returnQty: number;
  acceptedQty: number;
  remarks: string | null;
}

export interface ReturnResponse {
  returnId: number;
  returnNumber: string;
  returnDate: string;
  returnType: ReturnType;
  departmentId: number | null;
  status: ReturnStatus;
  reason: string | null;
  createdBy: number;
  createdAt: string;
  items: ReturnItemView[];
}

export interface CreateReturnDto {
  returnNumber: string;
  returnDate?: string;
  returnType: ReturnType;
  departmentId?: number;
  status?: 'DRAFT' | 'SUBMITTED' | 'RECEIVED';
  reason?: string;
  items: Array<{
    stockId: number;
    batchId: number;
    returnQty: number;
    acceptedQty?: number;
    remarks?: string;
  }>;
}

export interface EligibleReturnItem {
  itemId: number;
  itemCode: string;
  itemName: string;
  batchId: number;
  batchQrCode: string;
  issuedQty: number;
  alreadyReturnedQty: number;
  returnableQty: number;
}

/**
 * Client for request-service (:8083): 2-stage Material Requests (HOD -> Admin) and Material Returns.
 */
@Injectable({
  providedIn: 'root'
})
export class RequestService {
  private readonly baseUrl = `${environment.requestServiceUrl}/api/v1`;

  constructor(private readonly http: HttpClient) {}

  // ---- Material Requests ----
  getRequests(
    status = '',
    departmentId?: number | null,
    page = 0,
    size = 20,
    departmentName?: string | null
  ): Observable<PageResult<RequestSummary>> {
    let params = new HttpParams().set('page', String(page)).set('size', String(size));
    if (status && status !== 'ALL') {
      params = params.set('status', status);
    }
    if (departmentName) {
      params = params.set('departmentName', departmentName);
    } else if (departmentId) {
      params = params.set('departmentId', String(departmentId));
    }
    return this.http
      .get<ApiResponse<PageResult<RequestSummary>>>(`${this.baseUrl}/material-requests`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load material requests')));
  }

  getRequestCounts(): Observable<Record<string, number>> {
    return this.http
      .get<ApiResponse<Record<string, number>>>(`${this.baseUrl}/material-requests/counts`)
      .pipe(map((res) => (res.success && res.data ? res.data : { ALL: 0 })));
  }

  getRequestById(requestId: number): Observable<RequestResponse> {
    return this.http
      .get<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load request details')));
  }

  createRequest(payload: CreateRequestDto): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to submit material request')));
  }

  hodApproveRequest(requestId: number, payload: ApproveRequestDto): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}/hod-approve`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to confirm HOD approval')));
  }

  approveRequest(requestId: number, payload: ApproveRequestDto): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}/approve`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to approve request')));
  }

  rejectRequest(requestId: number, payload: RejectRequestDto): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}/reject`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to reject request')));
  }

  cancelRequest(requestId: number): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}/cancel`, {})
      .pipe(map((res) => this.unwrap(res, 'Failed to cancel request')));
  }

  /** Sends a request back to the requester with MODIFY status and required HOD/Admin remarks. */
  requestModification(requestId: number, remark: string): Observable<RequestResponse> {
    return this.http
      .post<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}/request-modification`, {
        remark
      })
      .pipe(map((res) => this.unwrap(res, 'Failed to send request for modification')));
  }

  /** Updates and resubmits a MODIFY request back to PENDING_HOD while keeping the same requestId. */
  resubmitRequest(requestId: number, payload: CreateRequestDto): Observable<RequestResponse> {
    return this.http
      .put<ApiResponse<RequestResponse>>(`${this.baseUrl}/material-requests/${requestId}`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to resubmit modified request')));
  }

  // ---- Material Returns ----
  getReturns(status = '', page = 0, size = 20): Observable<PageResult<ReturnResponse>> {
    let params = new HttpParams().set('page', String(page)).set('size', String(size));
    if (status && status !== 'ALL') {
      params = params.set('status', status);
    }
    return this.http
      .get<ApiResponse<PageResult<ReturnResponse>>>(`${this.baseUrl}/material-returns`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load material returns')));
  }

  getReturnCounts(): Observable<Record<string, number>> {
    return this.http
      .get<ApiResponse<Record<string, number>>>(`${this.baseUrl}/material-returns/counts`)
      .pipe(map((res) => (res.success && res.data ? res.data : { ALL: 0 })));
  }

  /** Fetches items & batches previously issued to the logged-in employee with remaining returnable qty. */
  getEligibleReturnItems(): Observable<EligibleReturnItem[]> {
    return this.http
      .get<ApiResponse<EligibleReturnItem[]>>(`${this.baseUrl}/material-returns/eligible-items`)
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getReturnById(returnId: number): Observable<ReturnResponse> {
    return this.http
      .get<ApiResponse<ReturnResponse>>(`${this.baseUrl}/material-returns/${returnId}`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load return details')));
  }

  createReturn(payload: CreateReturnDto): Observable<ReturnResponse> {
    return this.http
      .post<ApiResponse<ReturnResponse>>(`${this.baseUrl}/material-returns`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to save material return')));
  }

  updateReturnStatus(
    returnId: number,
    status: 'APPROVED' | 'CANCELLED' | 'RECEIVED'
  ): Observable<ReturnResponse> {
    const params = new HttpParams().set('status', status);
    return this.http
      .patch<ApiResponse<ReturnResponse>>(`${this.baseUrl}/material-returns/${returnId}/status`, null, {
        params
      })
      .pipe(map((res) => this.unwrap(res, 'Failed to update return status')));
  }

  private unwrap<T>(res: ApiResponse<T>, fallback: string): T {
    if (!res.success || res.data === null || res.data === undefined) {
      throw new Error(res.error?.message || fallback);
    }
    return res.data;
  }
}
