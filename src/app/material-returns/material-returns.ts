import { ChangeDetectorRef, Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService } from '../services/inventory.service';
import {
  EligibleReturnItem,
  RequestService,
  ReturnResponse,
  ReturnStatus,
  ReturnType
} from '../services/request.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { SpotlightTabs, type SpotlightTabItem } from '../shared/spotlight-tabs/spotlight-tabs';
import { ConfirmAction } from '../shared/confirm-action/confirm-action';
import { validateWholeQty } from '../shared/qty-validation';

export type { ReturnStatus, ReturnType };

export interface InvMaterialReturn {
  RETURN_ID: number;
  RETURN_NUMBER: string;
  RETURN_DATE: string;
  RETURN_TYPE: ReturnType;
  DEPARTMENT_ID: number | null;
  SUPPLIER_ID: number | null;
  STATUS: ReturnStatus;
  REASON: string | null;
  CREATED_BY: number;
  CREATED_AT: string;
}

export interface InvGoodsReturnItem {
  RETURN_ITEM_ID: number;
  RETURN_ID: number;
  STOCK_ID: number;
  BATCH_ID: number;
  RETURN_QTY: number;
  ACCEPTED_QTY: number;
  REMARKS: string | null;
}

export interface ReturnDraftLine {
  STOCK_ID: number | null;
  BATCH_ID: number | null;
  RETURN_QTY: number;
  ACCEPTED_QTY: number;
  REMARKS: string;
}

/**
 * Material Returns view: employee-scoped DEPARTMENT_RETURN creation, SUPPLIER_RETURN (store/admin), and Inspect/Approve flow.
 */
@Component({
  selector: 'app-material-returns',
  standalone: true,
  imports: [CommonModule, FormsModule, SpotlightTabs, ConfirmAction],
  templateUrl: './material-returns.html',
  styleUrl: './material-returns.css'
})
export class MaterialReturns implements OnInit {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly catalogService = inject(CatalogService);
  private readonly inventoryService = inject(InventoryService);
  private readonly requestService = inject(RequestService);
  private initialized = false;

  readonly canReviewReturns = this.authService.canReviewReturns;
  readonly departmentDisplayName = computed(() => {
    const id = this.departmentId();
    return (
      this.departments().find((d) => d.DEPARTMENT_ID === id)?.DEPARTMENT_NAME ||
      this.authService.session()?.deptName ||
      '—'
    );
  });

  readonly isAdmin = computed(() => this.authService.hasRole('ADMIN'));
  readonly isApprover = computed(() => this.authService.hasRole('APPROVER'));
  readonly currentEmpCode = computed(() => this.authService.session()?.empCode ?? 0);

  activeView = signal<'new' | 'inspect' | 'list'>('list');

  departments = signal<Array<{ DEPARTMENT_ID: number; DEPARTMENT_NAME: string }>>([
    { DEPARTMENT_ID: 10, DEPARTMENT_NAME: 'IT Department' },
    { DEPARTMENT_ID: 20, DEPARTMENT_NAME: 'Human Resources' },
    { DEPARTMENT_ID: 30, DEPARTMENT_NAME: 'Finance & Accounts' },
    { DEPARTMENT_ID: 40, DEPARTMENT_NAME: 'Admin & Housekeeping' }
  ]);

  suppliers = signal<Array<{ SUPPLIER_ID: number; SUPPLIER_NAME: string }>>([]);
  itemsCatalog = signal<Array<{ ITEM_ID: number; ITEM_CODE: string; ITEM_NAME: string }>>([]);
  batchesCatalog = signal<Array<{ STOCK_IN_ID: number; ITEM_ID: number; BATCH_QR_CODE: string }>>([]);
  eligibleReturnItems = signal<EligibleReturnItem[]>([]);

  /** For DEPARTMENT_RETURN, exposes only items previously issued to the logged-in employee with returnableQty > 0. */
  returnableItemsDropdown = computed(() => {
    if (this.returnType() !== 'DEPARTMENT_RETURN') {
      return this.itemsCatalog();
    }
    const seen = new Set<number>();
    const list: Array<{ ITEM_ID: number; ITEM_CODE: string; ITEM_NAME: string }> = [];
    for (const item of this.eligibleReturnItems()) {
      if (item.returnableQty > 0 && !seen.has(item.itemId)) {
        seen.add(item.itemId);
        list.push({ ITEM_ID: item.itemId, ITEM_CODE: item.itemCode, ITEM_NAME: item.itemName });
      }
    }
    return list;
  });

