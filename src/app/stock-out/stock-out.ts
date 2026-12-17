import { ChangeDetectorRef, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService, StockInResponse, StockOutRequest, StockOutResponse } from '../services/inventory.service';
import { RequestResponse, RequestService, RequestSummary } from '../services/request.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { roundQty3dp, validateWholeQty } from '../shared/qty-validation';
import { TrackerHistoryItem, WorkflowTrackerComponent } from '../shared/workflow-tracker/workflow-tracker';

export interface StockOutRecord {
  STOCK_OUT_ID: number;
  OUT_DATE: string;
  ITEM_ID: number;
  ITEM_CODE: string;
  ITEM_NAME: string;
  STOCK_IN_ID: number;
  REQUEST_ID: number;
  OUT_BY: number | null;
  QUANTITY_OUT: number;
  RATE: number;
  TOTAL_VALUE: number;
}

export interface GroupedDispatchRequest {
  requestId: number;
  latestOutDate: string;
  outDatesLabel: string;
  issuedByLabel: string;
  totalQtyOut: number;
  totalValue: number;
  summaryLines: StockOutRecord[];
  lines: StockOutRecord[];
}

export interface AvailableBatch {
  STOCK_IN_ID: number;
  ITEM_ID: number;
  IN_DATE: string;
  REMAINING_QTY: number;
  RATE: number;
}

export interface StockOutDraftLine {
  ITEM_ID: number | null;
  STOCK_IN_ID: number | null;
  QUANTITY_OUT: number;
  MAX_QUANTITY_OUT: number;
  AVAILABLE_QTY: number | null;
  RATE: number;
  TOTAL_VALUE: number;
}

/**
 * Stock OUT view: issues approved/partial Material Requests via FIFO or selected Stock IN batches.
 */
