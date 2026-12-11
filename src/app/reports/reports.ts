import { ChangeDetectorRef, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuditService, DashboardAnalyticsResponse } from '../services/audit.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService, StockLedgerRow } from '../services/inventory.service';
import { SmoothScrollService } from '../services/smooth-scroll.service';
import { exportRowsToExcel } from '../shared/excel-export';

/**
 * Reports & Management Analytics view: Current Stock Ledger, category/department consumption, monthly usage & Excel exports.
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
      analytics: this.auditService.getDashboardAnalytics(),
      departments: this.catalogService.getDepartments().pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ ledgerPage, analytics, departments }) => {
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
        this.ledger.set(ledgerPage.content);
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

  exportLedgerExcel(): void {
    const rows = this.ledger().map((r) => ({
      'Item Code': r.itemCode,
      'Item Name': r.itemName,
      'Total IN': r.totalIn,
      'Total OUT': r.totalOut,
      'Closing Stock': r.closingStock,
      'Min Stock Level': r.minStockLevel,
      Status: this.formatStatus(r.status)
    }));
    exportRowsToExcel(rows, 'Current Stock Ledger', 'current_stock_ledger');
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