  returnNumber = signal(this.generateReturnNumber(1));
  returnDate = signal(this.todayIso());
  returnType = signal<ReturnType>('DEPARTMENT_RETURN');
  departmentId = signal<number | null>(10);
  supplierId = signal<number | null>(null);
  reason = signal('');
  draftLines = signal<ReturnDraftLine[]>([
    { STOCK_ID: null, BATCH_ID: null, RETURN_QTY: 1, ACCEPTED_QTY: 1, REMARKS: '' }
  ]);

  returns = signal<InvMaterialReturn[]>([]);
  returnItems = signal<InvGoodsReturnItem[]>([]);
  statusCounts = signal<Record<string, number>>({ ALL: 0 });

  selectedReturnId = signal<number>(0);
  statusFilter = signal<'ALL' | ReturnStatus>('ALL');
  inspectStatusFilter = signal<'ALL' | 'PENDING' | ReturnStatus>('ALL');
  inspectSearch = signal('');
  confirmCancelOpen = signal(false);
  submitting = signal(false);
  formError = signal('');
  successMessage = signal('');

  ngOnInit() {
    this.route.paramMap.subscribe((params) => {
      const view = params.get('view');
      if (view === 'new' || view === 'inspect' || view === 'list') {
        this.activeView.set(view);
      } else {
        this.activeView.set('list');
      }
      if (this.initialized && (this.activeView() === 'list' || this.activeView() === 'inspect')) {
        this.refreshReturns();
      }
    });
    this.route.queryParamMap.subscribe((q) => {
      const returnId = Number(q.get('returnId'));
      if (returnId > 0) {
        this.selectedReturnId.set(returnId);
      }
    });
    this.initialized = true;
    this.loadInitialData();
  }

