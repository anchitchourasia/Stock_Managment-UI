import { ChangeDetectorRef, Component, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService } from '../services/inventory.service';
import { RequestResponse, RequestService, RequestStatus, RequestSummary } from '../services/request.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { SpotlightTabs, type SpotlightTabItem } from '../shared/spotlight-tabs/spotlight-tabs';
import { ConfirmAction } from '../shared/confirm-action/confirm-action';
import { WorkflowTrackerComponent } from '../shared/workflow-tracker/workflow-tracker';
import { validateWholeQty } from '../shared/qty-validation';

export type { RequestStatus };

/** Cinematic journey phases of a material request: draft -> HOD -> Admin -> Store -> Truck. */
export type StoryPhase =
  | 'idle' | 'draft' | 'sealed' | 'send1' | 'hodReview' | 'hodStamp' | 'send2'
  | 'adminReview' | 'adminStamp' | 'send3' | 'load' | 'ready'
  | 'modifyStamp' | 'sendBack' | 'modifyBack' | 'rejectStamp' | 'rejected';
export type StoryKind = 'submitted' | 'modify' | 'hod' | 'admin' | 'reject' | 'replay';
const STORY_ORDER: StoryPhase[] = ['draft','sealed','send1','hodReview','hodStamp','send2','adminReview','adminStamp','send3','load','ready'];
export type HistoryAction =
  | 'SUBMITTED'
  | 'HOD_CONFIRMED'
  | 'HOD_MODIFIED'
  | 'APPROVED'
  | 'REJECTED'
  | 'ISSUED'
  | 'PARTIALLY_ISSUED'
  | 'CANCELLED'
  | string;

export interface MaterialRequestHeader {
  REQUEST_ID: number;
  REQUEST_DATE: string;
  DEPARTMENT_ID: number;
  DEPARTMENT_NAME: string;
  REQUESTED_BY: number;
  APPROVED_BY: number | null;
  STATUS: RequestStatus;
  PURPOSE: string | null;
  CREATED_AT: string;
}

export interface MaterialRequestItem {
  REQUEST_ITEM_ID: number;
  REQUEST_ID: number;
  STOCK_ID: number;
  BATCH_ID: number | null;
  REQUEST_QTY: number;
  APPROVED_QTY: number;
  ISSUED_QTY: number;
  REMARKS: string | null;
}

export interface MaterialRequestHistory {
  ID: number;
  REQUEST_ID: number;
  ACTION: HistoryAction;
  ACTION_BY: number;
  ACTION_BY_NAME?: string | null;
  ACTION_AT: string;
  REMARK: string | null;
}

export interface RequestDraftLine {
  STOCK_ID: number | null;
  REQUEST_QTY: number;
  REMARKS: string;
}

/**
 * Material Requests view: handles New Request, 2-stage HOD -> Admin Approvals, and All Requests with in-place tracking.
 */
