import { ChangeDetectorRef, Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { AuditLogResponse, AuditService } from '../services/audit.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { SmartDate, type DateRangeValue } from '../shared/smart-date/smart-date';

export interface InvAuditLog {
  AUDIT_ID: number;
  USER_ID: number | null;
  ACTION_TYPE: string;
  TABLE_NAME: string;
  RECORD_ID: number | null;
  ACTION_DATE: string;
  OLD_VALUE: string | null;
  NEW_VALUE: string | null;
}

/**
 * Audit Logs view: filters INV_AUDIT_LOG by date range, action type, table, and user ID, with JSON diff inspection.
 */
@Component({
  selector: 'app-audit-logs',
  standalone: true,
  imports: [CommonModule, FormsModule, SmartDate],
  templateUrl: './audit-logs.html',
  styleUrl: './audit-logs.css'
})
export class AuditLogs implements OnInit {
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly auditService = inject(AuditService);

  readonly actionTypes = [
    'SUBMITTED',
    'DRAFT',
    'MODIFY_REQUESTED',
    'RESUBMITTED',
    'HOD_APPROVED',
    'HOD_MODIFIED',
    'APPROVED',
    'PARTIAL_ISSUED',
    'ISSUED',
    'REJECTED',
    'CANCELLED',
    'RECEIVED',
    'STOCK_IN',
    'STOCK_OUT',
    'BATCH_EXPIRED',
    'INSERT',
    'UPDATE'
  ];
  readonly tableNames = [
    'INV_CATEGORY_MASTER',
    'INV_SUB_CATEGORY_GROUPS',
    'INV_ITEM_MASTER',
    'INV_STOCK_IN_DETAIL',
    'INV_STOCK_OUT_DETAIL',
    'INV_MATERIAL_REQUESTS',
    'INV_MATERIAL_RETURNS'
  ];
  readonly pageSizeOptions = [50, 100, 200, 500];

  logs = signal<InvAuditLog[]>([]);
  loading = signal(false);
  loadError = signal('');

  fromDate = signal('');
  toDate = signal('');
  selectedActionType = signal('ALL');
  selectedTableName = signal('ALL');
  userIdFilter = signal('');
  recordIdFilter = signal('');
  currentPage = signal(0);
  pageSize = signal(100);
  totalElements = signal(0);
  totalPages = signal(1);
  isLastPage = signal(true);
  selectedLog = signal<InvAuditLog | null>(null);

  availableActionTypes = computed(() => {
    const merged = new Set(this.actionTypes);
    for (const log of this.logs()) {
      if (log.ACTION_TYPE) merged.add(log.ACTION_TYPE);
    }
    return Array.from(merged);
  });

  availableTableNames = computed(() => {
    const merged = new Set(this.tableNames);
    for (const log of this.logs()) {
      if (log.TABLE_NAME) merged.add(log.TABLE_NAME);
    }
    return Array.from(merged);
  });

  filteredLogs = computed(() => this.logs());

  ngOnInit(): void {
    this.fetchLogs();
  }

  /** Validates date range (LOW-06) and fetches matching audit log entries. */
  fetchLogs(): void {
    this.loadError.set('');
    // Guard against inverted date ranges before hitting audit-service
    if (this.fromDate() && this.toDate() && this.fromDate() > this.toDate()) {
      this.loading.set(false);
      this.loadError.set('From Date cannot be after To Date.');
      return;
    }
    const recId = this.recordIdFilter().trim();
    if (recId && !/^\d+$/.test(recId)) {
      this.loading.set(false);
      this.loadError.set('Record ID must be a valid number.');
      return;
    }
    this.loading.set(true);

    this.auditService
      .getAuditLogs({
        fromDate: this.fromDate(),
        toDate: this.toDate(),
        actionType: this.selectedActionType(),
        tableName: this.selectedTableName(),
        userId: this.userIdFilter(),
        recordId: recId,
        page: this.currentPage(),
        size: this.pageSize()
      })
      .subscribe({
        next: (page) => {
          this.logs.set(page.content.map((l) => this.mapLog(l)));
          this.totalElements.set(page.totalElements ?? page.content.length);
          this.totalPages.set(Math.max(1, page.totalPages ?? 1));
          this.isLastPage.set(page.last ?? true);
          this.loading.set(false);
          this.cdr.markForCheck();
        },
        error: (err: Error) => {
          this.loading.set(false);
          this.loadError.set(err.message || 'Unable to load audit logs.');
          this.cdr.markForCheck();
        }
      });
  }

  goBack() {
    this.router.navigate(['/dashboard']);
  }

  onDateRangeChange(range: DateRangeValue) {
    this.fromDate.set(range.from);
    this.toDate.set(range.to);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  onActionChange(value: string) {
    this.selectedActionType.set(value);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  onTableChange(value: string) {
    this.selectedTableName.set(value);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  onUserIdChange(value: string) {
    this.userIdFilter.set(value);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  onRecordIdChange(value: string) {
    this.recordIdFilter.set(value);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  onPageSizeChange(size: number | string) {
    const parsed = Number(size) || 100;
    this.pageSize.set(parsed);
    this.currentPage.set(0);
    this.fetchLogs();
  }

  goToPage(page: number) {
    if (page < 0 || page >= this.totalPages()) return;
    this.currentPage.set(page);
    this.fetchLogs();
  }

  resetFilters() {
    this.fromDate.set('');
    this.toDate.set('');
    this.selectedActionType.set('ALL');
    this.selectedTableName.set('ALL');
    this.userIdFilter.set('');
    this.recordIdFilter.set('');
    this.currentPage.set(0);
    this.fetchLogs();
  }

  openSnapshot(log: InvAuditLog) {
    this.selectedLog.set(log);
  }

  closeSnapshot() {
    this.selectedLog.set(null);
  }

  private mapLog(l: AuditLogResponse): InvAuditLog {
    return {
      AUDIT_ID: l.auditId,
      USER_ID: l.userId,
      ACTION_TYPE: l.actionType,
      TABLE_NAME: l.tableName,
      RECORD_ID: l.recordId,
      ACTION_DATE: l.actionDate,
      OLD_VALUE: l.oldValue,
      NEW_VALUE: l.newValue
    };
  }

  exportExcel() {
    const rows = this.filteredLogs().map((log) => ({
      'Audit ID': log.AUDIT_ID,
      'Action Date': log.ACTION_DATE,
      'User ID': log.USER_ID ?? '',
      'Action Type': log.ACTION_TYPE,
      'Table Name': log.TABLE_NAME,
      'Record ID': log.RECORD_ID ?? '',
      'Old Value': log.OLD_VALUE ?? '',
      'New Value': log.NEW_VALUE ?? ''
    }));
    exportRowsToExcel(rows, 'Audit Logs', 'audit_logs');
  }
}
