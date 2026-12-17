import { ChangeDetectorRef, Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService, ReceiveStockRequest, StockInResponse } from '../services/inventory.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { validateQty2dp, validateWholeQty } from '../shared/qty-validation';

export interface StockInRecord {
  STOCK_IN_ID: number;
  IN_DATE: string;
  ITEM_ID: number;
  ITEM_CODE: string;
  ITEM_NAME: string;
  VENDOR_ID: number;
  VENDOR_NAME: string;
  RECEIVED_BY: number;
  QUANTITY_IN: number;
  RATE: number;
  TOTAL_VALUE: number;
  REMAINING_QTY: number;
  EXPIRY_DATE: string | null;
  BATCH_STATUS: string;
  EXPIRED_QTY: number;
  INVOICE_NO: string | null;
  INVOICE_FILE: string | null;
  BATCH_QR_CODE: string;
  QR_PRINTED_FLAG: 'Y' | 'N';
}

export interface StockInDraftLine {
  ITEM_ID: number | null;
  QUANTITY_IN: number;
  RATE: number;
  EXPIRY_DATE: string;
}

/**
 * Stock IN view: records multi-line warehouse receipts (INV_STOCK_IN_DETAIL), uploads invoices, and prints batch QR labels.
 */
@Component({
  selector: 'app-stock-in',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './stock-in.html',
  styleUrl: './stock-in.css'
})
export class StockIn implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly catalogService = inject(CatalogService);
  private readonly inventoryService = inject(InventoryService);

  readonly canReconcileExpired = computed(() =>
    this.authService.hasAnyRole('ADMIN', 'STOREKEEPER', 'AUDITOR')
  );

  activeView = signal<'receive' | 'records'>('receive');
  itemsCatalog = signal<Array<{ ITEM_ID: number; ITEM_CODE: string; ITEM_NAME: string; DEFAULT_RATE: number }>>([]);
  vendors = signal<Array<{ VENDOR_ID: number; VENDOR_NAME: string }>>([]);

  inDate = signal(this.todayIso());
  vendorId = signal<number>(1);
  invoiceNo = signal('');
  invoiceFile = signal('');
  selectedFile: File | null = null;

  lines = signal<StockInDraftLine[]>([
    { ITEM_ID: null, QUANTITY_IN: 1, RATE: 0, EXPIRY_DATE: '' }
  ]);

  batches = signal<StockInRecord[]>([]);
  loading = signal(false);
  submitting = signal(false);
  reconciling = signal(false);
  scanPulse = signal(false);
  private scanTimer?: ReturnType<typeof setTimeout>;
  formError = signal('');
  successMessage = signal('');
  qrBatchPreview = signal<StockInRecord | null>(null);

  grandTotal = computed(() =>
    this.lines().reduce((sum, line) => sum + (Number(line.QUANTITY_IN) || 0) * (Number(line.RATE) || 0), 0)
  );

  ngOnInit(): void {
    this.route.data.subscribe((data) => {
      this.activeView.set(data['view'] === 'records' ? 'records' : 'receive');
      this.cdr.markForCheck();
    });
    this.loadData();
  }

  loadData(): void {
    this.loading.set(true);
    forkJoin({
      itemsPage: this.catalogService.getItems('', 0, 100),
      vendors: this.catalogService.getVendors(true),
      stockInPage: this.inventoryService.getStockIn(0, 20)
    }).subscribe({
      next: ({ itemsPage, vendors, stockInPage }) => {
        this.itemsCatalog.set(
          itemsPage.content.map((it) => ({
            ITEM_ID: it.id,
            ITEM_CODE: it.itemCode,
            ITEM_NAME: it.itemName,
            DEFAULT_RATE: it.lastPurchasePrice ?? it.costPrice ?? 0
          }))
        );
        const mappedVendors = vendors.map((v) => ({ VENDOR_ID: v.id, VENDOR_NAME: v.vendorName }));
        this.vendors.set(mappedVendors);
        if (mappedVendors.length > 0) {
          this.vendorId.set(mappedVendors[0].VENDOR_ID);
        }
        this.batches.set(stockInPage.content.map((b) => this.mapRecord(b, mappedVendors)));
        this.loading.set(false);
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.loading.set(false);
        this.formError.set(err.message || 'Unable to load Stock IN data.');
        this.cdr.markForCheck();
      }
    });
  }

  goBack() {
    this.router.navigate(['/dashboard']);
  }

  goToRecords() {
    this.router.navigate(['/stock-in/records']);
  }

  goToReceive() {
    this.router.navigate(['/stock-in']);
  }

  addLine() {
    this.lines.update((list) => [...list, { ITEM_ID: null, QUANTITY_IN: 1, RATE: 0, EXPIRY_DATE: '' }]);
  }

  removeLine(index: number) {
    if (this.lines().length <= 1) return;
    this.lines.update((list) => list.filter((_, i) => i !== index));
  }

  onLineFieldChange(index: number, field: 'QUANTITY_IN' | 'RATE', value: number) {
    this.lines.update((list) =>
      list.map((line, i) => (i === index ? { ...line, [field]: Number(value) || 0 } : line))
    );
  }

  /** Keeps row DOM elements stable during typing so cursor focus is preserved. */
  trackByIndex(index: number): number {
    return index;
  }

  onItemSelected(index: number, itemIdValue: number | null) {
    const item = this.itemsCatalog().find((i) => i.ITEM_ID === Number(itemIdValue));
    this.lines.update((list) =>
      list.map((line, i) =>
        i === index
          ? {
              ...line,
              ITEM_ID: itemIdValue,
              RATE: item ? item.DEFAULT_RATE : line.RATE
            }
          : line
      )
    );
  }

  onFileSelected(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (file) {
      this.selectedFile = file;
      this.invoiceFile.set(file.name);
    }
  }

  /** Validates line precision (2dp) and submits receipt batches, guarded against double-clicks. */
  submitReceipt() {
    if (this.submitting()) return;
    this.formError.set('');
    this.successMessage.set('');

    if (!this.inDate()) {
      this.formError.set('Receipt Date is mandatory.');
      return;
    }
    if (!this.vendorId() || Number(this.vendorId()) <= 0) {
      this.formError.set('Vendor ID is mandatory.');
      return;
    }

    const currentLines = this.lines();
    if (currentLines.length === 0) {
      this.formError.set('Add at least one item row.');
      return;
    }

    for (let i = 0; i < currentLines.length; i++) {
      const l = currentLines[i];
      if (!l.ITEM_ID) {
        this.formError.set(`Row ${i + 1}: Item is mandatory.`);
        return;
      }
      const qtyErr = validateWholeQty(l.QUANTITY_IN, `Row ${i + 1}: Quantity`, 10, false);
      if (qtyErr) {
        this.formError.set(qtyErr);
        return;
      }
      const rateErr = validateQty2dp(l.RATE, `Row ${i + 1}: Rate`, true);
      if (rateErr) {
        this.formError.set(rateErr);
        return;
      }
    }

    const payload: ReceiveStockRequest = {
      inDate: this.inDate() || undefined,
      vendorId: Number(this.vendorId()),
      invoiceNo: this.invoiceNo().trim() || undefined,
      items: currentLines.map((l) => ({
        itemId: Number(l.ITEM_ID),
        quantity: Number(l.QUANTITY_IN),
        rate: Number(l.RATE),
        expiryDate: l.EXPIRY_DATE ? l.EXPIRY_DATE : null
      }))
    };

    this.submitting.set(true);
    this.inventoryService.receiveStock(payload).subscribe({
      next: (created) => {
        const file = this.selectedFile;
        const firstId = created[0]?.stockInId;
        if (file && firstId) {
          this.inventoryService.uploadInvoice(firstId, file).subscribe({
            next: () => this.finishSubmit(created.length),
            error: () => this.finishSubmit(created.length)
          });
        } else {
          this.finishSubmit(created.length);
        }
      },
      error: (err: Error) => {
        this.submitting.set(false);
        this.formError.set(err.message || 'Failed to save Stock IN.');
      }
    });
  }

  private finishSubmit(count: number): void {
    this.submitting.set(false);
    this.successMessage.set(`${count} batch(es) saved to Stock IN.`);
    this.lines.set([{ ITEM_ID: null, QUANTITY_IN: 1, RATE: 0, EXPIRY_DATE: '' }]);
    this.invoiceNo.set('');
    this.invoiceFile.set('');
    this.triggerScanSweep();
    this.selectedFile = null;
    this.refreshBatches();
  }

  private refreshBatches(): void {
    const vList = this.vendors();
    this.inventoryService.getStockIn(0, 20).subscribe({
      next: (page) => {
        this.batches.set(page.content.map((b) => this.mapRecord(b, vList)));
      }
    });
  }

  openQrModal(batch: StockInRecord) {
    this.qrBatchPreview.set(batch);
  }

  closeQrModal() {
    this.qrBatchPreview.set(null);
  }

  markQrPrinted(batch: StockInRecord) {
    this.inventoryService.markQrPrinted(batch.STOCK_IN_ID).subscribe({
      next: (updated) => {
        const mapped = this.mapRecord(updated, this.vendors());
        this.batches.update((list) =>
          list.map((b) => (b.STOCK_IN_ID === mapped.STOCK_IN_ID ? mapped : b))
        );
        this.qrBatchPreview.update((current) =>
          current && current.STOCK_IN_ID === mapped.STOCK_IN_ID ? mapped : current
        );
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Failed to mark QR printed.');
      }
    });
  }

  reconcileExpiredBatches() {
    if (this.reconciling() || !this.canReconcileExpired()) return;
    this.formError.set('');
    this.successMessage.set('');
    this.reconciling.set(true);

    this.inventoryService.reconcileExpired().subscribe({
      next: () => {
        this.reconciling.set(false);
        this.successMessage.set('Expired batches reconciled and audit logs updated.');
        this.loadData();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.reconciling.set(false);
        this.formError.set(err.message || 'Failed to reconcile expired batches.');
        this.cdr.markForCheck();
      }
    });
  }

  private mapRecord(
    b: StockInResponse,
    vendorsList: Array<{ VENDOR_ID: number; VENDOR_NAME: string }>
  ): StockInRecord {
    const vendor = vendorsList.find((v) => v.VENDOR_ID === b.vendorId);
    return {
      STOCK_IN_ID: b.stockInId,
      IN_DATE: b.inDate,
      ITEM_ID: b.itemId,
      ITEM_CODE: b.itemCode,
      ITEM_NAME: b.itemName,
      VENDOR_ID: b.vendorId,
      VENDOR_NAME: vendor?.VENDOR_NAME ?? `Vendor ${b.vendorId}`,
      RECEIVED_BY: b.receivedBy,
      QUANTITY_IN: b.quantityIn,
      RATE: b.rate,
      TOTAL_VALUE: b.totalValue,
      REMAINING_QTY: b.remainingQty,
      EXPIRY_DATE: b.expiryDate,
      BATCH_STATUS: (b.batchStatus ?? 'ACTIVE').toUpperCase(),
      EXPIRED_QTY: b.expiredQty ?? 0,
      INVOICE_NO: b.invoiceNo,
      INVOICE_FILE: b.invoiceFile,
      BATCH_QR_CODE: b.batchQrCode,
      QR_PRINTED_FLAG: b.qrPrinted ? 'Y' : 'N'
    };
  }

  /** Triggers a brief GPU-only scanner-beam sweep across Stock IN Records when a new batch is saved. */
  private triggerScanSweep(): void {
    if (this.scanTimer) clearTimeout(this.scanTimer);
    this.scanPulse.set(false);
    requestAnimationFrame(() => {
      this.scanPulse.set(true);
      this.scanTimer = setTimeout(() => this.scanPulse.set(false), 750);
    });
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  exportExcel() {
    const rows = this.batches().map((b) => ({
      'Stock IN ID': b.STOCK_IN_ID,
      'In Date': b.IN_DATE,
      'Item Code': b.ITEM_CODE,
      'Item Name': b.ITEM_NAME,
      Vendor: b.VENDOR_NAME,
      'Received By': b.RECEIVED_BY,
      'Quantity In': b.QUANTITY_IN,
      'Remaining Qty': b.REMAINING_QTY,
      'Rate (INR)': b.RATE,
      'Total Value (INR)': b.TOTAL_VALUE,
      'Expiry Date': b.EXPIRY_DATE ?? '',
      'Batch Status': b.BATCH_STATUS,
      'Expired Qty': b.EXPIRED_QTY,
      'Invoice No': b.INVOICE_NO ?? '',
      'Batch QR': b.BATCH_QR_CODE,
      'QR Printed': b.QR_PRINTED_FLAG
    }));
    exportRowsToExcel(rows, 'Stock IN', 'stock_in');
  }
}