@Component({
  selector: 'app-material-requests',
  standalone: true,
  imports: [CommonModule, FormsModule, SpotlightTabs, ConfirmAction, WorkflowTrackerComponent],
  templateUrl: './material-requests.html',
  styleUrl: './material-requests.css'
})
export class MaterialRequests implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly catalogService = inject(CatalogService);
  private readonly inventoryService = inject(InventoryService);
  private readonly requestService = inject(RequestService);
  private initialized = false;

  activeView = signal<'new' | 'approvals' | 'list'>('list');

  readonly isAdmin = computed(() => this.authService.hasRole('ADMIN'));
  readonly isApprover = computed(() => this.authService.hasRole('APPROVER'));
  readonly canIssueStock = this.authService.canIssueStock;
  readonly userDeptName = computed(() => this.authService.session()?.deptName ?? '');
  readonly userEmpName = computed(() => this.authService.session()?.empName ?? '');

  approvalInboxTab = signal<'hod' | 'admin'>(
    this.authService.hasRole('APPROVER') ? 'hod' : this.authService.hasRole('ADMIN') ? 'admin' : 'hod'
  );
  departmentFilter = signal<string>('');

  departments = signal<Array<{ DEPARTMENT_ID: number; DEPARTMENT_NAME: string }>>([
    { DEPARTMENT_ID: 10, DEPARTMENT_NAME: 'IT Department' },
    { DEPARTMENT_ID: 20, DEPARTMENT_NAME: 'Human Resources' },
    { DEPARTMENT_ID: 30, DEPARTMENT_NAME: 'Finance & Accounts' },
    { DEPARTMENT_ID: 40, DEPARTMENT_NAME: 'Admin & Housekeeping' }
  ]);

  itemsCatalog = signal<
    Array<{
      ITEM_ID: number;
      ITEM_CODE: string;
      ITEM_NAME: string;
      QUANTITY: number;
      MIN_STOCK_LEVEL: number;
      BLOCKED_FOR_ISSUE: boolean;
      ACTIVE: boolean;
    }>
  >([]);

  /** Shows all active, unblocked items (including low-stock and 0-stock items with warning indicators). */
  readonly requestableItems = computed(() =>
    this.itemsCatalog().filter((it) => it.ACTIVE && !it.BLOCKED_FOR_ISSUE)
  );

  getStockOptionSuffix(it: { QUANTITY: number; MIN_STOCK_LEVEL: number }): string {
    if (it.QUANTITY <= 0) return ' · ⛔ Out of Stock';
    if (it.QUANTITY <= it.MIN_STOCK_LEVEL) return ' · ⚠️ Low Stock';
    return '';
  }

  getStockStatus(itemId: number | null): 'OUT' | 'LOW' | null {
    if (!itemId) return null;
    const it = this.itemsCatalog().find((x) => x.ITEM_ID === itemId);
    if (!it) return null;
    if (it.QUANTITY <= 0) return 'OUT';
    if (it.QUANTITY <= it.MIN_STOCK_LEVEL) return 'LOW';
    return null;
  }

  departmentId = signal<number>(10);
  requestDate = signal(this.todayIso());
  requestedBy = signal<number>(this.authService.session()?.empCode ?? 0);
  purpose = signal('');
  draftLines = signal<RequestDraftLine[]>([
    { STOCK_ID: null, REQUEST_QTY: 1, REMARKS: '' }
  ]);

  requests = signal<MaterialRequestHeader[]>([]);
  requestItems = signal<MaterialRequestItem[]>([]);
  history = signal<MaterialRequestHistory[]>([]);
  issuedBatchDetails = signal<
    Record<number, Array<{ stockInId: number; itemName: string; quantityOut: number; manualBatch?: boolean }>>
  >({});
  statusCounts = signal<Record<string, number>>({ ALL: 0 });

  selectedRequestId = signal<number>(0);
  editingRequestId = signal<number | null>(null);
  editingModifyNote = signal('');
  storyPulse = signal<'none' | StoryKind>('none');
  storyPhase = signal<StoryPhase>('idle');
  /** Where the sheet was when it was modified/rejected (decides which desk the stamp lands on). */
  storyFrom = signal<'hod' | 'admin'>('hod');
  /** Keeps the sheet at HOD after a submit while the requester stays on the New Request form. */
  storyHold = signal<StoryPhase | null>(null);
  storySnapshot = signal<Array<{ label: string; qty: number }>>([]);
  private storyTimers: ReturnType<typeof setTimeout>[] = [];
  listInspectOpen = signal(false);
  inspectedDetail = signal<MaterialRequestHeader | null>(null);
  private pendingInspectId: number | null = null;
  statusFilter = signal<'ALL' | RequestStatus>('ALL');
  approvalRemark = signal('');
  confirmRejectOpen = signal(false);
  submitting = signal(false);
  formError = signal('');
  successMessage = signal('');

  ngOnInit() {
    this.route.paramMap.subscribe((params) => {
      const view = params.get('view');
      if (view === 'new' || view === 'approvals' || view === 'list') {
        this.activeView.set(view);
      } else {
        this.activeView.set('list');
      }
      if (this.initialized) {
        this.formError.set('');
        if (this.activeView() === 'approvals') {
          const preserveId = this.pendingInspectId;
          this.pendingInspectId = null;
          this.loadApprovalInbox(preserveId ?? undefined);
        } else if (this.activeView() === 'list') {
          this.inspectedDetail.set(null);
          this.refreshRequests();
        }
        this.cdr.markForCheck();
      }
    });
    this.route.queryParamMap.subscribe((q) => {
      const statusParam = q.get('status');
      if (statusParam && this.statusOptions.includes(statusParam as RequestStatus)) {
        this.statusFilter.set(statusParam as RequestStatus);
      } else if (this.activeView() === 'list') {
        this.statusFilter.set('ALL');
      }
      const tab = q.get('tab');
      if (tab === 'hod' || (tab === 'admin' && this.isAdmin())) {
        this.approvalInboxTab.set(tab);
      }
      const reqId = Number(q.get('requestId'));
      if (reqId > 0) {
        if (this.activeView() === 'approvals') {
          this.pendingInspectId = reqId;
          if (this.initialized) {
            this.pendingInspectId = null;
            this.loadApprovalInbox(reqId);
          }
        } else if (this.activeView() === 'list' && this.initialized) {
          this.selectRequest(reqId);
        } else if (this.activeView() === 'list') {
          this.pendingInspectId = reqId;
        }
      }
    });
    this.initialized = true;
    this.loadInitialData();
  }

  loadInitialData(): void {
    forkJoin({
      depts: this.catalogService.getDepartments(true),
      itemsPage: this.catalogService.getItems('', 0, 100)
    }).subscribe({
      next: ({ depts, itemsPage }) => {
        if (depts.length > 0) {
          const mappedDepts = depts.map((d) => ({
            DEPARTMENT_ID: d.id,
            DEPARTMENT_NAME: d.departmentName
          }));
          this.departments.set(mappedDepts);
          this.departmentId.set(mappedDepts[0].DEPARTMENT_ID);
        }
        this.itemsCatalog.set(
          itemsPage.content.map((it) => ({
            ITEM_ID: it.id,
            ITEM_CODE: it.itemCode,
            ITEM_NAME: it.itemName,
            QUANTITY: Number(it.quantity ?? 0),
            MIN_STOCK_LEVEL: Number(it.minStockLevel ?? 0),
            BLOCKED_FOR_ISSUE: Boolean(it.blockedForIssue),
            ACTIVE: Boolean(it.active)
          }))
        );
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load catalog metadata.');
        this.cdr.markForCheck();
      }
    });

    this.refreshRequests();
  }

  switchApprovalInbox(tab: 'hod' | 'admin'): void {
    if (tab === 'admin' && !this.isAdmin()) return;
    this.approvalInboxTab.set(tab);
    this.selectedRequestId.set(0);
    this.inspectedDetail.set(null);
    this.formError.set('');
    this.approvalRemark.set('');
    this.loadApprovalInbox();
  }

  /** Loads either the HOD inbox (PENDING_HOD scoped to user dept) or Admin inbox (HOD_APPROVED). */
  loadApprovalInbox(preserveSelectedId?: number): void {
    const targetId = preserveSelectedId ?? this.pendingInspectId ?? undefined;
    this.pendingInspectId = null;
    const tab = this.approvalInboxTab();
    const status = tab === 'admin' ? 'HOD_APPROVED' : 'PENDING_HOD';
    const deptName = tab === 'hod' && this.userDeptName() ? this.userDeptName() : null;

    this.requestService.getRequests(status, null, 0, 50, deptName).subscribe({
      next: (reqPage) => {
        const mapped = reqPage.content.map((r) => this.mapSummary(r));
        this.requests.set(mapped);
        if (targetId) {
          this.loadRequestDetail(targetId);
        } else {
          this.inspectedDetail.set(null);
          if (mapped.length > 0) {
            this.loadRequestDetail(mapped[0].REQUEST_ID);
          } else {
            this.selectedRequestId.set(0);
          }
        }
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load approval inbox.');
        this.cdr.markForCheck();
      }
    });
  }

  refreshRequests(): void {
    if (this.activeView() === 'approvals') {
      this.loadApprovalInbox();
      this.requestService.getRequestCounts().subscribe({
        next: (counts) => {
          this.statusCounts.set(counts);
          this.cdr.markForCheck();
        }
      });
      return;
    }
    const deptFilter = this.departmentFilter().trim() || null;
    forkJoin({
      reqPage: this.requestService.getRequests('', null, 0, 50, deptFilter),
      counts: this.requestService.getRequestCounts()
    }).subscribe({
      next: ({ reqPage, counts }) => {
        const mappedReqs = reqPage.content.map((r) => this.mapSummary(r));
        this.requests.set(mappedReqs);
        this.statusCounts.set(counts);
        if (this.activeView() === 'list' && this.pendingInspectId) {
          const inspectId = this.pendingInspectId;
          this.pendingInspectId = null;
          this.selectRequest(inspectId);
        } else if (!this.selectedRequestId() && mappedReqs.length > 0) {
          const pendingOrFirst =
            mappedReqs.find((r) => r.STATUS === 'PENDING_HOD' || r.STATUS === 'HOD_APPROVED') ?? mappedReqs[0];
          this.loadRequestDetail(pendingOrFirst.REQUEST_ID);
        }
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load material requests.');
        this.cdr.markForCheck();
      }
    });
  }

  loadRequestDetail(requestId: number): void {
    this.selectedRequestId.set(requestId);
    this.requestService.getRequestById(requestId).subscribe({
      next: (detail) => {
        this.applyRequestDetail(detail);
        const hasIssued =
          detail.status === 'ISSUED' ||
          detail.status === 'PARTIAL' ||
          detail.status === 'PARTIALLY_ISSUED' ||
          (detail.history ?? []).some((h) => h.action === 'ISSUED' || h.action === 'PARTIAL_ISSUED' || h.action === 'PARTIALLY_ISSUED');
        if (hasIssued) {
          this.loadIssuedBatchInfo(requestId);
        }
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Failed to load request detail.');
        this.cdr.markForCheck();
      }
    });
  }

  private loadIssuedBatchInfo(requestId: number): void {
    const localMeta = this.readLocalBatchMeta(requestId);
    if (localMeta.length > 0) {
      this.issuedBatchDetails.update((prev) => ({ ...prev, [requestId]: localMeta }));
    }

    if (!this.canIssueStock() && !this.authService.hasRole('AUDITOR')) return;

    this.inventoryService
      .getStockOut(0, 200)
      .pipe(catchError(() => of(null)))
      .subscribe((page) => {
        if (!page) return;
        const matched = page.content.filter((r) => r.requestId === requestId);
        if (matched.length === 0) return;
        const manualIds = new Set(localMeta.filter((m) => m.manualBatch).map((m) => m.stockInId));
        const merged = matched.map((r) => ({
          stockInId: r.stockInId,
          itemName: r.itemName,
          quantityOut: r.quantityOut,
          manualBatch: manualIds.has(r.stockInId)
        }));
        this.issuedBatchDetails.update((prev) => ({ ...prev, [requestId]: merged }));
        this.cdr.markForCheck();
      });
  }

  private readLocalBatchMeta(
    requestId: number
  ): Array<{ stockInId: number; itemName: string; quantityOut: number; manualBatch?: boolean }> {
    try {
      const raw = localStorage.getItem('ims_stockout_batch_meta');
      if (!raw) return [];
      const map = JSON.parse(raw) as Record<
        string,
        Array<{ stockInId: number; itemName: string; quantityOut: number; manualBatch?: boolean }>
      >;
      return Array.isArray(map[String(requestId)]) ? map[String(requestId)] : [];
    } catch {
      return [];
    }
  }

  selectedRequest = computed(() => {
    const id = this.selectedRequestId();
    const fromInbox = this.requests().find((r) => r.REQUEST_ID === id);
    if (fromInbox) return fromInbox;
    const inspected = this.inspectedDetail();
    return inspected && inspected.REQUEST_ID === id ? inspected : null;
  });

  selectedRequestItems = computed(() =>
    this.requestItems().filter((i) => i.REQUEST_ID === this.selectedRequestId())
  );

  /** Sorts request history by monotonic sequence ID and interpolates live Stock IN batch IDs on issued entries. */
  selectedRequestHistory = computed(() => {
    const reqId = this.selectedRequestId();
    const batches = this.issuedBatchDetails()[reqId] ?? [];
    return this.history()
      .filter((h) => h.REQUEST_ID === reqId)
      .slice()
      .sort((a, b) => a.ID - b.ID)
      .map((h) => {
        const isIssued =
          h.ACTION === 'ISSUED' || h.ACTION === 'PARTIAL_ISSUED' || h.ACTION === 'PARTIALLY_ISSUED';
        if (!isIssued) return h;
        const isGenericFifo = !h.REMARK || /via\s+fifo/i.test(h.REMARK);
        if (!isGenericFifo) {
          const isBatchRemark = /batch\s*#/i.test(h.REMARK ?? '');
          return isBatchRemark ? { ...h, ISSUE_MODE: 'batch' as const } : h;
        }
        if (batches.length === 0) {
          return { ...h, ISSUE_MODE: 'fifo' as const };
        }

        const batchSummary =
          batches.length === 1
            ? `Batch #${batches[0].stockInId} (${batches[0].itemName} × ${batches[0].quantityOut})`
            : batches.map((b) => `Batch #${b.stockInId} (${b.itemName} × ${b.quantityOut})`).join(', ');
        const prefix =
          h.ACTION === 'PARTIAL_ISSUED' || h.ACTION === 'PARTIALLY_ISSUED'
            ? 'Stock partially issued'
            : 'Stock issued';
        const hasManual = batches.some((b) => b.manualBatch);
        const remark = hasManual
          ? `${prefix} from ${batchSummary}`
          : `${prefix} via FIFO (${batchSummary})`;
        return { ...h, REMARK: remark, ISSUE_MODE: (hasManual ? 'batch' : 'fifo') as 'batch' | 'fifo' };
      });
  });

  filteredRequests = computed(() => {
    const filter = this.statusFilter();
    const dept = this.departmentFilter().trim().toLowerCase();
    return this.requests().filter((r) => {
      if (filter === 'PARTIALLY_ISSUED' || filter === 'PARTIAL') {
        if (r.STATUS !== 'PARTIAL' && r.STATUS !== 'PARTIALLY_ISSUED') return false;
      } else if (filter !== 'ALL' && r.STATUS !== filter) {
        return false;
      }
      if (dept && r.DEPARTMENT_NAME.toLowerCase() !== dept) return false;
      return true;
    });
  });

  readonly statusOptions: Array<'ALL' | RequestStatus> = [
    'ALL',
    'PENDING_HOD',
    'MODIFY',
    'HOD_APPROVED',
    'APPROVED',
    'PARTIALLY_ISSUED',
    'ISSUED',
    'REJECTED',
    'CANCELLED'
  ];

  statusTabs = computed<SpotlightTabItem[]>(() => {
    const counts = this.statusCounts();
    const list = this.requests();
    return this.statusOptions.map((st) => {
      const count =
        st === 'PARTIALLY_ISSUED'
          ? (counts['PARTIAL'] ?? 0) + (counts['PARTIALLY_ISSUED'] ?? 0) ||
            list.filter((r) => r.STATUS === 'PARTIAL' || r.STATUS === 'PARTIALLY_ISSUED').length
          : counts[st] ?? (st === 'ALL' ? list.length : list.filter((r) => r.STATUS === st).length);
      return { value: st, label: st, count };
    });
  });

  onStatusTabChange(value: string) {
    this.statusFilter.set(value as 'ALL' | RequestStatus);
  }

  onDepartmentFilterChange(value: string) {
    this.departmentFilter.set(value);
  }

  currentStep = computed(() => {
    const status = this.selectedRequest()?.STATUS;
    if (!status || status === 'MODIFY') return 1;
    if (status === 'PENDING_HOD' || status === 'PENDING') return 2;
    if (status === 'HOD_APPROVED') return 3;
    if (status === 'APPROVED' || status === 'PARTIALLY_ISSUED' || status === 'PARTIAL' || status === 'ISSUED') return 4;
    return 1;
  });

  readonly storyDesks = [
    { n: 1, left: 8, label: 'Requester' },
    { n: 2, left: 30, label: 'HOD' },
    { n: 3, left: 52, label: 'Admin' },
    { n: 4, left: 72, label: 'Store' }
  ];

  trackByIdx(index: number): number {
    return index;
  }

  /** Phase implied by the real request status when no animation is running. */
  private idlePhase = computed<StoryPhase>(() => {
    if (this.activeView() === 'new') return this.storyHold() ?? 'draft';
    switch (this.selectedRequest()?.STATUS) {
      case 'PENDING_HOD':
      case 'PENDING': return 'hodReview';
      case 'HOD_APPROVED': return 'adminReview';
      case 'APPROVED':
      case 'PARTIAL':
      case 'PARTIALLY_ISSUED':
      case 'ISSUED': return 'ready';
      case 'MODIFY': return 'modifyBack';
      case 'REJECTED':
      case 'CANCELLED': return 'rejected';
      default: return 'draft';
    }
  });

  phase = computed<StoryPhase>(() => (this.storyPhase() !== 'idle' ? this.storyPhase() : this.idlePhase()));

  /** Sheet position (% of the stage) for the current phase: Requester 8, HOD 30, Admin 52, Store 72. */
  docLeft = computed(() => {
    const at = (this.storyFrom() === 'hod' ? 30 : 52);
    switch (this.phase()) {
      case 'draft': case 'sealed': case 'sendBack': case 'modifyBack': return 8;
      case 'send1': case 'hodReview': case 'hodStamp': return 30;
      case 'send2': case 'adminReview': case 'adminStamp': return 52;
      case 'send3': case 'load': case 'ready': return 72;
      case 'modifyStamp': case 'rejectStamp': case 'rejected': return at;
      default: return 8;
    }
  });

  /** Which desk is "live" (1 Requester, 2 HOD, 3 Admin, 4 Store). */
  activeDesk = computed(() => {
    switch (this.phase()) {
      case 'send1': case 'hodReview': case 'hodStamp': return 2;
      case 'send2': case 'adminReview': case 'adminStamp': return 3;
      case 'send3': case 'load': case 'ready': return 4;
      case 'modifyStamp': case 'rejectStamp': case 'rejected': return this.storyFrom() === 'hod' ? 2 : 3;
      default: return 1;
    }
  });

  /** Rows drawn on the sheet: live from the form while drafting, the snapshot while animating, else real line items. */
  docRows(): Array<{ label: string; qty: number }> {
    if (this.storyPhase() !== 'idle' || (this.activeView() === 'new' && this.storyHold())) return this.storySnapshot();
    if (this.activeView() === 'new') {
      return this.draftLines().map((l) => ({
        label: l.STOCK_ID ? this.getItemLabel(l.STOCK_ID) : '',
        qty: Number(l.REQUEST_QTY) || 0
      }));
    }
    return this.selectedRequestItems().map((it) => ({
      label: this.getItemLabel(it.STOCK_ID),
      qty: Number(it.APPROVED_QTY) || Number(it.REQUEST_QTY) || 0
    }));
  }

  /** Crates the storekeeper picks for the truck: one per line, max 4. */
  crateList(): number[] {
    return Array.from({ length: Math.min(this.docRows().length, 4) }, (_, i) => i);
  }

  storyState = computed(() => {
    const phase = this.phase();
    const idx = STORY_ORDER.indexOf(phase);
    const failed = phase === 'rejectStamp' || phase === 'rejected';
    const modify = phase === 'modifyStamp' || phase === 'sendBack' || phase === 'modifyBack';
    const stamps = {
      sub: !modify && !failed && idx >= 1,
      hod: !modify && !failed && idx >= 4,
      admin: !modify && !failed && idx >= 7,
      modify,
      reject: failed
    };
    const step =
      idx >= 8 ? 4 : idx >= 5 ? 3 : idx >= 2 ? 2 : modify ? 1 : failed ? (this.storyFrom() === 'hod' ? 2 : 3) : 1;
    const n = this.docRows().filter((r) => r.label).length || this.docRows().length;
    const captions: Record<StoryPhase, string> = {
      idle: '',
      draft: this.activeView() === 'new' ? `Requester is preparing the material list${n ? ' · ' + n + ' item(s)' : ''}` : 'Requester Loading Dock',
      sealed: 'Request submitted · stamped & sealed',
      send1: 'Sent to HOD for review',
      hodReview: this.storyPulse() === 'none' ? 'Waiting at HOD desk · awaiting review' : 'HOD is verifying each line item',
      hodStamp: 'HOD approved ✔',
      send2: 'Forwarded to Admin for final approval',
      adminReview: this.storyPulse() === 'none' ? 'Waiting at Admin desk · awaiting final approval' : 'Admin is checking quantities & stock',
      adminStamp: 'Final approval granted ✔',
      send3: 'Released to Store',
      load: 'Store is picking & loading crates onto the truck',
      ready: 'Truck loaded · ready for Dispatch',
      modifyStamp: 'Modification required · stamped',
      sendBack: 'Sent back to the requester',
      modifyBack: 'Waiting for requester to edit & resubmit',
      rejectStamp: 'Request rejected',
      rejected: 'Request closed · rejected'
    };
    const tone: 'blue' | 'amber' | 'red' | 'green' = failed ? 'red' : modify ? 'amber' : phase === 'ready' ? 'green' : 'blue';
    const bubble =
      phase === 'hodReview' ? { desk: 2, text: this.storyPulse() === 'none' ? 'Awaiting HOD' : 'Reviewing…' }
      : phase === 'adminReview' ? { desk: 3, text: this.storyPulse() === 'none' ? 'Awaiting Admin' : 'Checking…' }
      : phase === 'draft' && this.activeView() === 'new' ? { desk: 1, text: 'Writing list…' }
      : phase === 'modifyBack' ? { desk: 1, text: 'Needs changes' }
      : phase === 'load' ? { desk: 4, text: 'Loading…' }
      : { desk: 0, text: '' };
    return {
      phase, step, stamps, tone, bubble,
      caption: captions[phase],
      flying: phase === 'send1' || phase === 'send2' || phase === 'send3' || phase === 'sendBack',
      reviewing: this.storyPulse() !== 'none' && (phase === 'hodReview' || phase === 'adminReview'),
      checked: !modify && !failed && idx >= 4,
      landing: phase === 'sealed' || phase === 'hodStamp' || phase === 'adminStamp' || phase === 'modifyStamp' || phase === 'rejectStamp',
      isModify: modify, isCleared: phase === 'ready', isPulsing: this.storyPulse() !== 'none',
      fillPct: this.docLeft()
    };
  });

  /** Runs the cinematic sequence for a real workflow event (or the full replay). */
  private triggerStoryPulse(kind: StoryKind): void {
    this.clearStoryTimers();
    if (kind === 'hod') this.storyFrom.set('hod');
    if (kind === 'admin') this.storyFrom.set('admin');
    const rows =
      kind === 'submitted'
        ? this.draftLines().filter((l) => l.STOCK_ID).map((l) => ({ label: this.getItemLabel(l.STOCK_ID as number), qty: Number(l.REQUEST_QTY) || 0 }))
        : this.selectedRequestItems().map((it) => ({ label: this.getItemLabel(it.STOCK_ID), qty: Number(it.APPROVED_QTY) || Number(it.REQUEST_QTY) || 0 }));
    if (kind === 'replay' && rows.length === 0) {
      rows.push({ label: 'Sample item A', qty: 10 }, { label: 'Sample item B', qty: 4 }, { label: 'Sample item C', qty: 6 });
    }
    this.storySnapshot.set(rows);
    const review = 800 + Math.min(rows.length, 4) * 280;
    const load = 1000 + Math.min(rows.length, 4) * 420;
    const seqs: Record<StoryKind, Array<[StoryPhase, number]>> = {
      submitted: [['sealed', 1100], ['send1', 1700]],
      hod: [['hodReview', review], ['hodStamp', 1100], ['send2', 1700]],
      admin: [['adminReview', review], ['adminStamp', 1100], ['send3', 1600], ['load', load], ['ready', 700]],
      modify: [['modifyStamp', 1100], ['sendBack', 1700]],
      reject: [['rejectStamp', 1200], ['rejected', 800]],
      replay: [['draft', 1700], ['sealed', 1100], ['send1', 1700], ['hodReview', review], ['hodStamp', 1100], ['send2', 1700],
               ['adminReview', review], ['adminStamp', 1100], ['send3', 1600], ['load', load], ['ready', 1800]]
    };
    this.storyPulse.set(kind);
    let t = 0;
    seqs[kind].forEach(([ph, ms], i) => {
      if (i === 0) this.storyPhase.set(ph);
      else this.storyTimers.push(setTimeout(() => { this.storyPhase.set(ph); this.cdr.markForCheck(); }, t));
      t += ms;
    });
    this.storyTimers.push(setTimeout(() => {
      this.storyPhase.set('idle');
      this.storyPulse.set('none');
      if (kind === 'submitted') this.storyHold.set('hodReview');
      this.cdr.markForCheck();
    }, t));
  }

  /** Replays the whole journey for the selected request (or a sample sheet) - handy for Track view and demos. */
  replayStory(): void {
    this.storySnapshot.set([]);
    this.triggerStoryPulse('replay');
  }

  private clearStoryTimers(): void {
    this.storyTimers.forEach(clearTimeout);
    this.storyTimers = [];
  }

  ngOnDestroy(): void {
    this.clearStoryTimers();
  }

  goBack() {
    this.router.navigate(['/dashboard']);
  }

  addLine() {
    this.storyHold.set(null);
    this.draftLines.update((list) => [...list, { STOCK_ID: null, REQUEST_QTY: 1, REMARKS: '' }]);
  }

  removeLine(index: number) {
    this.storyHold.set(null);
    if (this.draftLines().length <= 1) return;
    this.draftLines.update((list) => list.filter((_, i) => i !== index));
  }

  resetForm() {
    this.storyHold.set(null);
    this.editingRequestId.set(null);
    this.editingModifyNote.set('');
    this.requestDate.set(this.todayIso());
    this.purpose.set('');
    this.draftLines.set([{ STOCK_ID: null, REQUEST_QTY: 1, REMARKS: '' }]);
    this.formError.set('');
    this.successMessage.set('');
  }

  cancelModifyEdit() {
    this.resetForm();
    void this.router.navigate(['/material-requests/list']);
  }

  /** Loads a MODIFY request back into the New/Edit form so the requester can update & resubmit the same ID. */
  startModifyRequest(requestId: number) {
    this.formError.set('');
    this.successMessage.set('');
    this.listInspectOpen.set(false);
    this.requestService.getRequestById(requestId).subscribe({
      next: (detail) => {
        // Enforce creator-only edit integrity even if invoked programmatically.
        if (detail.status !== 'MODIFY' || detail.requestedBy !== this.currentEmpCode()) {
          this.formError.set('Only the original requester can edit and resubmit this request.');
          this.cdr.markForCheck();
          return;
        }
        this.applyRequestDetail(detail);
        const modEntry = [...(detail.history ?? [])]
          .reverse()
          .find((h) => h.action === 'MODIFY_REQUESTED');
        this.editingRequestId.set(detail.requestId);
        this.editingModifyNote.set(modEntry?.remark || 'Please review and update your request.');
        this.requestDate.set(detail.requestDate || this.todayIso());
        this.purpose.set(detail.purpose ?? '');
        this.draftLines.set(
          detail.items?.length
            ? detail.items.map((it) => ({
                STOCK_ID: it.stockId,
                REQUEST_QTY: it.requestQty,
                REMARKS: it.remarks ?? ''
              }))
            : [{ STOCK_ID: null, REQUEST_QTY: 1, REMARKS: '' }]
        );
        void this.router.navigate(['/material-requests/new']);
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Unable to load request for modification.');
        this.cdr.markForCheck();
      }
    });
  }

  submitRequest() {
    this.formError.set('');
    this.successMessage.set('');

    const lines = this.draftLines();
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].STOCK_ID) {
        this.formError.set(`Row ${i + 1}: Item is mandatory.`);
        return;
      }
      if (!this.requestableItems().some((it) => it.ITEM_ID === lines[i].STOCK_ID)) {
        this.formError.set(`Row ${i + 1}: Selected item is blocked or inactive.`);
        return;
      }
      const qtyErr = validateWholeQty(lines[i].REQUEST_QTY, `Row ${i + 1}: Request Qty`, 15, false);
      if (qtyErr) {
        this.formError.set(qtyErr);
        return;
      }
    }

    const editId = this.editingRequestId();
    const payload = {
      requestDate: this.requestDate() || undefined,
      purpose: this.purpose().trim() || undefined,
      items: lines.map((l) => ({
        itemId: Number(l.STOCK_ID),
        quantity: Number(l.REQUEST_QTY),
        remarks: l.REMARKS.trim() || undefined
      }))
    };

    this.submitting.set(true);
    const req$ = editId
      ? this.requestService.resubmitRequest(editId, payload)
      : this.requestService.createRequest(payload);

    req$.subscribe({
      next: (saved) => {
        this.submitting.set(false);
        this.editingRequestId.set(null);
        this.editingModifyNote.set('');
        this.applyRequestDetail(saved);
        this.triggerStoryPulse('submitted');
        this.purpose.set('');
        this.draftLines.set([{ STOCK_ID: null, REQUEST_QTY: 1, REMARKS: '' }]);
        this.successMessage.set(
          editId
            ? `Request ${saved.requestId} modified & resubmitted (${saved.status}).`
            : `Request ${saved.requestId} submitted (${saved.status}).`
        );
        this.refreshRequests();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.submitting.set(false);
        this.formError.set(err.message || 'Failed to submit material request.');
      }
    });
  }

  selectRequest(requestId: number) {
    this.formError.set('');
    this.approvalRemark.set('');
    this.loadRequestDetail(requestId);
    if (this.activeView() === 'list') {
      this.listInspectOpen.set(true);
    }
  }

  closeListInspect() {
    this.listInspectOpen.set(false);
  }

  openInApprovals(requestId: number) {
    this.listInspectOpen.set(false);
    this.pendingInspectId = requestId;
    this.loadRequestDetail(requestId);
    this.router.navigate(['/material-requests/approvals']);
  }

  goToView(view: 'new' | 'approvals' | 'list') {
    this.storyHold.set(null);
    this.router.navigate(['/material-requests', view]);
  }

  canHodApproveSelected = computed(() => {
    const req = this.selectedRequest();
    return !!req && req.STATUS === 'PENDING_HOD' && (this.isApprover() || this.isAdmin());
  });

  canAdminApproveSelected = computed(() => {
    const req = this.selectedRequest();
    return !!req && req.STATUS === 'HOD_APPROVED' && this.isAdmin();
  });

  canRejectSelected = computed(() => this.canHodApproveSelected() || this.canAdminApproveSelected());

  /** Validates approval quantities across all line items before submitting HOD or Admin approval. */
  private validateApprovalQuantities(): boolean {
    for (const it of this.selectedRequestItems()) {
      const approved = Number(it.APPROVED_QTY);
      if (approved <= 0) {
        this.formError.set('Approved Qty must be greater than 0. Use Reject instead.');
        return false;
      }
      const qtyErr = validateWholeQty(it.APPROVED_QTY, 'Approved Qty', 15, false);
      if (qtyErr) {
        this.formError.set(qtyErr);
        return false;
      }
      if (approved > Number(it.REQUEST_QTY)) {
        this.formError.set(
          `Approved Qty for ${this.getItemLabel(it.STOCK_ID)} cannot exceed Requested Qty (${it.REQUEST_QTY}).`
        );
        return false;
      }
    }
    return true;
  }

  /** Stage 1 approval (HOD/Admin): moves PENDING_HOD -> HOD_APPROVED; blocks 0-qty approvals (LOW-01). */
  hodApproveSelectedRequest() {
    const req = this.selectedRequest();
    if (!req || req.STATUS !== 'PENDING_HOD') return;
    this.formError.set('');

    if (!this.validateApprovalQuantities()) return;

    this.requestService
      .hodApproveRequest(req.REQUEST_ID, {
        remark: this.approvalRemark().trim() || 'Confirmed by HOD',
        items: this.selectedRequestItems().map((it) => ({
          requestItemId: it.REQUEST_ITEM_ID,
          approvedQty: Number(it.APPROVED_QTY)
        }))
      })
      .subscribe({
        next: (updated) => {
          this.applyRequestDetail(updated);
          this.triggerStoryPulse('hod');
          this.approvalRemark.set('');
          this.refreshRequests();
        },
        error: (err: Error) => this.formError.set(err.message || 'Failed to confirm HOD approval.')
      });
  }

  /** Stage 2 final approval (Admin): moves HOD_APPROVED -> APPROVED for Store Issue; blocks 0-qty approvals. */
  approveSelectedRequest() {
    const req = this.selectedRequest();
    if (!req || req.STATUS !== 'HOD_APPROVED' || !this.isAdmin()) return;
    this.formError.set('');

    if (!this.validateApprovalQuantities()) return;

    this.requestService
      .approveRequest(req.REQUEST_ID, {
        remark: this.approvalRemark().trim() || 'Final approval by Admin',
        items: this.selectedRequestItems().map((it) => ({
          requestItemId: it.REQUEST_ITEM_ID,
          approvedQty: Number(it.APPROVED_QTY)
        }))
      })
      .subscribe({
        next: (updated) => {
          this.applyRequestDetail(updated);
          this.triggerStoryPulse('admin');
          this.approvalRemark.set('');
          this.refreshRequests();
        },
        error: (err: Error) => this.formError.set(err.message || 'Failed to approve request.')
      });
  }

  readonly currentEmpCode = computed(() => this.authService.session()?.empCode ?? 0);

  /** Returns the latest HOD modification note for the currently selected request. */
  latestModifyRemark = computed(() => {
    const mod = [...this.selectedRequestHistory()]
      .reverse()
      .find((h) => h.ACTION === 'MODIFY_REQUESTED');
    return mod?.REMARK ?? null;
  });

  canEditModifyRequest(req: MaterialRequestHeader): boolean {
    return req.STATUS === 'MODIFY' && req.REQUESTED_BY === this.currentEmpCode();
  }

  /** Only Stock OUT roles (ADMIN, ITEMISSUER, STOREKEEPER) can jump directly to Stock OUT for approved/partial requests. */
  canStockOutRequest(req: MaterialRequestHeader): boolean {
    return (
      this.canIssueStock() &&
      (req.STATUS === 'APPROVED' || req.STATUS === 'PARTIAL' || req.STATUS === 'PARTIALLY_ISSUED')
    );
  }

  openInStockOut(requestId: number): void {
    this.listInspectOpen.set(false);
    void this.router.navigate(['/stock-out'], { queryParams: { requestId } });
  }

  canCancelRequest(req: MaterialRequestHeader): boolean {
    const isCancellable = req.STATUS === 'PENDING_HOD' || req.STATUS === 'PENDING' || req.STATUS === 'MODIFY';
    return isCancellable && (req.REQUESTED_BY === this.currentEmpCode() || this.isAdmin());
  }

  /** Sends the selected request back to the requester with MODIFY status and required HOD/Admin instructions. */
  requestModificationSelected() {
    const req = this.selectedRequest();
    if (!req || (req.STATUS !== 'PENDING_HOD' && req.STATUS !== 'HOD_APPROVED' && req.STATUS !== 'PENDING')) return;
    this.formError.set('');
    this.successMessage.set('');
    const remark = this.approvalRemark().trim();
    if (!remark) {
      this.formError.set('Please enter modification instructions in the remark box before clicking Modify.');
      return;
    }

    this.storyFrom.set(req.STATUS === 'HOD_APPROVED' ? 'admin' : 'hod');
    this.requestService.requestModification(req.REQUEST_ID, remark).subscribe({
      next: (updated) => {
        this.applyRequestDetail(updated);
        this.triggerStoryPulse('modify');
        this.approvalRemark.set('');
        this.successMessage.set(`Request ${req.REQUEST_ID} sent back to requester for modification.`);
        this.refreshRequests();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Failed to request modification.');
        this.cdr.markForCheck();
      }
    });
  }

  cancelRequest(requestId: number) {
    this.formError.set('');
    this.requestService.cancelRequest(requestId).subscribe({
      next: (updated) => {
        this.applyRequestDetail(updated);
        this.refreshRequests();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.formError.set(err.message || 'Failed to cancel request.');
        this.cdr.markForCheck();
      }
    });
  }

  rejectSelectedRequest() {
    const req = this.selectedRequest();
    if (!req || (req.STATUS !== 'PENDING_HOD' && req.STATUS !== 'HOD_APPROVED')) return;
    this.formError.set('');
    const reason = this.approvalRemark().trim() || 'Rejected';
    this.storyFrom.set(req.STATUS === 'HOD_APPROVED' ? 'admin' : 'hod');

    this.requestService
      .rejectRequest(req.REQUEST_ID, { reason, remark: reason })
      .subscribe({
        next: (updated) => {
          this.applyRequestDetail(updated);
          this.triggerStoryPulse('reject');
          this.approvalRemark.set('');
          this.refreshRequests();
        },
        error: (err: Error) => this.formError.set(err.message || 'Failed to reject request.')
      });
  }

  private applyRequestDetail(detail: RequestResponse): void {
    const header = this.mapSummary(detail);
    this.selectedRequestId.set(header.REQUEST_ID);
    this.inspectedDetail.set(header);

    this.requests.update((list) => {
      const exists = list.some((r) => r.REQUEST_ID === header.REQUEST_ID);
      if (exists) {
        return list.map((r) => (r.REQUEST_ID === header.REQUEST_ID ? header : r));
      }
      return this.activeView() === 'approvals' ? list : [header, ...list];
    });

    const mappedItems: MaterialRequestItem[] = (detail.items ?? []).map((it) => ({
      REQUEST_ITEM_ID: it.requestItemId,
      REQUEST_ID: detail.requestId,
      STOCK_ID: it.stockId,
      BATCH_ID: it.batchId,
      REQUEST_QTY: it.requestQty,
      // Auto-fill App Qty with Requested Qty during HOD review while keeping the input editable.
      APPROVED_QTY:
        detail.status === 'PENDING_HOD' && (!it.approvedQty || it.approvedQty <= 0)
          ? it.requestQty
          : it.approvedQty,
      ISSUED_QTY: it.issuedQty,
      REMARKS: it.remarks
    }));

    this.requestItems.update((all) => [
      ...all.filter((i) => i.REQUEST_ID !== detail.requestId),
      ...mappedItems
    ]);

    const session = this.authService.session();
    const mappedHist: MaterialRequestHistory[] = (detail.history ?? []).map((h) => ({
      ID: h.id,
      REQUEST_ID: detail.requestId,
      ACTION: h.action,
      ACTION_BY: h.actionBy,
      ACTION_BY_NAME: h.actionByName ?? (h.actionBy === session?.empCode ? session.empName ?? null : null),
      ACTION_AT: h.actionAt,
      REMARK: h.remark
    }));

    this.history.update((all) => [
      ...all.filter((h) => h.REQUEST_ID !== detail.requestId),
      ...mappedHist
    ]);
  }

  private mapSummary(r: RequestSummary): MaterialRequestHeader {
    return {
      REQUEST_ID: r.requestId,
      REQUEST_DATE: r.requestDate,
      DEPARTMENT_ID: r.departmentId,
      DEPARTMENT_NAME: r.departmentName?.trim() || this.getDepartmentName(r.departmentId),
      REQUESTED_BY: r.requestedBy,
      APPROVED_BY: r.approvedBy,
      STATUS: r.status,
      PURPOSE: r.purpose,
      CREATED_AT: r.createdAt
    };
  }

  getDepartmentName(deptId: number): string {
    return this.departments().find((d) => d.DEPARTMENT_ID === deptId)?.DEPARTMENT_NAME ?? `Dept ${deptId}`;
  }

  getItemLabel(stockId: number): string {
    const item = this.itemsCatalog().find((i) => i.ITEM_ID === stockId);
    return item ? `${item.ITEM_CODE} · ${item.ITEM_NAME}` : `Item ${stockId}`;
  }

  getUserName(empCode: number | null): string {
    if (!empCode) return '—';
    return `EMP-${empCode}`;
  }

  getHistoryStageClass(action: string): string {
    switch (action) {
      case 'SUBMITTED':
        return 'submitted';
      case 'HOD_CONFIRMED':
      case 'HOD_MODIFIED':
      case 'HOD_APPROVED':
        return 'hod';
      case 'APPROVED':
        return 'approved';
      case 'PARTIAL_ISSUED':
      case 'PARTIAL':
        return 'partial';
      case 'ISSUED':
        return 'issued';
      case 'REJECTED':
      case 'CANCELLED':
        return 'rejected';
      default:
        return 'submitted';
    }
  }

  getNextPendingLabel(status: RequestStatus): string | null {
    switch (status) {
      case 'PENDING_HOD':
      case 'PENDING':
        return 'Awaiting Department HOD Review';
      case 'HOD_APPROVED':
        return 'Awaiting Admin Final Approval';
      case 'APPROVED':
        return 'Ready for Store Issue (Dispatch)';
      case 'PARTIAL':
      case 'PARTIALLY_ISSUED':
        return 'Partial Issue — Remaining Items Pending Dispatch';
      default:
        return null;
    }
  }

  getRouteTracker(req: MaterialRequestHeader, history: MaterialRequestHistory[]) {
    const actions = new Set(history.map((h) => h.ACTION));
    const status = req.STATUS;
    const isRejected = status === 'REJECTED' || status === 'CANCELLED';

    const hodDone =
      actions.has('HOD_CONFIRMED') ||
      actions.has('HOD_MODIFIED') ||
      actions.has('HOD_APPROVED') ||
      status === 'HOD_APPROVED' ||
      status === 'APPROVED' ||
      status === 'PARTIAL' ||
      status === 'PARTIALLY_ISSUED' ||
      status === 'ISSUED';
    const adminDone =
      actions.has('APPROVED') ||
      status === 'APPROVED' ||
      status === 'PARTIAL' ||
      status === 'PARTIALLY_ISSUED' ||
      status === 'ISSUED';
    const issuedDone = status === 'ISSUED';

    let progress = 16;
    let statusLabel = 'En route to HOD Review';

    if (issuedDone) {
      progress = 100;
      statusLabel = 'Delivered · All Items Issued';
    } else if (status === 'PARTIAL' || status === 'PARTIALLY_ISSUED') {
      progress = 88;
      statusLabel = 'Partial Issue · Remaining in Transit';
    } else if (adminDone) {
      progress = 80;
      statusLabel = 'Approved · En route to Store Issue';
    } else if (hodDone) {
      progress = 50;
      statusLabel = 'HOD Confirmed · En route to Admin';
    }

    if (isRejected) {
      progress = adminDone ? 66 : hodDone ? 33 : 16;
      statusLabel = status === 'REJECTED' ? 'Halted · Request Rejected' : 'Halted · Request Cancelled';
    }

    const stations = [
      { label: 'Submitted', done: true, active: !hodDone && !isRejected, halted: false },
      { label: 'HOD Review', done: hodDone, active: hodDone && !adminDone && !isRejected, halted: isRejected && !hodDone },
      { label: 'Admin Approved', done: adminDone, active: adminDone && !issuedDone && !isRejected, halted: isRejected && hodDone && !adminDone },
      { label: status === 'PARTIAL' || status === 'PARTIALLY_ISSUED' ? 'Partial Issue' : 'Issued', done: issuedDone, active: false, halted: isRejected && adminDone }
    ];

    return { progress, statusLabel, isRejected, issuedDone, stations };
  }

  private todayIso(): string {
    return new Date().toISOString().slice(0, 10);
  }

  exportExcel() {
    const rows = this.filteredRequests().map((r) => ({
      'Request ID': r.REQUEST_ID,
      'Request Date': r.REQUEST_DATE,
      Department: r.DEPARTMENT_NAME,
      'Requested By': this.getUserName(r.REQUESTED_BY),
      'Approved By': this.getUserName(r.APPROVED_BY),
      Purpose: r.PURPOSE ?? '',
      Status: r.STATUS,
      'Created At': r.CREATED_AT.slice(0, 10)
    }));
    exportRowsToExcel(rows, 'Material Requests', 'material_requests');
  }
}