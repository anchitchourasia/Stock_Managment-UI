import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiResponse, PageResult } from './auth.service';

export interface ReceiveStockLineRequest {
  itemId: number;
  quantity: number;
  rate: number;
  expiryDate?: string | null;
}

export interface ReceiveStockRequest {
  inDate?: string;
  vendorId: number;
  invoiceNo?: string;
  items: ReceiveStockLineRequest[];
}

export interface StockInResponse {
  stockInId: number;
  inDate: string;
  itemId: number;
  itemCode: string;
  itemName: string;
  vendorId: number;
  receivedBy: number;
  quantityIn: number;
  rate: number;
  totalValue: number;
  remainingQty: number;
  expiryDate: string | null;
  batchStatus?: string | null;
  expiredQty?: number | null;
  invoiceNo: string | null;
  invoiceFile: string | null;
  batchQrCode: string;
  qrPrinted: boolean;
}

export interface StockOutLineRequest {
  itemId: number;
  stockInId?: number | null;
  quantityOut: number;
}

export interface StockOutRequest {
  outDate?: string;
  requestId: number;
  items: StockOutLineRequest[];
}

export interface StockOutResponse {
  stockOutId: number;
  outDate: string;
  itemId: number;
  itemCode: string;
  itemName: string;
  stockInId: number;
  requestId: number;
  outBy: number;
  quantityOut: number;
  rate: number;
  totalValue: number;
}

export interface StockSummaryItem {
  itemId: number;
  itemCode: string;
  itemName: string;
  quantity: number;
  minStockLevel: number;
  lastPurchasePrice: number | null;
  blockedForIssue: boolean;
  lowStock: boolean;
}

export interface StockValuationItem {
  itemId: number;
  quantity: number;
  value: number;
}

export interface StockLedgerRow {
  itemId: number;
  itemCode: string;
  itemName: string;
  totalIn: number;
  totalOut: number;
  expiredQty?: number;
  closingStock: number;
  minStockLevel: number;
  blockedForIssue: boolean;
  status: 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'BLOCKED';
}

@Injectable({
  providedIn: 'root'
})
export class InventoryService {
  private readonly baseUrl = `${environment.inventoryServiceUrl}/api/v1`;

  constructor(private readonly http: HttpClient) {}

  getStockIn(page = 0, size = 20): Observable<PageResult<StockInResponse>> {
    const params = new HttpParams().set('page', String(page)).set('size', String(size));
    return this.http
      .get<ApiResponse<PageResult<StockInResponse>>>(`${this.baseUrl}/stock-in`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load Stock IN records')));
  }

  receiveStock(payload: ReceiveStockRequest): Observable<StockInResponse[]> {
    return this.http
      .post<ApiResponse<StockInResponse[] | StockInResponse>>(`${this.baseUrl}/stock-in`, payload)
      .pipe(
        map((res) => {
          const data = this.unwrap(res, 'Failed to receive stock');
          return Array.isArray(data) ? data : [data];
        })
      );
  }

  markQrPrinted(stockInId: number): Observable<StockInResponse> {
    return this.http
      .patch<ApiResponse<StockInResponse>>(`${this.baseUrl}/stock-in/${stockInId}/qr-printed`, null)
      .pipe(map((res) => this.unwrap(res, 'Failed to mark QR as printed')));
  }

  uploadInvoice(stockInId: number, file: File): Observable<StockInResponse> {
    const formData = new FormData();
    formData.append('file', file);
    return this.http
      .post<ApiResponse<StockInResponse>>(`${this.baseUrl}/stock-in/${stockInId}/invoice`, formData)
      .pipe(map((res) => this.unwrap(res, 'Failed to upload invoice file')));
  }

  getAvailableBatches(itemId: number): Observable<StockInResponse[]> {
    const params = new HttpParams().set('itemId', String(itemId));
    return this.http
      .get<ApiResponse<StockInResponse[]>>(`${this.baseUrl}/stock-in/available`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load available stock batches') ?? []));
  }

  reconcileExpired(): Observable<unknown> {
    return this.http
      .post<ApiResponse<unknown>>(`${this.baseUrl}/stock-in/reconcile-expired`, {})
      .pipe(map((res) => this.unwrap(res, 'Failed to reconcile expired batches')));
  }

  getStockOut(page = 0, size = 20): Observable<PageResult<StockOutResponse>> {
    const params = new HttpParams().set('page', String(page)).set('size', String(size));
    return this.http
      .get<ApiResponse<PageResult<StockOutResponse>>>(`${this.baseUrl}/stock-out`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load Dispatch records')));
  }

  issueStock(payload: StockOutRequest): Observable<StockOutResponse[]> {
    return this.http
      .post<ApiResponse<StockOutResponse[] | StockOutResponse>>(`${this.baseUrl}/stock-out`, payload)
      .pipe(
        map((res) => {
          const data = this.unwrap(res, 'Failed to issue stock');
          return Array.isArray(data) ? data : [data];
        })
      );
  }

  getStockSummary(page = 0, size = 50): Observable<PageResult<StockSummaryItem>> {
    const params = new HttpParams().set('page', String(page)).set('size', String(size));
    return this.http
      .get<ApiResponse<PageResult<StockSummaryItem>>>(`${this.baseUrl}/stock`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load stock summary')));
  }

  getStockByItem(itemId: number): Observable<StockSummaryItem> {
    return this.http
      .get<ApiResponse<StockSummaryItem>>(`${this.baseUrl}/stock/${itemId}`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load item stock')));
  }

  getLowStock(): Observable<StockSummaryItem[]> {
    return this.http
      .get<ApiResponse<StockSummaryItem[]>>(`${this.baseUrl}/stock/low`)
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getExpiringStock(days = 30): Observable<StockInResponse[]> {
    const params = new HttpParams().set('days', String(days));
    return this.http
      .get<ApiResponse<StockInResponse[]>>(`${this.baseUrl}/stock/expiring`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getStockValuation(): Observable<StockValuationItem[]> {
    return this.http
      .get<ApiResponse<StockValuationItem[]>>(`${this.baseUrl}/stock/valuation`)
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getStockLedger(page = 0, size = 50): Observable<PageResult<StockLedgerRow>> {
    const params = new HttpParams().set('page', String(page)).set('size', String(size));
    return this.http
      .get<ApiResponse<PageResult<StockLedgerRow>>>(`${this.baseUrl}/stock/ledger`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load stock ledger')));
  }

  private unwrap<T>(res: ApiResponse<T>, fallback: string): T {
    if (!res.success || res.data === null || res.data === undefined) {
      throw new Error(res.error?.message || fallback);
    }
    return res.data;
  }
}