  loadInitialData(): void {
    forkJoin({
      depts: this.catalogService.getDepartments(true),
      vendors: this.catalogService.getVendors(true),
      itemsPage: this.catalogService.getItems('', 0, 100),
      stockInPage: this.inventoryService.getStockIn(0, 100).pipe(
        catchError(() =>
          of({ content: [], page: 0, size: 100, totalElements: 0, totalPages: 1, last: true })
        )
      ),
      returnsPage: this.requestService.getReturns('', 0, 50),
      counts: this.requestService.getReturnCounts(),
      eligibleItems: this.requestService.getEligibleReturnItems().pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ depts, vendors, itemsPage, stockInPage, returnsPage, counts, eligibleItems }) => {
        if (depts.length > 0) {
          const mappedDepts = depts.map((d) => ({
            DEPARTMENT_ID: d.id,
            DEPARTMENT_NAME: d.departmentName
          }));
          this.departments.set(mappedDepts);
          this.departmentId.set(this.matchUserDepartmentId(mappedDepts));
        }
        this.eligibleReturnItems.set(eligibleItems);
        this.suppliers.set(vendors.map((v) => ({ SUPPLIER_ID: v.id, SUPPLIER_NAME: v.vendorName })));
        this.itemsCatalog.set(
          itemsPage.content.map((it) => ({
            ITEM_ID: it.id,
            ITEM_CODE: it.itemCode,
            ITEM_NAME: it.itemName
          }))
        );
        this.batchesCatalog.set(
          stockInPage.content.map((b) => ({
            STOCK_IN_ID: b.stockInId,
            ITEM_ID: b.itemId,
            BATCH_QR_CODE: b.batchQrCode
          }))
        );

        const mapped = returnsPage.content.map((r) => this.mapReturnHeader(r));
        this.returns.set(mapped);
        this.statusCounts.set(counts);

        const allItems: InvGoodsReturnItem[] = [];
        returnsPage.content.forEach((r) => {
          allItems.push(...this.mapReturnItems(r));
        });
        this.returnItems.set(allItems);
        const nextSeq = Math.max(returnsPage.totalElements ?? 0, ...mapped.map((r) => r.RETURN_ID), 0) + 1;
        this.returnNumber.set(this.generateReturnNumber(nextSeq));

        if (mapped[0] && !this.selectedReturnId()) {
          this.selectedReturnId.set(mapped[0].RETURN_ID);
        }
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load material returns.');
        this.cdr.markForCheck();
      }
    });
  }

  refreshReturns(): void {
    forkJoin({
      returnsPage: this.requestService.getReturns('', 0, 50),
      counts: this.requestService.getReturnCounts()
    }).subscribe({
      next: ({ returnsPage, counts }) => {
        this.returns.set(returnsPage.content.map((r) => this.mapReturnHeader(r)));
        this.statusCounts.set(counts);
        const allItems: InvGoodsReturnItem[] = [];
        returnsPage.content.forEach((r) => {
          allItems.push(...this.mapReturnItems(r));
        });
        this.returnItems.set(allItems);
        this.cdr.markForCheck();
      },
      error: () => this.cdr.markForCheck()
    });
  }

  selectedReturn = computed(() =>
    this.returns().find((r) => r.RETURN_ID === this.selectedReturnId()) ?? null
  );

  selectedReturnItems = computed(() =>
    this.returnItems().filter((i) => i.RETURN_ID === this.selectedReturnId())
  );

  filteredReturns = computed(() => {
    const f = this.statusFilter();
    if (f === 'ALL') return this.returns();
    return this.returns().filter((r) => r.STATUS === f);
  });

  /** 3-stage Return Journey Tracker state for the selected return in Inspect view. */
  returnTrackerState = computed(() => {
    const status = this.selectedReturn()?.STATUS;
    const isCancelled = status === 'CANCELLED';
    const step =
      status === 'APPROVED' ? 3 : status === 'RECEIVED' ? 2 : status === 'SUBMITTED' || status === 'DRAFT' ? 1 : 1;
    const leftPct = step === 3 ? 92 : step === 2 ? 50 : 8;
    const caption = isCancelled
      ? 'Return Cancelled'
      : status === 'APPROVED'
      ? 'Admin Approved · Restocked'
      : status === 'RECEIVED'
      ? 'HOD Received · Awaiting Admin Approval'
      : 'Submitted · Awaiting HOD Receipt';
    return { step, leftPct, isCancelled, caption };
  });

  canMarkReceived(ret: InvMaterialReturn): boolean {
    return (ret.STATUS === 'SUBMITTED' || ret.STATUS === 'DRAFT') && (this.isApprover() || this.isAdmin());
  }

  canApproveReturn(ret: InvMaterialReturn): boolean {
    return ret.STATUS === 'RECEIVED' && this.isAdmin();
  }

  canCancelReturn(ret: InvMaterialReturn): boolean {
    if (ret.STATUS === 'APPROVED' || ret.STATUS === 'CANCELLED') return false;
    if (ret.CREATED_BY === this.currentEmpCode() && ret.STATUS !== 'RECEIVED') return true;
    return this.isApprover() || this.isAdmin();
  }

  inspectReturns = computed(() => {
    const f = this.inspectStatusFilter();
    const q = this.inspectSearch().trim().toLowerCase();
    return this.returns().filter((r) => {
      if (f === 'PENDING' && r.STATUS !== 'SUBMITTED' && r.STATUS !== 'DRAFT' && r.STATUS !== 'RECEIVED') return false;
      if (f !== 'ALL' && f !== 'PENDING' && r.STATUS !== f) return false;
      if (!q) return true;
      const src = this.getSourceLabel(r).toLowerCase();
      return (
        r.RETURN_NUMBER.toLowerCase().includes(q) ||
        src.includes(q) ||
        String(r.CREATED_BY).includes(q) ||
        r.RETURN_TYPE.toLowerCase().includes(q)
      );
    });
  });

  statusTabs = computed<SpotlightTabItem[]>(() => {
    const counts = this.statusCounts();
    const all = this.returns();
    const statuses: ReturnStatus[] = ['SUBMITTED', 'DRAFT', 'RECEIVED', 'APPROVED', 'CANCELLED'];
    return [
      { value: 'ALL', label: 'ALL', count: counts['ALL'] ?? all.length },
      ...statuses.map((st) => ({
        value: st,
        label: st,
        count: counts[st] ?? all.filter((r) => r.STATUS === st).length
      }))
    ];
  });

  onStatusTabChange(value: string) {
    this.statusFilter.set(value as 'ALL' | ReturnStatus);
  }

  goBack() {
    this.router.navigate(['/dashboard']);
  }

  onReturnTypeChange(type: ReturnType) {
    if (!this.canReviewReturns() && type === 'SUPPLIER_RETURN') {
      return;
    }
    this.returnType.set(type);
    this.draftLines.set([{ STOCK_ID: null, BATCH_ID: null, RETURN_QTY: 1, ACCEPTED_QTY: 1, REMARKS: '' }]);
    if (type === 'DEPARTMENT_RETURN') {
      this.departmentId.set(this.matchUserDepartmentId(this.departments()));
      this.supplierId.set(null);
    } else {
      this.departmentId.set(null);
      this.supplierId.set(this.suppliers()[0]?.SUPPLIER_ID ?? null);
    }
  }

  /** Matches the logged-in user's department name/code against catalog departments (non-editable on form). */
  private matchUserDepartmentId(depts: Array<{ DEPARTMENT_ID: number; DEPARTMENT_NAME: string }>): number | null {
    if (!depts.length) return null;
    const session = this.authService.session();
    const sessionDeptName = session?.deptName?.trim().toLowerCase();
    const sessionDeptCode = Number(session?.deptCode);
    const matched =
      depts.find((d) => sessionDeptName && d.DEPARTMENT_NAME.trim().toLowerCase() === sessionDeptName) ??
      depts.find((d) => sessionDeptCode > 0 && d.DEPARTMENT_ID === sessionDeptCode) ??
      depts[0];
    return matched.DEPARTMENT_ID;
  }

  getBatchesForItem(stockId: number | null) {
    if (!stockId) return [];
    if (this.returnType() === 'DEPARTMENT_RETURN') {
      return this.eligibleReturnItems()
        .filter((e) => e.itemId === Number(stockId) && e.returnableQty > 0)
        .map((e) => ({
          STOCK_IN_ID: e.batchId,
          ITEM_ID: e.itemId,
          BATCH_QR_CODE: `${e.batchQrCode} (Avail: ${e.returnableQty})`
        }));
    }
    return this.batchesCatalog().filter((b) => b.ITEM_ID === Number(stockId));
  }

  getMaxReturnableQty(line: ReturnDraftLine): number | null {
    if (this.returnType() !== 'DEPARTMENT_RETURN' || !line.STOCK_ID) return null;
    const itemEntries = this.eligibleReturnItems().filter(
      (e) => e.itemId === Number(line.STOCK_ID) && e.returnableQty > 0
    );
    if (itemEntries.length === 0) return 0;
    if (line.BATCH_ID) {
      const exact = itemEntries.find((e) => e.batchId === Number(line.BATCH_ID));
      return exact ? exact.returnableQty : 0;
    }
    return Math.max(...itemEntries.map((e) => e.returnableQty));
  }

  onItemSelected(index: number, stockId: number | null) {
    const id = stockId ? Number(stockId) : null;
    if (!id) {
      this.draftLines.update((list) =>
        list.map((l, i) =>
          i === index ? { STOCK_ID: null, BATCH_ID: null, RETURN_QTY: 1, ACCEPTED_QTY: 1, REMARKS: '' } : l
        )
      );
      return;
    }

    const batches = this.getBatchesForItem(id);
    const firstBatchId = batches[0]?.STOCK_IN_ID ?? null;
    const maxRet =
      this.returnType() === 'DEPARTMENT_RETURN'
        ? this.eligibleReturnItems().find((e) => e.itemId === id && e.batchId === firstBatchId)?.returnableQty ?? 1
        : null;
    const initialQty = maxRet !== null ? Math.min(1, maxRet) : 1;

    this.draftLines.update((list) =>
      list.map((l, i) =>
        i === index
          ? {
              ...l,
              STOCK_ID: id,
              BATCH_ID: firstBatchId,
              RETURN_QTY: initialQty,
              ACCEPTED_QTY: initialQty
            }
          : l
      )
    );

    if (this.returnType() === 'SUPPLIER_RETURN' && batches.length === 0) {
      this.inventoryService
        .getAvailableBatches(id)
        .pipe(catchError(() => of([])))
        .subscribe((fetched) => {
          if (!fetched.length) return;
          this.batchesCatalog.update((existing) => {
            const seen = new Set(existing.map((b) => b.STOCK_IN_ID));
            const added = fetched
              .filter((b) => !seen.has(b.stockInId))
              .map((b) => ({ STOCK_IN_ID: b.stockInId, ITEM_ID: b.itemId, BATCH_QR_CODE: b.batchQrCode }));
            return added.length ? [...existing, ...added] : existing;
          });
          this.draftLines.update((list) =>
            list.map((l, i) => (i === index && l.STOCK_ID === id && !l.BATCH_ID ? { ...l, BATCH_ID: fetched[0].stockInId } : l))
          );
          this.cdr.markForCheck();
        });
    }
  }

  trackByIndex(index: number): number {
    return index;
  }

  addLine() {
    this.draftLines.update((list) => [
      ...list,
      { STOCK_ID: null, BATCH_ID: null, RETURN_QTY: 1, ACCEPTED_QTY: 1, REMARKS: '' }
    ]);
  }

  removeLine(index: number) {
    if (this.draftLines().length <= 1) return;
    this.draftLines.update((list) => list.filter((_, i) => i !== index));
  }

  /** Enforces role rules, mandatory reason, whole-number qty, and employee returnable caps before saving. */
  saveReturn(status: 'DRAFT' | 'SUBMITTED' | 'RECEIVED' = 'SUBMITTED') {
    this.formError.set('');
    this.successMessage.set('');

    if (!this.returnNumber().trim()) {
      this.formError.set('Return Number is mandatory.');
      return;
    }
    if (!this.returnDate()) {
      this.formError.set('Return Date is mandatory.');
      return;
    }
    if (!this.canReviewReturns() && this.returnType() === 'SUPPLIER_RETURN') {
      this.formError.set('Only Storekeeper or Admin roles can create a Supplier Return.');
      return;
    }
    if (this.returnType() === 'DEPARTMENT_RETURN' && !this.departmentId()) {
      this.formError.set('Department is mandatory for Department Return.');
      return;
    }
    if (!this.reason().trim()) {
      this.formError.set('Reason is mandatory.');
      return;
    }

    const lines = this.draftLines();
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.STOCK_ID) {
        this.formError.set(`Row ${i + 1}: Item is mandatory.`);
        return;
      }
      if (!l.BATCH_ID) {
        this.formError.set(`Row ${i + 1}: Batch ID is mandatory.`);
        return;
      }
      const retQtyErr = validateWholeQty(l.RETURN_QTY, `Row ${i + 1}: Return Qty`, 15, false);
      if (retQtyErr) {
        this.formError.set(retQtyErr);
        return;
      }
      const maxRet = this.getMaxReturnableQty(l);
      if (maxRet !== null && l.RETURN_QTY > maxRet) {
        this.formError.set(
          `Row ${i + 1}: Return Qty (${l.RETURN_QTY}) exceeds your returnable issued quantity (${maxRet}).`
        );
        return;
      }
      if (this.canReviewReturns()) {
        const accQtyErr = validateWholeQty(l.ACCEPTED_QTY, `Row ${i + 1}: Accepted Qty`, 15, true);
        if (accQtyErr) {
          this.formError.set(accQtyErr);
          return;
        }
        if (l.ACCEPTED_QTY > l.RETURN_QTY) {
          this.formError.set(`Row ${i + 1}: Accepted Qty must be between 0 and Return Qty.`);
          return;
        }
      }
    }

    this.submitting.set(true);
    this.requestService
      .createReturn({
        returnNumber: this.returnNumber().trim(),
        returnDate: this.returnDate() || undefined,
        returnType: this.returnType(),
        departmentId: this.returnType() === 'DEPARTMENT_RETURN' ? Number(this.departmentId()) : undefined,
        status,
        reason: this.reason().trim(),
        items: lines.map((l) => ({
          stockId: Number(l.STOCK_ID),
          batchId: Number(l.BATCH_ID),
          returnQty: Number(l.RETURN_QTY),
          acceptedQty: this.canReviewReturns() ? Number(l.ACCEPTED_QTY) : Number(l.RETURN_QTY),
          remarks: l.REMARKS.trim() || undefined
        }))
      })
      .subscribe({
        next: (created) => {
          this.submitting.set(false);
          this.selectedReturnId.set(created.returnId);
          this.reason.set('');
          this.draftLines.set([{ STOCK_ID: null, BATCH_ID: null, RETURN_QTY: 1, ACCEPTED_QTY: 1, REMARKS: '' }]);
          const nextSeq = Math.max(created.returnId, ...this.returns().map((r) => r.RETURN_ID), 0) + 1;
          this.returnNumber.set(this.generateReturnNumber(nextSeq));
          this.returnDate.set(this.todayIso());
          this.successMessage.set(`Return ${created.returnNumber} saved (${created.status}).`);
          this.refreshReturns();
          this.requestService
            .getEligibleReturnItems()
            .pipe(catchError(() => of([])))
            .subscribe((items) => {
              this.eligibleReturnItems.set(items);
              this.cdr.markForCheck();
            });
          this.cdr.markForCheck();
        },
        error: (err: Error) => {
          this.submitting.set(false);
          this.formError.set(err.message || 'Failed to save material return.');
          this.cdr.markForCheck();
        }
      });
  }

  selectReturn(returnId: number) {
    this.selectedReturnId.set(returnId);
    this.formError.set('');
    this.successMessage.set('');
    this.requestService.getReturnById(returnId).subscribe({
      next: (detail) => {
        const header = this.mapReturnHeader(detail);
        this.returns.update((list) => list.map((r) => (r.RETURN_ID === header.RETURN_ID ? header : r)));
        const items = this.mapReturnItems(detail);
        this.returnItems.update((all) => [
          ...all.filter((i) => i.RETURN_ID !== detail.returnId),
          ...items
        ]);
        this.cdr.markForCheck();
      }
    });
    if (this.activeView() === 'list') {
      this.router.navigate(['/material-returns/inspect']);
    }
  }

  inspectReturn(returnId: number) {
    this.selectReturn(returnId);
  }

  goToView(view: 'new' | 'inspect' | 'list') {
    this.router.navigate(['/material-returns', view]);
  }

  updateReturnStatus(returnId: number, status: ReturnStatus) {
    if (status !== 'APPROVED' && status !== 'CANCELLED' && status !== 'RECEIVED') return;
    this.formError.set('');
    this.successMessage.set('');
    this.requestService.updateReturnStatus(returnId, status).subscribe({
      next: (updated) => {
        const header = this.mapReturnHeader(updated);
        this.returns.update((list) => list.map((r) => (r.RETURN_ID === header.RETURN_ID ? header : r)));
        this.successMessage.set(`Return ${updated.returnNumber} updated to ${updated.status}.`);
        this.refreshReturns();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Failed to update return status.');
        this.cdr.markForCheck();
      }
    });
  }

  private mapReturnHeader(r: ReturnResponse): InvMaterialReturn {
    return {
      RETURN_ID: r.returnId,
      RETURN_NUMBER: r.returnNumber,
      RETURN_DATE: r.returnDate,
      RETURN_TYPE: r.returnType,
      DEPARTMENT_ID: r.departmentId,
      SUPPLIER_ID: null,
      STATUS: r.status,
      REASON: r.reason,
      CREATED_BY: r.createdBy,
      CREATED_AT: r.createdAt
    };
  }

  private mapReturnItems(r: ReturnResponse): InvGoodsReturnItem[] {
    return (r.items ?? []).map((it, idx) => ({
      RETURN_ITEM_ID: it.returnItemId ?? idx + 1,
      RETURN_ID: r.returnId,
      STOCK_ID: it.stockId,
      BATCH_ID: it.batchId,
      RETURN_QTY: it.returnQty,
      ACCEPTED_QTY: it.acceptedQty,
      REMARKS: it.remarks
    }));
  }

  getSourceLabel(ret: InvMaterialReturn): string {
    if (ret.RETURN_TYPE === 'DEPARTMENT_RETURN') {
      return this.departments().find((d) => d.DEPARTMENT_ID === ret.DEPARTMENT_ID)?.DEPARTMENT_NAME ?? `Dept ${ret.DEPARTMENT_ID}`;
    }
    return 'Supplier Return';
  }

  getItemLabel(stockId: number): string {
    const item = this.itemsCatalog().find((i) => i.ITEM_ID === stockId);
    return item ? `${item.ITEM_CODE} · ${item.ITEM_NAME}` : `Item ${stockId}`;
  }

  getBatchCode(batchId: number): string {
    return this.batchesCatalog().find((b) => b.STOCK_IN_ID === batchId)?.BATCH_QR_CODE ?? `${batchId}`;
  }

  private generateReturnNumber(seq: number): string {
    const year = new Date().getFullYear();
    return `RET-${year}-${String(seq).padStart(4, '0')}`;
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  exportExcel() {
    const rows = this.filteredReturns().map((r) => ({
      'Return ID': r.RETURN_ID,
      'Return Number': r.RETURN_NUMBER,
      'Return Date': r.RETURN_DATE,
      'Return Type': r.RETURN_TYPE,
      Source: this.getSourceLabel(r),
      Reason: r.REASON ?? '',
      'Created By': r.CREATED_BY,
      Status: r.STATUS
    }));
    exportRowsToExcel(rows, 'Material Returns', 'material_returns');
  }
}