@Component({
  selector: 'app-stock-out',
  standalone: true,
  imports: [CommonModule, FormsModule, WorkflowTrackerComponent],
  templateUrl: './stock-out.html',
  styleUrl: './stock-out.css'
})
export class StockOut implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private pendingQueryRequestId: number | null = null;
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly catalogService = inject(CatalogService);
  private readonly inventoryService = inject(InventoryService);
  private readonly requestService = inject(RequestService);

  activeView = signal<'issue' | 'records'>('issue');
  itemsCatalog = signal<Array<{ ITEM_ID: number; ITEM_CODE: string; ITEM_NAME: string; DEFAULT_RATE: number; CATALOG_QTY: number }>>([]);
  availableBatches = signal<AvailableBatch[]>([]);
  approvedRequests = signal<RequestSummary[]>([]);

  outDate = signal(this.todayIso());
  requestId = signal<number | null>(null);
  requestStatusFilter = signal<'ALL' | 'APPROVED' | 'PARTIALLY_ISSUED'>('ALL');
  outBy = signal<number | null>(this.authService.session()?.empCode ?? null);
  filterByItemMode = signal(false);

  lines = signal<StockOutDraftLine[]>([
    { ITEM_ID: null, STOCK_IN_ID: null, QUANTITY_OUT: 0, MAX_QUANTITY_OUT: 0, AVAILABLE_QTY: null, RATE: 0, TOTAL_VALUE: 0 }
  ]);

  records = signal<StockOutRecord[]>([]);
  stockInLookup = signal<Map<number, StockInResponse>>(new Map());
  vendorLookup = signal<Map<number, string>>(new Map());
  deptLookup = signal<Map<number, string>>(new Map());

  recordSearch = signal('');
  recordFromDate = signal('');
  recordToDate = signal('');
  recordEmpFilter = signal('');
  recordReqFilter = signal('');

  hasActiveRecordFilters = computed(() =>
    Boolean(
      this.recordSearch().trim() ||
        this.recordFromDate() ||
        this.recordToDate() ||
        this.recordEmpFilter().trim() ||
        this.recordReqFilter().trim()
    )
  );

  tracedGroup = signal<GroupedDispatchRequest | null>(null);
  tracedRequest = signal<RequestResponse | null>(null);
  tracedRequestLoading = signal(false);

  tracedHistory = computed<TrackerHistoryItem[]>(() => {
    const history = this.tracedRequest()?.history ?? [];
    return [...history]
      .sort((a, b) => a.id - b.id)
      .map((h) => {
        const isIssued = h.action === 'ISSUED' || h.action === 'PARTIAL_ISSUED' || h.action === 'PARTIALLY_ISSUED';
        const issueMode: 'fifo' | 'batch' | null = isIssued
          ? /batch\s*#?/i.test(h.remark ?? '')
            ? 'batch'
            : /fifo/i.test(h.remark ?? '')
              ? 'fifo'
              : null
          : null;
        return {
          ID: h.id,
          ACTION: h.action,
          ACTION_BY: h.actionBy,
          ACTION_BY_NAME: h.actionByName ?? null,
          ACTION_AT: h.actionAt,
          REMARK: h.remark ?? null,
          ISSUE_MODE: issueMode
        };
      });
  });

  filteredRecords = computed(() => {
    const q = this.recordSearch().trim().toLowerCase();
    const from = this.recordFromDate();
    const to = this.recordToDate();
    const empFilter = this.recordEmpFilter().trim().toLowerCase();
    const reqFilter = this.recordReqFilter().trim().toLowerCase();
    const batches = this.stockInLookup();

    return this.records().filter((r) => {
      if (empFilter && String(r.OUT_BY ?? '').toLowerCase() !== empFilter) return false;
      if (reqFilter && String(r.REQUEST_ID).toLowerCase() !== reqFilter) return false;
      if (from && r.OUT_DATE < from) return false;
      if (to && r.OUT_DATE > to) return false;
      if (!q) return true;
      const batch = batches.get(r.STOCK_IN_ID);
      const haystack = [
        String(r.STOCK_OUT_ID),
        r.ITEM_CODE,
        r.ITEM_NAME,
        String(r.STOCK_IN_ID),
        batch?.batchQrCode ?? '',
        batch?.invoiceNo ?? '',
        String(r.REQUEST_ID),
        r.OUT_BY !== null ? String(r.OUT_BY) : ''
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  });

  groupedDispatchRequests = computed<GroupedDispatchRequest[]>(() => {
    const groups = new Map<number, StockOutRecord[]>();
    for (const r of this.filteredRecords()) {
      const list = groups.get(r.REQUEST_ID);
      if (list) {
        list.push(r);
      } else {
        groups.set(r.REQUEST_ID, [r]);
      }
    }

    const result: GroupedDispatchRequest[] = [];
    for (const [requestId, lines] of groups.entries()) {
      const dates = Array.from(new Set(lines.map((l) => l.OUT_DATE).filter(Boolean))).sort();
      const latestOutDate = dates.length ? dates[dates.length - 1] : '';
      const outDatesLabel =
        dates.length <= 1 ? (dates[0] ?? '—') : `${dates[0]} → ${dates[dates.length - 1]}`;
      const empCodes = Array.from(
        new Set(lines.map((l) => l.OUT_BY).filter((e): e is number => e !== null && e !== undefined))
      );
      const issuedByLabel = empCodes.length ? empCodes.map((e) => `Emp ${e}`).join(', ') : '—';
      const totalQtyOut = lines.reduce((sum, l) => sum + (Number(l.QUANTITY_OUT) || 0), 0);
      const totalValue = lines.reduce((sum, l) => sum + (Number(l.TOTAL_VALUE) || 0), 0);

      // Merge identical (ITEM_ID, STOCK_IN_ID) rows for a clean table summary while keeping all raw lines for Trace
      const byItemBatch = new Map<string, StockOutRecord>();
      for (const l of lines) {
        const key = `${l.ITEM_ID}:${l.STOCK_IN_ID}`;
        const existing = byItemBatch.get(key);
        if (existing) {
          existing.QUANTITY_OUT += Number(l.QUANTITY_OUT) || 0;
          existing.TOTAL_VALUE += Number(l.TOTAL_VALUE) || 0;
        } else {
          byItemBatch.set(key, { ...l });
        }
      }

      result.push({
        requestId,
        latestOutDate,
        outDatesLabel,
        issuedByLabel,
        totalQtyOut,
        totalValue,
        summaryLines: Array.from(byItemBatch.values()),
        lines
      });
    }

    return result.sort(
      (a, b) => b.latestOutDate.localeCompare(a.latestOutDate) || b.requestId - a.requestId
    );
  });

  recordsTotalUnits = computed(() =>
    this.filteredRecords().reduce((sum, r) => sum + (Number(r.QUANTITY_OUT) || 0), 0)
  );

  recordsTotalValue = computed(() =>
    this.filteredRecords().reduce((sum, r) => sum + (Number(r.TOTAL_VALUE) || 0), 0)
  );

  recordsUniqueBatches = computed(() =>
    new Set(this.filteredRecords().map((r) => r.STOCK_IN_ID)).size
  );

  recordsUniqueRequests = computed(() =>
    new Set(this.filteredRecords().map((r) => r.REQUEST_ID)).size
  );

  submitting = signal(false);
  scanPulse = signal(false);
  dispatchCount = signal<number | null>(null);
  /** Cinematic dispatch phases: crates load -> truck departs -> next truck arrives. */
  dispatchPhase = signal<'idle' | 'loading' | 'departing' | 'arriving'>('idle');
  /** Number of crates drawn on the pallet (max 5, one per issued line). */
  crates = computed(() => {
    const n = this.dispatchPhase() === 'idle' ? this.lines().filter((l) => !!l.ITEM_ID).length : this.dispatchCount() ?? 0;
    return Array.from({ length: Math.min(n, 5) }, (_, i) => i);
  });
  private scanTimer?: ReturnType<typeof setTimeout>;
  private dispatchTimers: ReturnType<typeof setTimeout>[] = [];
  private quietSyncTimers: ReturnType<typeof setTimeout>[] = [];
  private readonly recentIssuesStorageKey = 'ims_stockout_recent_issues';
  private readonly recentIssuesTtlMs = 60_000;
  formError = signal('');
  successMessage = signal('');

  grandTotal = computed(() =>
    this.lines().reduce((sum, line) => sum + (Number(line.TOTAL_VALUE) || 0), 0)
  );

  ngOnInit(): void {
    this.route.data.subscribe((data) => {
      this.activeView.set(data['view'] === 'records' ? 'records' : 'issue');
      this.cdr.markForCheck();
    });
    // Auto-select Request ID when redirected from a workflow notification (?requestId=...).
    this.route.queryParamMap.subscribe((params) => {
      const reqId = Number(params.get('requestId'));
      if (reqId > 0) {
        this.pendingQueryRequestId = reqId;
        if (this.approvedRequests().some((r) => r.requestId === reqId)) {
          this.onRequestSelected(reqId);
          this.pendingQueryRequestId = null;
        }
      }
    });
    this.loadData();
  }

  loadData(): void {
    this.formError.set('');
    const emptyReqPage = { content: [] as RequestSummary[], page: 0, size: 50, totalElements: 0, totalPages: 1, last: true };
    forkJoin({
      itemsPage: this.catalogService.getItems('', 0, 100),
      stockOutPage: this.inventoryService.getStockOut(0, 200),
      stockInPage: this.inventoryService
        .getStockIn(0, 200)
        .pipe(catchError(() => of({ content: [] as StockInResponse[], page: 0, size: 200, totalElements: 0, totalPages: 1, last: true }))),
      vendors: this.catalogService.getVendors(false).pipe(catchError(() => of([]))),
      departments: this.catalogService.getDepartments().pipe(catchError(() => of([]))),
      approvedPage: this.requestService.getRequests('APPROVED', null, 0, 50),
      partialPage: this.requestService
        .getRequests('PARTIAL', null, 0, 50)
        .pipe(catchError(() => of(emptyReqPage))),
      partiallyIssuedPage: this.requestService
        .getRequests('PARTIALLY_ISSUED', null, 0, 50)
        .pipe(catchError(() => of(emptyReqPage)))
    }).subscribe({
      next: ({ itemsPage, stockOutPage, stockInPage, vendors, departments, approvedPage, partialPage, partiallyIssuedPage }) => {
        this.stockInLookup.set(new Map(stockInPage.content.map((b) => [b.stockInId, b])));
        this.vendorLookup.set(new Map(vendors.map((v) => [v.id, v.vendorName])));
        this.deptLookup.set(new Map(departments.map((d) => [d.id, d.departmentName])));
        const seenIds = new Set<number>();
        const mergedReqs = [...approvedPage.content, ...partialPage.content, ...partiallyIssuedPage.content].filter(
          (req) => {
            if (seenIds.has(req.requestId)) return false;
            if (req.status === 'ISSUED' || req.status === 'CANCELLED' || req.status === 'REJECTED') return false;
            seenIds.add(req.requestId);
            return true;
          }
        );
        this.approvedRequests.set(mergedReqs);
        this.preloadRequestDetails(mergedReqs);
        this.scheduleQuietSyncIfNeeded(mergedReqs);
        this.itemsCatalog.set(
          itemsPage.content.map((it) => ({
            ITEM_ID: it.id,
            ITEM_CODE: it.itemCode,
            ITEM_NAME: it.itemName,
            DEFAULT_RATE: it.lastPurchasePrice ?? it.costPrice ?? 0,
            CATALOG_QTY: it.quantity ?? 0
          }))
        );
        this.records.set(stockOutPage.content.map((r) => this.mapRecord(r)));
        this.filterByItemMode.set(false);
        this.requestId.set(null);
        this.lines.set([
          { ITEM_ID: null, STOCK_IN_ID: null, QUANTITY_OUT: 0, MAX_QUANTITY_OUT: 0, AVAILABLE_QTY: null, RATE: 0, TOTAL_VALUE: 0 }
        ]);
        if (this.pendingQueryRequestId && mergedReqs.some((r) => r.requestId === this.pendingQueryRequestId)) {
          const reqId = this.pendingQueryRequestId;
          this.pendingQueryRequestId = null;
          this.onRequestSelected(reqId);
        }
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load Dispatch data.');
        this.cdr.markForCheck();
      }
    });
  }

  private requestDetailsMap = new Map<number, RequestResponse>();
  private requestDetailsVersion = signal(0);

  /** Filters out any completely fulfilled requests, then applies status chips and item-first filtering. */
  readonly unfulfilledRequests = computed(() => {
    this.requestDetailsVersion();
    return this.approvedRequests().filter((req) => {
      if (req.status === 'ISSUED' || req.status === 'CANCELLED' || req.status === 'REJECTED') return false;
      const detail = this.requestDetailsMap.get(req.requestId);
      if (!detail) return true;
      return (
        detail.items?.some(
          (it) => Math.max(0, (it.approvedQty || it.requestQty) - it.issuedQty) > 0
        ) ?? false
      );
    });
  });

  readonly requestFilterCounts = computed(() => {
    const list = this.unfulfilledRequests();
    const approved = list.filter((r) => r.status === 'APPROVED').length;
    const partial = list.filter((r) => r.status === 'PARTIAL' || r.status === 'PARTIALLY_ISSUED').length;
    return { all: list.length, approved, partial };
  });

  readonly filteredApprovedRequests = computed(() => {
    const statusFilter = this.requestStatusFilter();
    const byStatus = this.unfulfilledRequests().filter((req) => {
      if (statusFilter === 'APPROVED') return req.status === 'APPROVED';
      if (statusFilter === 'PARTIALLY_ISSUED') {
        return req.status === 'PARTIAL' || req.status === 'PARTIALLY_ISSUED';
      }
      return true;
    });

    if (!this.filterByItemMode()) return byStatus;

    const selectedIds = this.lines()
      .map((l) => Number(l.ITEM_ID))
      .filter((id) => id > 0);
    if (selectedIds.length === 0) return byStatus;

    return byStatus.filter((req) => {
      const detail = this.requestDetailsMap.get(req.requestId);
      if (!detail) return true;
      return (
        detail.items?.some(
          (it) => selectedIds.includes(it.stockId) && Math.max(0, (it.approvedQty || it.requestQty) - it.issuedQty) > 0
        ) ?? false
      );
    });
  });

  setRequestStatusFilter(filter: 'ALL' | 'APPROVED' | 'PARTIALLY_ISSUED'): void {
    this.requestStatusFilter.set(filter);
    const currentId = this.requestId();
    if (currentId && !this.filteredApprovedRequests().some((r) => r.requestId === currentId)) {
      this.onRequestSelected(null);
    }
  }

  /** Triggers a brief GPU-only scanner-beam sweep when a Request ID populates the form. */
  private triggerScanSweep(): void {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanPulse.set(false);
    requestAnimationFrame(() => {
      this.scanPulse.set(true);
      this.scanTimer = setTimeout(() => this.scanPulse.set(false), 750);
    });
  }

  /**
   * Cinematic dispatch sequence on the Stock OUT road:
   * 1) loading  – crates hop from the pallet into the cargo bay, truck squats on each load
   * 2) departing – brake lights off, engine revs, truck accelerates out (ease-in, pitch, dust, light streaks)
   * 3) arriving  – the next truck rolls in from the left and brakes to a stop at the bay
   */
  private triggerDispatchTruck(count: number): void {
    this.dispatchTimers.forEach(clearTimeout);
    this.dispatchTimers = [];
    this.dispatchPhase.set('idle');
    this.dispatchCount.set(null);

    const crateCount = Math.min(count, 5);
    const loadMs = 900 + crateCount * 380 + 300;
    const departMs = 4000;
    const arriveMs = 2000;

    requestAnimationFrame(() => {
      this.dispatchCount.set(count);
      this.dispatchPhase.set('loading');
      this.dispatchTimers.push(setTimeout(() => this.dispatchPhase.set('departing'), loadMs));
      this.dispatchTimers.push(setTimeout(() => this.dispatchPhase.set('arriving'), loadMs + departMs));
      this.dispatchTimers.push(
        setTimeout(() => {
          this.dispatchPhase.set('idle');
          this.dispatchCount.set(null);
        }, loadMs + departMs + arriveMs)
      );
    });
  }

  ngOnDestroy(): void {
    this.dispatchTimers.forEach(clearTimeout);
    this.quietSyncTimers.forEach(clearTimeout);
    if (this.scanTimer) clearTimeout(this.scanTimer);
  }

  private preloadRequestDetails(reqs: RequestSummary[]): void {
    if (reqs.length === 0) {
      this.requestDetailsMap.clear();
      this.requestDetailsVersion.update((v) => v + 1);
      return;
    }
    forkJoin(
      reqs.map((r) => this.requestService.getRequestById(r.requestId).pipe(catchError(() => of(null))))
    ).subscribe((details) => {
      this.requestDetailsMap.clear();
      for (const d of details) {
        if (d) {
          this.requestDetailsMap.set(d.requestId, this.applyRecentIssueFloor(d));
        }
      }
      this.requestDetailsVersion.update((v) => v + 1);
      this.cdr.markForCheck();
    });
  }

  /** Populates draft rows from the selected request's remaining unissued items and clears item-first filtering. */
  onRequestSelected(reqId: number | null): void {
    this.filterByItemMode.set(false);
    const id = Number(reqId);
    if (!id || id <= 0) {
      this.requestId.set(null);
      this.lines.set([
        { ITEM_ID: null, STOCK_IN_ID: null, QUANTITY_OUT: 0, MAX_QUANTITY_OUT: 0, AVAILABLE_QTY: null, RATE: 0, TOTAL_VALUE: 0 }
      ]);
      return;
    }
    this.requestId.set(id);

    this.requestService.getRequestById(id).subscribe({
      next: (detail) => {
        const syncedDetail = this.applyRecentIssueFloor(detail);
        this.requestDetailsMap.set(syncedDetail.requestId, syncedDetail);
        this.requestDetailsVersion.update((v) => v + 1);
        const remainingItems = (syncedDetail.items ?? []).filter(
          (it) => Math.max(0, (it.approvedQty || it.requestQty) - it.issuedQty) > 0
        );
        if (remainingItems.length === 0) {
          this.lines.set([]);
          this.cdr.markForCheck();
          return;
        }
        this.lines.set(
          remainingItems.map((it) => {
            const remQty = roundQty3dp((it.approvedQty || it.requestQty) - it.issuedQty);
            return {
              ITEM_ID: it.stockId,
              STOCK_IN_ID: null,
              QUANTITY_OUT: remQty,
              MAX_QUANTITY_OUT: remQty,
              AVAILABLE_QTY: null,
              RATE: 0,
              TOTAL_VALUE: 0
            };
          })
        );
        remainingItems.forEach((it, idx) => this.onItemSelected(idx, it.stockId, false));
        this.triggerScanSweep();
        this.cdr.markForCheck();
      },
      error: () => this.cdr.markForCheck()
    });
  }

  goBack() {
    this.router.navigate(['/dashboard']);
  }

  goToRecords() {
    this.router.navigate(['/stock-out/records']);
  }

  goToIssue() {
    this.router.navigate(['/stock-out']);
  }

  getBatchMeta(stockInId: number): StockInResponse | undefined {
    return this.stockInLookup().get(stockInId);
  }

  getVendorName(vendorId: number | undefined | null): string {
    if (!vendorId) return '—';
    return this.vendorLookup().get(vendorId) ?? `Vendor ${vendorId}`;
  }

  getDepartmentName(deptId: number | undefined | null, fallbackName?: string | null): string {
    if (fallbackName && !/^Dept\s*#?\d+$/i.test(fallbackName.trim())) return fallbackName;
    if (!deptId) return '—';
    return this.deptLookup().get(deptId) ?? fallbackName ?? `Dept ${deptId}`;
  }

  resetRecordFilters(): void {
    this.recordSearch.set('');
    this.recordFromDate.set('');
    this.recordToDate.set('');
    this.recordEmpFilter.set('');
    this.recordReqFilter.set('');
  }

  openTraceModal(group: GroupedDispatchRequest): void {
    this.tracedGroup.set(group);
    const cached = this.requestDetailsMap.get(group.requestId);
    if (cached) {
      this.tracedRequest.set(cached);
      this.tracedRequestLoading.set(false);
      return;
    }
    this.tracedRequest.set(null);
    this.tracedRequestLoading.set(true);
    this.requestService.getRequestById(group.requestId).subscribe({
      next: (detail) => {
        this.requestDetailsMap.set(detail.requestId, detail);
        this.tracedRequest.set(detail);
        this.tracedRequestLoading.set(false);
        this.cdr.markForCheck();
      },
      error: () => {
        this.tracedRequestLoading.set(false);
        this.cdr.markForCheck();
      }
    });
  }

  closeTraceModal(): void {
    this.tracedGroup.set(null);
    this.tracedRequest.set(null);
    this.tracedRequestLoading.set(false);
  }

  getCatalogQty(itemId: number | null): number {
    if (!itemId) return 0;
    return this.itemsCatalog().find((it) => it.ITEM_ID === Number(itemId))?.CATALOG_QTY ?? 0;
  }

  getBatchesForItem(itemId: number | null): AvailableBatch[] {
    if (!itemId) return [];
    return this.availableBatches()
      .filter((b) => b.ITEM_ID === Number(itemId) && b.REMAINING_QTY > 0)
      .sort((a, b) => a.IN_DATE.localeCompare(b.IN_DATE));
  }

  removeLine(index: number) {
    if (this.lines().length <= 1) return;
    this.lines.update((list) => list.filter((_, i) => i !== index));
  }

  onItemSelected(index: number, itemIdValue: number | null, syncRequest = true) {
    if (syncRequest) {
      this.filterByItemMode.set(!!itemIdValue);
    }
    let matchedQty: number | null = null;

    if (itemIdValue) {
      const id = Number(itemIdValue);
      const currentReqId = this.requestId();
      const currentDetail = currentReqId ? this.requestDetailsMap.get(currentReqId) : undefined;
      const currentItem = currentDetail?.items?.find((it) => it.stockId === id);

      if (currentItem) {
        matchedQty = Math.max(0, (currentItem.approvedQty || currentItem.requestQty) - currentItem.issuedQty);
      } else if (syncRequest) {
        const match = this.findMatchingRequestForItem(id);
        if (match) {
          this.requestId.set(match.requestId);
          matchedQty = match.remainingQty;
        } else if (this.requestDetailsMap.size > 0) {
          this.requestId.set(null);
          matchedQty = 0;
        }
      }
    } else {
      matchedQty = 0;
    }

    this.lines.update((list) =>
      list.map((line, i) =>
        i === index
          ? {
              ...line,
              ITEM_ID: itemIdValue,
              STOCK_IN_ID: null,
              QUANTITY_OUT: matchedQty !== null ? matchedQty : line.QUANTITY_OUT,
              MAX_QUANTITY_OUT: matchedQty !== null ? matchedQty : line.MAX_QUANTITY_OUT,
              AVAILABLE_QTY: null,
              RATE: 0,
              TOTAL_VALUE: 0
            }
          : line
      )
    );

    if (itemIdValue) {
      const id = Number(itemIdValue);
      this.inventoryService.getAvailableBatches(id).subscribe({
        next: (batches) => {
          const mapped: AvailableBatch[] = batches.map((b) => ({
            STOCK_IN_ID: b.stockInId,
            ITEM_ID: b.itemId,
            IN_DATE: b.inDate,
            REMAINING_QTY: b.remainingQty,
            RATE: b.rate
          }));
          this.availableBatches.update((all) => [
            ...all.filter((b) => b.ITEM_ID !== id),
            ...mapped
          ]);
          const totalAvail = mapped.reduce((sum, b) => sum + (b.REMAINING_QTY > 0 ? b.REMAINING_QTY : 0), 0);
          this.lines.update((list) =>
            list.map((line, i) => {
              if (i !== index) return line;
              const cappedQty =
                totalAvail > 0 && line.MAX_QUANTITY_OUT > 0
                  ? Math.min(line.MAX_QUANTITY_OUT, totalAvail)
                  : line.QUANTITY_OUT;
              const pricing = this.computeBatchRateAndTotal(id, line.STOCK_IN_ID, cappedQty);
              return {
                ...line,
                AVAILABLE_QTY: totalAvail,
                QUANTITY_OUT: cappedQty,
                RATE: pricing.rate,
                TOTAL_VALUE: pricing.total
              };
            })
          );
          this.cdr.markForCheck();
        },
        error: (err: Error) => {
          this.formError.set(err.message || 'Unable to load available stock batches.');
          this.cdr.markForCheck();
        }
      });
    }
  }

  private findMatchingRequestForItem(itemId: number): { requestId: number; remainingQty: number } | null {
    for (const req of this.approvedRequests()) {
      const detail = this.requestDetailsMap.get(req.requestId);
      const unissued = detail?.items?.find(
        (it) => it.stockId === itemId && Math.max(0, (it.approvedQty || it.requestQty) - it.issuedQty) > 0
      );
      if (unissued) {
        return {
          requestId: req.requestId,
          remainingQty: roundQty3dp((unissued.approvedQty || unissued.requestQty) - unissued.issuedQty)
        };
      }
    }
    for (const req of this.approvedRequests()) {
      const detail = this.requestDetailsMap.get(req.requestId);
      const anyMatch = detail?.items?.find((it) => it.stockId === itemId);
      if (anyMatch) {
        return { requestId: req.requestId, remainingQty: 0 };
      }
    }
    return null;
  }

  onQuantityChange(index: number, value: number) {
    const qty = Math.max(0, Number(value) || 0);
    this.lines.update((list) =>
      list.map((line, i) => {
        if (i !== index) return line;
        const pricing = this.computeBatchRateAndTotal(line.ITEM_ID, line.STOCK_IN_ID, qty);
        return {
          ...line,
          QUANTITY_OUT: qty,
          RATE: pricing.rate,
          TOTAL_VALUE: pricing.total
        };
      })
    );
  }

  onBatchSelected(index: number, batchIdValue: number | null) {
    this.lines.update((list) =>
      list.map((line, i) => {
        if (i !== index) return line;
        const pricing = this.computeBatchRateAndTotal(line.ITEM_ID, batchIdValue, line.QUANTITY_OUT);
        return {
          ...line,
          STOCK_IN_ID: batchIdValue,
          RATE: pricing.rate,
          TOTAL_VALUE: pricing.total
        };
      })
    );
  }

  /** Computes effective rate & total from either the chosen batch or FIFO allocation across available batches. */
  private computeBatchRateAndTotal(
    itemId: number | null,
    batchId: number | null,
    qtyOut: number
  ): { rate: number; total: number } {
    if (!itemId || qtyOut <= 0) return { rate: 0, total: 0 };

    if (batchId) {
      const batch = this.availableBatches().find((b) => b.STOCK_IN_ID === Number(batchId));
      if (!batch) return { rate: 0, total: 0 };
      const rate = Number(batch.RATE) || 0;
      return { rate, total: Math.round(qtyOut * rate * 100) / 100 };
    }

    const fifoBatches = this.getBatchesForItem(itemId);
    if (fifoBatches.length === 0) return { rate: 0, total: 0 };

    let remainingToAllocate = qtyOut;
    let totalCost = 0;
    let allocatedQty = 0;
    for (const batch of fifoBatches) {
      if (remainingToAllocate <= 0) break;
      const take = Math.min(remainingToAllocate, batch.REMAINING_QTY);
      totalCost += take * (Number(batch.RATE) || 0);
      allocatedQty += take;
      remainingToAllocate -= take;
    }

    if (allocatedQty <= 0) return { rate: 0, total: 0 };
    const effectiveRate = Math.round((totalCost / allocatedQty) * 100) / 100;
    return {
      rate: effectiveRate,
      total: Math.round(totalCost * 100) / 100
    };
  }

  trackByIndex(index: number): number {
    return index;
  }

  /** Validates availability, request limits, and 2dp precision before issuing stock (guarded against double-submit). */
  submitStockOut() {
    if (this.submitting()) return;
    this.formError.set('');
    this.successMessage.set('');

    if (!this.outDate()) {
      this.formError.set('Out Date is mandatory.');
      return;
    }
    if (!this.requestId() || Number(this.requestId()) <= 0) {
      this.formError.set('Request ID must be a positive number.');
      return;
    }

    const currentLines = this.lines();
    if (currentLines.length === 0) {
      this.formError.set('No remaining items to issue for this request.');
      return;
    }
    for (let i = 0; i < currentLines.length; i++) {
      const l = currentLines[i];
      if (!l.ITEM_ID) {
        this.formError.set(`Row ${i + 1}: Item is mandatory.`);
        return;
      }
      if (l.AVAILABLE_QTY === 0) {
        const catalogQty = this.getCatalogQty(l.ITEM_ID);
        this.formError.set(
          catalogQty > 0
            ? `Row ${i + 1}: Catalog shows ${catalogQty} in stock, but 0 active/unexpired batches are available in Stock IN. Check batch expiry or Stock IN records.`
            : `Row ${i + 1}: Item is out of stock (0 available). Remove this row (×) to issue the remaining in-stock items.`
        );
        return;
      }
      const qtyErr = validateWholeQty(l.QUANTITY_OUT, `Row ${i + 1}: Quantity Out`, 10, false);
      if (qtyErr) {
        this.formError.set(qtyErr);
        return;
      }
      if (l.MAX_QUANTITY_OUT > 0 && l.QUANTITY_OUT > l.MAX_QUANTITY_OUT) {
        this.formError.set(
          `Row ${i + 1}: Quantity Out (${l.QUANTITY_OUT}) cannot exceed remaining approved quantity (${l.MAX_QUANTITY_OUT}).`
        );
        return;
      }
      if (l.AVAILABLE_QTY !== null && l.QUANTITY_OUT > l.AVAILABLE_QTY) {
        this.formError.set(
          `Row ${i + 1}: Quantity Out (${l.QUANTITY_OUT}) exceeds total available stock (${l.AVAILABLE_QTY}).`
        );
        return;
      }
      if (l.STOCK_IN_ID) {
        const batch = this.availableBatches().find((b) => b.STOCK_IN_ID === Number(l.STOCK_IN_ID));
        if (batch && l.QUANTITY_OUT > batch.REMAINING_QTY) {
          this.formError.set(
            `Row ${i + 1}: Quantity Out (${l.QUANTITY_OUT}) exceeds batch ${batch.STOCK_IN_ID} remaining (${batch.REMAINING_QTY}).`
          );
          return;
        }
      }
    }

    const payload: StockOutRequest = {
      outDate: this.outDate() || undefined,
      requestId: Number(this.requestId()),
      items: currentLines.map((l) => ({
        itemId: Number(l.ITEM_ID),
        stockInId: l.STOCK_IN_ID ? Number(l.STOCK_IN_ID) : null,
        quantityOut: Number(l.QUANTITY_OUT)
      }))
    };

    const reqId = Number(this.requestId());
    const manualByItem = new Map<number, boolean>(
      currentLines.map((l) => [Number(l.ITEM_ID), Boolean(l.STOCK_IN_ID)])
    );

    this.submitting.set(true);
    this.inventoryService.issueStock(payload).subscribe({
      next: (created) => {
        this.saveIssuedBatchMeta(reqId, created, manualByItem);
        this.recordOptimisticIssue(reqId, currentLines);
        this.submitting.set(false);
        this.successMessage.set(`${created.length} Dispatch line(s) issued successfully.`);
        this.triggerDispatchTruck(created.length);
        this.loadData();
      },
      error: (err: Error) => {
        this.submitting.set(false);
        this.formError.set(err.message || 'Failed to issue stock.');
      }
    });
  }

  /**
   * Immediately records issued quantities in-memory and in sessionStorage so a request
   * whose backend status is still propagating disappears from the Request ID dropdown right away.
   */
  private recordOptimisticIssue(requestId: number, issuedLines: StockOutDraftLine[]): void {
    const issuedByItem = new Map<number, number>();
    for (const line of issuedLines) {
      const itemId = Number(line.ITEM_ID);
      const qty = Number(line.QUANTITY_OUT) || 0;
      if (itemId > 0 && qty > 0) {
        issuedByItem.set(itemId, roundQty3dp((issuedByItem.get(itemId) ?? 0) + qty));
      }
    }
    if (issuedByItem.size === 0) return;

    const existingDetail = this.requestDetailsMap.get(requestId);
    const floorItems: Record<string, number> = {};

    if (existingDetail) {
      const updatedItems = (existingDetail.items ?? []).map((it) => {
        const delta = issuedByItem.get(it.stockId) ?? 0;
        const nextIssued = roundQty3dp((Number(it.issuedQty) || 0) + delta);
        if (delta > 0) {
          floorItems[String(it.stockId)] = nextIssued;
        }
        return { ...it, issuedQty: nextIssued };
      });
      this.requestDetailsMap.set(requestId, { ...existingDetail, items: updatedItems });
      this.requestDetailsVersion.update((v) => v + 1);
    } else {
      for (const [itemId, qty] of issuedByItem.entries()) {
        floorItems[String(itemId)] = qty;
      }
    }

    const store = this.readRecentIssuesMap();
    const prevItems = store[String(requestId)]?.items ?? {};
    for (const [key, val] of Object.entries(prevItems)) {
      if (!(key in floorItems)) {
        floorItems[key] = val;
      } else {
        floorItems[key] = Math.max(floorItems[key], val);
      }
    }
    store[String(requestId)] = {
      expiresAt: Date.now() + this.recentIssuesTtlMs,
      items: floorItems
    };
    this.writeRecentIssuesMap(store);
  }

  private applyRecentIssueFloor(detail: RequestResponse): RequestResponse {
    const store = this.readRecentIssuesMap();
    const entry = store[String(detail.requestId)];
    if (!entry) return detail;

    let backendCaughtUp = detail.status === 'ISSUED' || detail.status === 'CANCELLED' || detail.status === 'REJECTED';
    if (!backendCaughtUp) {
      backendCaughtUp = Object.entries(entry.items).every(([itemIdStr, minIssued]) => {
        const item = detail.items?.find((it) => it.stockId === Number(itemIdStr));
        return !item || (Number(item.issuedQty) || 0) >= minIssued;
      });
    }

    if (backendCaughtUp) {
      delete store[String(detail.requestId)];
      this.writeRecentIssuesMap(store);
      return detail;
    }

    return {
      ...detail,
      items: (detail.items ?? []).map((it) => {
        const floor = entry.items[String(it.stockId)];
        if (floor === undefined) return it;
        return { ...it, issuedQty: Math.max(Number(it.issuedQty) || 0, floor) };
      })
    };
  }

  private readRecentIssuesMap(): Record<string, { expiresAt: number; items: Record<string, number> }> {
    try {
      const raw = sessionStorage.getItem(this.recentIssuesStorageKey);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as Record<string, { expiresAt: number; items: Record<string, number> }>;
      const now = Date.now();
      const cleaned: Record<string, { expiresAt: number; items: Record<string, number> }> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v.expiresAt === 'number' && v.expiresAt > now && v.items) {
          cleaned[k] = v;
        }
      }
      return cleaned;
    } catch {
      return {};
    }
  }

  private writeRecentIssuesMap(map: Record<string, { expiresAt: number; items: Record<string, number> }>): void {
    try {
      if (Object.keys(map).length === 0) {
        sessionStorage.removeItem(this.recentIssuesStorageKey);
      } else {
        sessionStorage.setItem(this.recentIssuesStorageKey, JSON.stringify(map));
      }
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  /** Re-syncs request statuses quietly in the background if a recently-issued request is still pending backend propagation. */
  private scheduleQuietSyncIfNeeded(reqs: RequestSummary[]): void {
    this.quietSyncTimers.forEach(clearTimeout);
    this.quietSyncTimers = [];
    const store = this.readRecentIssuesMap();
    const hasPendingSync = reqs.some((r) => Boolean(store[String(r.requestId)]));
    if (!hasPendingSync) return;

    for (const delayMs of [1500, 3500]) {
      this.quietSyncTimers.push(
        setTimeout(() => this.refreshRequestsQuietly(), delayMs)
      );
    }
  }

  private refreshRequestsQuietly(): void {
    const emptyReqPage = { content: [] as RequestSummary[], page: 0, size: 50, totalElements: 0, totalPages: 1, last: true };
    forkJoin({
      approvedPage: this.requestService.getRequests('APPROVED', null, 0, 50).pipe(catchError(() => of(emptyReqPage))),
      partialPage: this.requestService.getRequests('PARTIAL', null, 0, 50).pipe(catchError(() => of(emptyReqPage))),
      partiallyIssuedPage: this.requestService
        .getRequests('PARTIALLY_ISSUED', null, 0, 50)
        .pipe(catchError(() => of(emptyReqPage)))
    }).subscribe(({ approvedPage, partialPage, partiallyIssuedPage }) => {
      const seenIds = new Set<number>();
      const mergedReqs = [...approvedPage.content, ...partialPage.content, ...partiallyIssuedPage.content].filter(
        (req) => {
          if (seenIds.has(req.requestId)) return false;
          if (req.status === 'ISSUED' || req.status === 'CANCELLED' || req.status === 'REJECTED') return false;
          seenIds.add(req.requestId);
          return true;
        }
      );
      this.approvedRequests.set(mergedReqs);
      this.preloadRequestDetails(mergedReqs);
      this.cdr.markForCheck();
    });
  }

  private saveIssuedBatchMeta(
    requestId: number,
    created: StockOutResponse[],
    manualByItem: Map<number, boolean>
  ): void {
    try {
      const raw = localStorage.getItem('ims_stockout_batch_meta');
      const map: Record<
        string,
        Array<{ stockInId: number; itemName: string; quantityOut: number; manualBatch: boolean }>
      > = raw ? JSON.parse(raw) : {};
      const entries = created.map((c) => ({
        stockInId: c.stockInId,
        itemName: c.itemName,
        quantityOut: c.quantityOut,
        manualBatch: manualByItem.get(c.itemId) ?? false
      }));
      const prev = Array.isArray(map[String(requestId)]) ? map[String(requestId)] : [];
      map[String(requestId)] = [...prev, ...entries];
      const keys = Object.keys(map);
      if (keys.length > 100) {
        delete map[keys[0]];
      }
      localStorage.setItem('ims_stockout_batch_meta', JSON.stringify(map));
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }

  private mapRecord(r: StockOutResponse): StockOutRecord {
    return {
      STOCK_OUT_ID: r.stockOutId,
      OUT_DATE: r.outDate,
      ITEM_ID: r.itemId,
      ITEM_CODE: r.itemCode,
      ITEM_NAME: r.itemName,
      STOCK_IN_ID: r.stockInId,
      REQUEST_ID: r.requestId,
      OUT_BY: r.outBy,
      QUANTITY_OUT: r.quantityOut,
      RATE: r.rate,
      TOTAL_VALUE: r.totalValue
    };
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  exportExcel() {
    const batches = this.stockInLookup();
    const rows = this.groupedDispatchRequests().flatMap((grp) =>
      grp.lines.map((r) => {
        const batch = batches.get(r.STOCK_IN_ID);
        return {
          'Request ID': r.REQUEST_ID,
          'Out Date': r.OUT_DATE,
          'Item Code': r.ITEM_CODE,
          'Item Name': r.ITEM_NAME,
          'Batch ID (Stock IN)': r.STOCK_IN_ID,
          'Batch QR': batch?.batchQrCode ?? '',
          'Batch In Date': batch?.inDate ?? '',
          'Batch Expiry': batch?.expiryDate ?? '',
          'Batch Status': batch?.batchStatus ?? '',
          Vendor: batch ? this.getVendorName(batch.vendorId) : '',
          'Invoice No': batch?.invoiceNo ?? '',
          'Issued By (Emp Code)': r.OUT_BY ?? '',
          'Quantity Out': r.QUANTITY_OUT,
          'Rate (INR)': r.RATE,
          'Total Value (INR)': r.TOTAL_VALUE
        };
      })
    );
    exportRowsToExcel(rows, 'Dispatch Records', 'dispatch_records');
  }
}