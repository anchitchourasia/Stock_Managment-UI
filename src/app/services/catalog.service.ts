import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { map, Observable } from 'rxjs';
import { environment } from '../../environments/environment';
import { ApiResponse, PageResult } from './auth.service';

export interface CategoryResponse {
  id: number;
  name: string;
  active: boolean;
}

export interface SubCategoryResponse {
  id: number;
  categoryId: number;
  name: string;
  active: boolean;
}

export interface UnitResponse {
  id: number;
  unitCode: string;
  unitName: string;
  description: string | null;
  status: string;
}

export interface VendorResponse {
  id: number;
  vendorCode: string;
  vendorName: string;
  contactPerson: string | null;
  phone: string | null;
  email: string | null;
  gstNumber: string | null;
  status: string;
}

export interface DepartmentResponse {
  id: number;
  departmentCode: string;
  departmentName: string;
  description: string | null;
  status: string;
}

export interface ItemResponse {
  id: number;
  itemCode: string;
  itemName: string;
  subCategoryId: number | null;
  unitId: number;
  vendorId: string | null;
  barcodeQrValue: string | null;
  minStockLevel: number;
  autoApproveMaxQty?: number | null;
  costPrice: number | null;
  lastPurchasePrice: number | null;
  quantity?: number;
  blockedForIssue: boolean;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface ItemUpsertRequest {
  itemName: string;
  subCategoryId: number | null;
  unitId: number;
  vendorId: string | null;
  barcodeQrValue: string | null;
  minStockLevel: number;
  autoApproveMaxQty?: number | null;
  costPrice: number | null;
  quantity?: number;
  version?: number | null;
}

@Injectable({
  providedIn: 'root'
})
export class CatalogService {
  private readonly baseUrl = `${environment.catalogServiceUrl}/api/v1`;

  constructor(private readonly http: HttpClient) {}

  getCategories(activeOnly = true): Observable<CategoryResponse[]> {
    const params = new HttpParams().set('activeOnly', String(activeOnly));
    return this.http
      .get<ApiResponse<CategoryResponse[]>>(`${this.baseUrl}/categories`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getUnits(activeOnly = true): Observable<UnitResponse[]> {
    const params = new HttpParams().set('activeOnly', String(activeOnly));
    return this.http
      .get<ApiResponse<UnitResponse[]>>(`${this.baseUrl}/units`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getVendors(activeOnly = true): Observable<VendorResponse[]> {
    const params = new HttpParams().set('activeOnly', String(activeOnly));
    return this.http
      .get<ApiResponse<VendorResponse[]>>(`${this.baseUrl}/vendors`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  getDepartments(activeOnly = true): Observable<DepartmentResponse[]> {
    const params = new HttpParams().set('activeOnly', String(activeOnly));
    return this.http
      .get<ApiResponse<DepartmentResponse[]>>(`${this.baseUrl}/departments`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  createCategory(name: string): Observable<CategoryResponse> {
    return this.http
      .post<ApiResponse<CategoryResponse>>(`${this.baseUrl}/categories`, { name })
      .pipe(map((res) => this.unwrap(res, 'Failed to create category')));
  }

  getSubCategories(categoryId?: number | null): Observable<SubCategoryResponse[]> {
    let params = new HttpParams();
    if (categoryId) {
      params = params.set('categoryId', String(categoryId));
    }
    return this.http
      .get<ApiResponse<SubCategoryResponse[]>>(`${this.baseUrl}/sub-categories`, { params })
      .pipe(map((res) => (res.success && res.data ? res.data : [])));
  }

  createSubCategory(categoryId: number, name: string): Observable<SubCategoryResponse> {
    return this.http
      .post<ApiResponse<SubCategoryResponse>>(`${this.baseUrl}/sub-categories`, { categoryId, name })
      .pipe(map((res) => this.unwrap(res, 'Failed to create sub-category')));
  }

  getItems(q = '', page = 0, size = 20): Observable<PageResult<ItemResponse>> {
    const params = new HttpParams()
      .set('q', q)
      .set('page', String(page))
      .set('size', String(size));

    return this.http
      .get<ApiResponse<PageResult<ItemResponse>>>(`${this.baseUrl}/items`, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to load items')));
  }

  getItemById(id: number): Observable<ItemResponse> {
    return this.http
      .get<ApiResponse<ItemResponse>>(`${this.baseUrl}/items/${id}`)
      .pipe(map((res) => this.unwrap(res, 'Failed to load item')));
  }

  createItem(payload: ItemUpsertRequest): Observable<ItemResponse> {
    return this.http
      .post<ApiResponse<ItemResponse>>(`${this.baseUrl}/items`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to create item')));
  }

  updateItem(id: number, payload: ItemUpsertRequest): Observable<ItemResponse> {
    return this.http
      .put<ApiResponse<ItemResponse>>(`${this.baseUrl}/items/${id}`, payload)
      .pipe(map((res) => this.unwrap(res, 'Failed to update item')));
  }

  setBlocked(id: number, blocked: boolean): Observable<ItemResponse> {
    const params = new HttpParams().set('blocked', String(blocked));
    return this.http
      .patch<ApiResponse<ItemResponse>>(`${this.baseUrl}/items/${id}/block`, null, { params })
      .pipe(map((res) => this.unwrap(res, 'Failed to update block status')));
  }

  private unwrap<T>(res: ApiResponse<T>, fallback: string): T {
    if (!res.success || res.data === null || res.data === undefined) {
      throw new Error(res.error?.message || fallback);
    }
    return res.data;
  }
}
