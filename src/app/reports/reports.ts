import { ChangeDetectorRef, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuditService, DashboardAnalyticsResponse } from '../services/audit.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService, StockInResponse, StockLedgerRow } from '../services/inventory.service';
import { SmoothScrollService } from '../services/smooth-scroll.service';
import { exportRowsToExcel } from '../shared/excel-export';

export interface ExpiredBatchRow {
  stockInId: number;
  batchQrCode: string;
  itemId: number;
  itemCode: string;
  itemName: string;
  inDate: string;
  expiryDate: string;
  quantityIn: number;
  expiredQty: number;
  rate: number;
  lossValue: number;
  batchStatus: string;
}

/**
 * Reports & Management Analytics view: Current Stock Ledger, Expired Batches, consumption analytics & Excel exports.
 */
@Component({
  selector: 'app-reports',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './reports.html',
  styleUrl: './reports.css'
})
export class Reports implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly inventoryService = inject(InventoryService);
  private readonly auditService = inject(AuditService);
  private readonly catalogService = inject(CatalogService);
  private readonly smoothScroll = inject(SmoothScrollService);

  ledger = signal<StockLedgerRow[]>([]);
  expiredBatches = signal<ExpiredBatchRow[]>([]);
  analytics = signal<DashboardAnalyticsResponse>({
    categoryConsumption: [],
    departmentConsumption: [],
    monthlyUsage: []
  });
  loading = signal(false);
  loadError = signal('');

  maxCategoryQty = computed(() =>
    Math.max(1, ...this.analytics().categoryConsumption.map((c) => c.quantity))
  );

  maxDeptQty = computed(() =>
    Math.max(1, ...this.analytics().departmentConsumption.map((d) => d.quantity))
  );

  topDepartment = computed(() => {
    const list = this.analytics().departmentConsumption;
    if (!list.length) return null;
    return [...list].sort((a, b) => b.quantity - a.quantity)[0];
  });

  expiredByItem = computed(() => {
    const map = new Map<number, number>();
    for (const b of this.expiredBatches()) {
      map.set(b.itemId, (map.get(b.itemId) ?? 0) + b.expiredQty);
    }
    return map;
  });

  totalExpiredUnits = computed(() =>
    this.expiredBatches().reduce((sum, b) => sum + b.expiredQty, 0)
  );

  totalExpiredValue = computed(() =>
    this.expiredBatches().reduce((sum, b) => sum + b.lossValue, 0)
  );

  ngOnInit(): void {
    this.smoothScroll.acquire('reports');
    this.loadReports();
  }

  ngOnDestroy(): void {
    this.smoothScroll.release('reports');
  }

  /** Loads stock ledger, analytics, and department master (to resolve any fallback Dept #<id> labels). */
  loadReports(): void {
    this.loading.set(true);
    this.loadError.set('');

    forkJoin({
      ledgerPage: this.inventoryService.getStockLedger(0, 100),
      stockInPage: this.inventoryService
        .getStockIn(0, 200)
        .pipe(catchError(() => of({ content: [] as StockInResponse[], page: 0, size: 200, totalElements: 0, totalPages: 1, last: true }))),
      analytics: this.auditService.getDashboardAnalytics(),
      departments: this.catalogService.getDepartments().pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ ledgerPage, stockInPage, analytics, departments }) => {
        const deptMap = new Map(departments.map((dep) => [dep.id, dep.departmentName]));
        const resolvedAnalytics: DashboardAnalyticsResponse = {
          ...analytics,
          departmentConsumption: analytics.departmentConsumption.map((d) => {
            const rawName = (d.departmentName ?? '').trim();
            const resolvedName =
              !rawName || /^Dept\s*#?\d+$/i.test(rawName)
                ? deptMap.get(d.departmentId) || rawName || `Department ${d.departmentId}`
                : rawName;
            return { ...d, departmentName: resolvedName };
          })
        };
        const expired = stockInPage.content
          .filter((b) => (b.batchStatus ?? '').toUpperCase() === 'EXPIRED' || (b.expiredQty ?? 0) > 0)
          .map((b) => {
            const expiredQty = b.expiredQty ?? 0;
            const rate = b.rate ?? 0;
            return {
              stockInId: b.stockInId,
              batchQrCode: b.batchQrCode,
              itemId: b.itemId,
              itemCode: b.itemCode,
              itemName: b.itemName,
              inDate: b.inDate,
              expiryDate: b.expiryDate ?? '—',
              quantityIn: b.quantityIn,
              expiredQty,
              rate,
              lossValue: expiredQty * rate,
              batchStatus: (b.batchStatus ?? 'EXPIRED').toUpperCase()
            };
          })
          .sort((a, b) => b.expiryDate.localeCompare(a.expiryDate) || b.stockInId - a.stockInId);

        this.ledger.set(ledgerPage.content);
        this.expiredBatches.set(expired);
        this.analytics.set(resolvedAnalytics);
        this.loading.set(false);
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.loading.set(false);
        this.loadError.set(err.message || 'Unable to load reports.');
        this.cdr.markForCheck();
      }
    });
  }

  goBack(): void {
    this.router.navigate(['/dashboard']);
  }

  formatStatus(status: StockLedgerRow['status']): string {
    switch (status) {
      case 'IN_STOCK':
        return 'In Stock';
      case 'LOW_STOCK':
        return 'Low Stock';
      case 'OUT_OF_STOCK':
        return 'Out of Stock';
      case 'BLOCKED':
        return 'Blocked';
    }
  }

  getRowExpiredQty(row: StockLedgerRow): number {
    return row.expiredQty ?? this.expiredByItem().get(row.itemId) ?? 0;
  }

  exportLedgerExcel(): void {
    const rows = this.ledger().map((r) => ({
      'Item Code': r.itemCode,
      'Item Name': r.itemName,
      'Total IN': r.totalIn,
      'Total OUT': r.totalOut,
      Expired: this.getRowExpiredQty(r),
      'Closing Stock': r.closingStock,
      'Min Stock Level': r.minStockLevel,
      Status: this.formatStatus(r.status)
    }));
    exportRowsToExcel(rows, 'Current Stock Ledger', 'current_stock_ledger');
  }

  exportExpiredExcel(): void {
    const rows = this.expiredBatches().map((b) => ({
      'Batch ID': b.stockInId,
      'Batch QR': b.batchQrCode,
      'Item Code': b.itemCode,
      'Item Name': b.itemName,
      'In Date': b.inDate,
      'Expiry Date': b.expiryDate,
      'Qty IN': b.quantityIn,
      'Expired Qty': b.expiredQty,
      'Rate (INR)': b.rate,
      'Loss Value (INR)': b.lossValue,
      Status: b.batchStatus
    }));
    exportRowsToExcel(rows, 'Expired Batches', 'expired_batches_report');
  }

  exportMonthlyExcel(): void {
    const rows = this.analytics().monthlyUsage.map((m) => ({
      Month: m.month,
      'Total IN Qty': m.inQty,
      'Total OUT Qty': m.outQty,
      'OUT Value (INR)': m.outValue
    }));
    exportRowsToExcel(rows, 'Monthly Usage', 'monthly_usage_report');
  }
}
