import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { Subscription, catchError, forkJoin, interval, of } from 'rxjs';
import { AuditService } from '../services/audit.service';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService } from '../services/inventory.service';
import { RequestService, RequestSummary, ReturnResponse } from '../services/request.service';
import { AquariumToggleComponent } from '../shared/aquarium-toggle/aquarium-toggle.component';
import { GlassCube } from '../shared/glass-cube/glass-cube';
import { SpotlightCardDirective } from '../shared/spotlight-card.directive';

interface SubMenuItem {
  name: string;
  route: string;
  count?: number;
  roles?: string[];
}

interface MenuItem {
  name: string;
  key: 'dashboard' | 'inventory' | 'stock-in' | 'stock-out' | 'requests' | 'returns' | 'audit-logs' | 'reports' | 'licences' | 'transfers' | 'assets' | 'settings';
  route?: string;
  roles?: string[];
  children?: SubMenuItem[];
}

interface StatCard {
  title: string;
  value: string;
  change: string;
  key: 'value' | 'stock' | 'assets' | 'licences';
  color: 'blue' | 'green' | 'purple' | 'orange';
}

interface CategorySlice {
  name: string;
  percent: number;
  color: string;
  dashArray: string;
  dashOffset: number;
}

/**
 * Main application shell & Dashboard overview: sliding sidebar, topbar search/notifications/profile, theme toggle, and 10s live KPIs.
 */
@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, SpotlightCardDirective, AquariumToggleComponent, GlassCube],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css'
})
export class Dashboard implements OnInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly inventoryService = inject(InventoryService);
  private readonly auditService = inject(AuditService);
  private readonly catalogService = inject(CatalogService);
  private readonly requestService = inject(RequestService);

  readonly currentSession = this.authService.session;
  /** True when the user only holds REQUESTER/APPROVER access and must see department-scoped Dashboard data only. */
  readonly isDeptScopedOnly = computed(
    () => !this.authService.hasAnyRole('ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')
  );
  /** True for roles permitted to open the /inventory route from dashboard links. */
  readonly canViewInventory = computed(() =>
    this.authService.hasAnyRole('ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')
  );
  /** Target route for the Recent Activity "View All" link based on the caller's role. */
  readonly recentActivityRoute = computed(() =>
    !this.isDeptScopedOnly()
      ? '/stock-in'
      : this.authService.hasAnyRole('APPROVER')
      ? '/material-requests/approvals'
      : '/material-requests/list'
  );
  readonly profileLabel = computed(() => {
    const s = this.currentSession();
    if (!s) return 'Not Signed In';
    return s.empName ? `${s.empName} (${s.empCode})` : `Emp ${s.empCode}`;
  });
  readonly profileRoles = computed(() => {
    const s = this.currentSession();
    if (!s) return 'Guest Session';
    const roles = s.roles?.length ? s.roles.join(' · ') : 'REQUESTER';
    return s.deptName ? `${s.deptName} · ${roles}` : roles;
  });
  readonly profileInitials = computed(() => {
    const s = this.currentSession();
    if (!s) return 'IM';
    if (s.empName) {
      const parts = s.empName.trim().split(/\s+/);
      return parts.length >= 2
        ? `${parts[0][0]}${parts[1][0]}`.toUpperCase()
        : s.empName.slice(0, 2).toUpperCase();
    }
    return String(s.empCode).slice(-2);
  });

  isSidebarCollapsed = false;
  isMobileSidebarOpen = false;
  openSubmenus: Record<string, boolean> = {
    requests: false,
    returns: false
  };

  // Topbar interactive widgets (Command Search, Notifications, Profile)
  globalSearch = signal('');
  isSearchOpen = signal(false);
  isNotificationsOpen = signal(false);
  isProfileOpen = signal(false);

  notifications: Array<{
    id: number;
    title: string;
    detail: string;
    route: string;
    type: string;
    queryParams?: Record<string, string | number>;
  }> = [];

  readonly quickTargets: Array<{ label: string; category: string; route: string; roles?: string[] }> = [
    { label: 'Dashboard Overview', category: 'Page', route: '/dashboard' },
    { label: 'Item Master (Inventory)', category: 'Page', route: '/inventory', roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR'] },
    { label: 'Stock IN (FIFO Receipts)', category: 'Page', route: '/stock-in', roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'] },
    { label: 'Stock OUT (FIFO Issue)', category: 'Page', route: '/stock-out', roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'] },
    { label: 'Material Requests & Approvals', category: 'Page', route: '/material-requests' },
    { label: 'Material Returns', category: 'Page', route: '/material-returns' },
    { label: 'Audit Logs', category: 'Page', route: '/audit-logs', roles: ['ADMIN', 'APPROVER', 'AUDITOR'] },
    { label: 'Reports & Analytics', category: 'Page', route: '/reports' }
  ];

  searchResults = computed(() => {
    const allowed = this.quickTargets.filter((t) => !t.roles || this.authService.hasAnyRole(...t.roles));
    const q = this.globalSearch().trim().toLowerCase();
    if (!q) return allowed.slice(0, 6);
    return allowed.filter(
      (t) => t.label.toLowerCase().includes(q) || t.category.toLowerCase().includes(q)
    );
  });

  menuItems: MenuItem[] = [
    { name: 'Dashboard', key: 'dashboard', route: '/dashboard' },
    { name: 'Inventory', key: 'inventory', route: '/inventory', roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR'] },
    { name: 'Stock IN', key: 'stock-in', route: '/stock-in', roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'] },
    { name: 'Stock OUT', key: 'stock-out', route: '/stock-out', roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'] },
    {
      name: 'Material Requests',
      key: 'requests',
      route: '/material-requests',
      children: [
        { name: 'New Request', route: '/material-requests/new' },
        { name: 'Approvals', route: '/material-requests/approvals', roles: ['ADMIN', 'APPROVER'] },
        { name: 'All Requests', route: '/material-requests/list' }
      ]
    },
    {
      name: 'Material Returns',
      key: 'returns',
      route: '/material-returns',
      children: [
        { name: 'New Return', route: '/material-returns/new' },
        {
          name: 'Inspect & Approve',
          route: '/material-returns/inspect',
          roles: ['ADMIN', 'APPROVER', 'ITEMRECEIVER', 'STOREKEEPER']
        },
        { name: 'All Returns', route: '/material-returns/list' }
      ]
    },
    { name: 'Audit Logs', key: 'audit-logs', route: '/audit-logs', roles: ['ADMIN', 'APPROVER', 'AUDITOR'] },
    { name: 'Reports', key: 'reports', route: '/reports' },
    { name: 'Assets', key: 'assets' },
    { name: 'Licences', key: 'licences' },
    { name: 'Transfers', key: 'transfers' },
    { name: 'Settings', key: 'settings' }
  ];

  visibleMenuItems = computed<MenuItem[]>(() =>
    this.menuItems
      .filter((item) => !item.roles || this.authService.hasAnyRole(...item.roles))
      .map((item) =>
        item.children
          ? {
              ...item,
              children: item.children.filter((c) => !c.roles || this.authService.hasAnyRole(...c.roles))
            }
          : item
      )
  );

  stats: StatCard[] = [
    {
      title: 'Total Inventory Value',
      value: '₹ 0',
      change: '0%',
      key: 'value',
      color: 'blue'
    },
    {
      title: 'Total Stock Items',
      value: '0',
      change: '0%',
      key: 'stock',
      color: 'green'
    },
    {
      title: 'Low Stock Alerts',
      value: '0',
      change: 'Active',
      key: 'assets',
      color: 'orange'
    },
    {
      title: 'Pending Approvals',
      value: '0',
      change: 'Queue',
      key: 'licences',
      color: 'purple'
    }
  ];

  readonly donutCircumference = 2 * Math.PI * 58;

  categories: CategorySlice[] = [];

  usedItems: Array<{ name: string; quantity: string; icon: string }> = [];

  lowStockItems: Array<{ name: string; stock: number }> = [];

  expiringBatches: Array<{
    itemName: string;
    itemCode: string;
    batchQrCode: string;
    expiryDate: string;
    remainingQty: number;
    daysLeft: number;
    suggestion: string;
  }> = [];

  recentInventoryUpdates: Array<{
    itemCode: string;
    name: string;
    totalIn: number;
    totalOut: number;
    closingStock: number;
    status: string;
    statusClass: string;
  }> = [];

  categoryConsumption: Array<{ name: string; quantity: number; value: number; percent: number }> = [];
  departmentConsumption: Array<{ departmentName: string; quantity: number; value: number; percent: number }> = [];
  monthlyUsage: Array<{ month: string; inQty: number; outQty: number; outValue: number }> = [];

  recentActivities: Array<{ title: string; detail: string; time: string; icon: string; bgClass: string }> = [];

  private refreshSub?: Subscription;
  private isRefreshing = false;
  private deptNameMap = new Map<number, string>();
  compactTotalValue = '₹ 0';

  ngOnInit(): void {
    this.loadLiveStockOverview();
    this.loadWorkflowNotifications();
    this.refreshSub = interval(10000).subscribe(() => {
      this.loadLiveStockOverview();
      this.loadWorkflowNotifications();
    });
  }

  ngOnDestroy(): void {
    this.refreshSub?.unsubscribe();
  }

  /** Refreshes KPIs, category valuation donut (with decimals), top used items, consumption, and expiry alerts. */
  private loadLiveStockOverview(): void {
    if (!this.authService.session() || this.isRefreshing) return;
    this.isRefreshing = true;

    const palette = ['#257bf4', '#34c759', '#f59e0b', '#6366f1', '#14b8a6', '#94a3b8'];
    const deptScopedOnly = this.isDeptScopedOnly();
    const emptyLedger = { content: [], totalElements: 0, totalPages: 0, size: 0, number: 0 };

    forkJoin({
      summary: this.auditService.getDashboardSummary(),
      analytics: this.auditService.getDashboardAnalytics(),
      // Department-scoped users (REQUESTER/APPROVER) skip warehouse stock-ledger & expiry queries;
      // catchError prevents a 403 on either inventory endpoint from blanking the whole dashboard.
      ledgerPage: deptScopedOnly
        ? of(emptyLedger)
        : this.inventoryService.getStockLedger(0, 8).pipe(catchError(() => of(emptyLedger))),
      expiring: deptScopedOnly
        ? of([])
        : this.inventoryService.getExpiringStock(30).pipe(catchError(() => of([]))),
      departments: this.catalogService.getDepartments().pipe(catchError(() => of([])))
    }).subscribe({
      next: ({ summary, analytics, ledgerPage, expiring, departments }) => {
        if (deptScopedOnly) {
          // Populate KPI cards and donut chart strictly from department-scoped analytics.
          const deptTotalValue = analytics.departmentConsumption.reduce((sum, d) => sum + (Number(d.value) || 0), 0);
          const deptTotalQty = analytics.departmentConsumption.reduce((sum, d) => sum + (Number(d.quantity) || 0), 0);
          const deptLabel = this.currentSession()?.deptName || 'Department';

          this.stats[0] = { ...this.stats[0], title: 'Dept Consumption Value', value: `₹ ${deptTotalValue.toLocaleString('en-IN')}`, change: deptLabel };
          this.compactTotalValue = this.formatCompactInr(deptTotalValue);
          this.stats[1] = { ...this.stats[1], title: 'Dept Units Issued', value: String(deptTotalQty), change: `${summary.topUsedItems.length} items` };
          this.stats[2] = { ...this.stats[2], title: 'Categories Used', value: String(analytics.categoryConsumption.length), change: 'Department' };
          this.stats[3] = { ...this.stats[3], title: 'Pending Approvals', value: String(summary.pendingApprovalsCount), change: 'Requests' };

          // Weight donut slices by spend value, falling back to quantity when item prices are zero.
          const useValueWeight = analytics.categoryConsumption.some((c) => Number(c.value) > 0);
          const totalCatWeight = analytics.categoryConsumption.reduce(
            (sum, c) => sum + (useValueWeight ? Number(c.value) || 0 : Number(c.quantity) || 0),
            0
          );
          this.categories = this.buildDonutSlices(
            analytics.categoryConsumption.map((c, idx) => {
              const weight = useValueWeight ? Number(c.value) || 0 : Number(c.quantity) || 0;
              const pct = totalCatWeight > 0 ? Math.round((weight / totalCatWeight) * 10000) / 100 : 0;
              return { name: c.name, percent: pct, color: palette[idx % palette.length] };
            })
          );
        } else {
          this.stats[0] = {
            ...this.stats[0],
            value: `₹ ${summary.totalInventoryValue.toLocaleString('en-IN')}`,
            change: 'Live'
          };
          this.compactTotalValue = this.formatCompactInr(summary.totalInventoryValue);
          this.stats[1] = {
            ...this.stats[1],
            value: String(summary.totalStockItems),
            change: `${ledgerPage.totalElements} SKUs`
          };
          this.stats[2] = {
            ...this.stats[2],
            value: String(summary.lowStockCount),
            change: summary.lowStockCount > 0 ? 'Attention' : 'Healthy'
          };
          this.stats[3] = {
            ...this.stats[3],
            value: String(summary.pendingApprovalsCount),
            change: 'Requests'
          };

          this.categories = this.buildDonutSlices(
            summary.categoryValuation.map((c, idx) => ({
              name: c.name,
              percent: Math.round((Number(c.percent) || 0) * 100) / 100,
              color: palette[idx % palette.length]
            }))
          );
        }

        this.usedItems = summary.topUsedItems.map((u) => ({
          name: `${u.itemName} (${u.itemCode})`,
          quantity: `${u.quantity} units`,
          icon: this.pickItemIcon(u.itemName)
        }));

        // Hide warehouse-wide low-stock items from department-scoped (REQUESTER/APPROVER) users.
        this.lowStockItems = deptScopedOnly
          ? []
          : summary.lowStockItems.map((l) => ({
              name: `${l.itemName} (${l.itemCode})`,
              stock: l.quantity
            }));

        const todayMs = new Date().setHours(0, 0, 0, 0);
        this.expiringBatches = expiring.map((e) => {
          const expMs = e.expiryDate ? new Date(e.expiryDate).getTime() : todayMs;
          const daysLeft = Math.max(0, Math.ceil((expMs - todayMs) / 86400000));
          const suggestion =
            daysLeft <= 7
              ? 'Urgent: Issue via FIFO immediately'
              : 'Prioritize in next Stock OUT';
          return {
            itemName: e.itemName,
            itemCode: e.itemCode,
            batchQrCode: e.batchQrCode,
            expiryDate: e.expiryDate ?? '—',
            remainingQty: e.remainingQty,
            daysLeft,
            suggestion
          };
        });

        this.recentInventoryUpdates = ledgerPage.content.map((s) => ({
          itemCode: s.itemCode,
          name: s.itemName,
          totalIn: s.totalIn,
          totalOut: s.totalOut,
          closingStock: s.closingStock,
          status:
            s.status === 'BLOCKED'
              ? 'Blocked'
              : s.status === 'OUT_OF_STOCK'
              ? 'Out of Stock'
              : s.status === 'LOW_STOCK'
              ? 'Low Stock'
              : 'In Stock',
          statusClass: s.status === 'IN_STOCK' ? 'available' : 'warning'
        }));

        const maxCatQty = Math.max(1, ...analytics.categoryConsumption.map((c) => c.quantity));
        this.categoryConsumption = analytics.categoryConsumption.map((c) => ({
          ...c,
          percent: Math.round((c.quantity / maxCatQty) * 100)
        }));

        const deptMap = new Map(departments.map((dep) => [dep.id, dep.departmentName]));
        this.deptNameMap = deptMap;
        const maxDeptQty = Math.max(1, ...analytics.departmentConsumption.map((d) => d.quantity));
        this.departmentConsumption = analytics.departmentConsumption.map((d) => {
          const rawName = (d.departmentName ?? '').trim();
          const resolvedName =
            !rawName || /^Dept\s*#?\d+$/i.test(rawName)
              ? deptMap.get(d.departmentId) || rawName || `Department ${d.departmentId}`
              : rawName;
          return {
            departmentName: resolvedName,
            quantity: d.quantity,
            value: d.value,
            percent: Math.round((d.quantity / maxDeptQty) * 100)
          };
        });

        this.monthlyUsage = analytics.monthlyUsage;

        this.recentActivities = summary.recentActivity.slice(0, 5).map((a) => ({
          title: `${a.actionType} · ${a.tableName}`,
          detail: `Record ${a.recordId ?? '—'} by Emp ${a.userId ?? '—'}`,
          time: a.actionDate.slice(0, 16).replace('T', ' '),
          icon: a.actionType === 'APPROVE' ? '✓' : a.actionType.startsWith('QR') ? '⇄' : '•',
          bgClass: a.actionType === 'APPROVE' ? 'green-bg' : a.actionType === 'UPDATE' ? 'blue-bg' : 'orange-bg'
        }));

        this.isRefreshing = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isRefreshing = false;
        // Keep clean empty state if services are unreachable
      }
    });
  }

  /** Maps item names to matching SVG icon keys so Top Used Items display relevant symbols. */
  private pickItemIcon(itemName: string): string {
    const n = (itemName || '').toLowerCase();
    if (/paper|ream|book|note|file|folder|pen|marker|stationery/.test(n)) return 'ream';
    if (/soap|sanitiz|wash|clean|brush|detergent|wipe|tissue/.test(n)) return 'sanitizer';
    if (/drink|water|juice|tea|coffee|milk|bottle|cola|soda/.test(n)) return 'bottle';
    if (/mouse|keyboard|toner|printer|laptop|cable|usb|ram|ssd|monitor|adapter/.test(n)) return 'toner';
    if (/spray|freshener|mist|aerosol|disinfect/.test(n)) return 'spray';
    return 'box';
  }

  private formatCompactInr(amount: number): string {
    const val = Number(amount) || 0;
    const abs = Math.abs(val);
    const sign = val < 0 ? '-' : '';
    if (abs >= 1_00_00_000) {
      return `${sign}₹ ${(abs / 1_00_00_000).toFixed(2)} Cr`;
    }
    if (abs >= 1_00_000) {
      return `${sign}₹ ${(abs / 1_00_000).toFixed(2)} L`;
    }
    if (abs >= 1_000) {
      return `${sign}₹ ${(abs / 1_000).toFixed(1)} K`;
    }
    return `${sign}₹ ${Math.round(abs).toLocaleString('en-IN')}`;
  }

  get isDashboardOverview(): boolean {
    return this.router.url === '/dashboard' || this.router.url === '/';
  }

  toggleSidebar() {
    if (window.innerWidth <= 900) {
      this.isMobileSidebarOpen = !this.isMobileSidebarOpen;
    } else {
      this.isSidebarCollapsed = !this.isSidebarCollapsed;
    }
  }

  closeMobileSidebar() {
    this.isMobileSidebarOpen = false;
  }

  onNavClick() {
    if (window.innerWidth <= 900) {
      this.isMobileSidebarOpen = false;
    }
  }

  toggleSubmenu(item: MenuItem) {
    if (this.isSidebarCollapsed && item.route) {
      this.navigateTo(`${item.route}/list`);
      return;
    }
    this.openSubmenus[item.key] = !this.openSubmenus[item.key];
  }

  isParentRouteActive(item: MenuItem): boolean {
    return item.route ? this.router.url.startsWith(item.route) : false;
  }

  @HostListener('window:resize')
  onResize() {
    if (window.innerWidth > 900 && this.isMobileSidebarOpen) {
      this.isMobileSidebarOpen = false;
    }
  }

  /** Closes topbar popovers (search, notifications, profile) whenever a click lands outside them. */
  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    if (!this.isSearchOpen() && !this.isNotificationsOpen() && !this.isProfileOpen()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.search-wrap') && !target?.closest('.popover-anchor')) {
      this.closeAllPopovers();
    }
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      this.isSearchOpen.set(true);
      this.isNotificationsOpen.set(false);
      this.isProfileOpen.set(false);
    } else if (event.key === 'Escape') {
      this.closeAllPopovers();
    }
  }

  navigateTo(route: string, queryParams?: Record<string, string | number>) {
    this.closeAllPopovers();
    this.globalSearch.set('');
    void this.router.navigate([route], queryParams ? { queryParams } : undefined);
  }

  signOut() {
    this.closeAllPopovers();
    this.authService.logout();
    void this.router.navigate(['/login']);
  }

  toggleNotifications() {
    this.isNotificationsOpen.update((v) => !v);
    if (this.isNotificationsOpen()) {
      this.loadWorkflowNotifications();
    }
    this.isProfileOpen.set(false);
    this.isSearchOpen.set(false);
  }

  /**
   * Builds role-based workflow notifications for Material Requests, Material Returns, Stock Out, and Stock In restocks
   * instead of repeating dashboard low-stock or expiry widgets.
   */
  private loadWorkflowNotifications(): void {
    const session = this.authService.session();
    if (!session) return;

    const isAdmin = this.authService.hasAnyRole('ADMIN');
    const isApprover = this.authService.hasAnyRole('APPROVER');
    const canIssue = this.authService.hasAnyRole('ADMIN', 'ITEMISSUER', 'STOREKEEPER');
    const canReviewRet = this.authService.canReviewReturns();
    const canReceive = this.authService.canReceiveStock();
    const isPureRequester = this.isDeptScopedOnly() && !isApprover;
    const emptyPage = { content: [] as RequestSummary[], totalElements: 0, totalPages: 0, size: 0, number: 0 };
    const emptyRetPage = { content: [] as ReturnResponse[], totalElements: 0, totalPages: 0, size: 0, number: 0 };
    const req$ = (cond: boolean, status: string, size = 5) =>
      cond ? this.requestService.getRequests(status, null, 0, size).pipe(catchError(() => of(emptyPage))) : of(emptyPage);
    const ret$ = (cond: boolean, status: string) =>
      cond ? this.requestService.getReturns(status, 0, 5).pipe(catchError(() => of(emptyRetPage))) : of(emptyRetPage);

    forkJoin({
      pendingHod: req$(isApprover || isAdmin, 'PENDING_HOD'),
      hodApproved: req$(isAdmin, 'HOD_APPROVED'),
      readyIssue: req$(canIssue, 'APPROVED'),
      partialIssue: req$(canIssue, 'PARTIAL'),
      pendingReturns: ret$(canReviewRet, 'RECEIVED'),
      ownRequests: req$(isPureRequester, '', 6),
      ownReturns: ret$(isPureRequester, '')
    }).subscribe({
      next: ({ pendingHod, hodApproved, readyIssue, partialIssue, pendingReturns, ownRequests, ownReturns }) => {
        const items: Array<{
          id: number;
          title: string;
          detail: string;
          route: string;
          type: string;
          ts: number;
          queryParams?: Record<string, string | number>;
        }> = [];
        const push = (
          title: string,
          detail: string,
          route: string,
          ts: string,
          type = 'alert',
          queryParams?: Record<string, string | number>
        ) => items.push({ id: items.length + 1, title, detail, route, type, ts: Date.parse(ts) || 0, queryParams });
        const deptLabel = (r: RequestSummary) => {
          const name =
            r.departmentName && !/^Dept\s*#?\d+$/i.test(r.departmentName.trim())
              ? r.departmentName
              : this.deptNameMap.get(r.departmentId) || r.departmentName || `Dept ${r.departmentId}`;
          return name.replace(/#/g, '');
        };

        // Stage 1: HOD approval queue (PENDING_HOD)
        for (const r of pendingHod.content) {
          push(
            `HOD Approval Needed · REQ ${r.requestId}`,
            `${deptLabel(r)} · Emp ${r.requestedBy}${r.purpose ? ' · ' + r.purpose : ''}`,
            '/material-requests/approvals',
            r.createdAt || r.requestDate,
            'alert',
            { requestId: r.requestId, tab: 'hod' }
          );
        }

        // Stage 2: Admin final approval queue (HOD_APPROVED)
        for (const r of hodApproved.content) {
          push(
            `Admin Approval Needed · REQ ${r.requestId}`,
            `${deptLabel(r)} · Ready for Stage 2`,
            '/material-requests/approvals',
            r.createdAt || r.requestDate,
            'alert',
            { requestId: r.requestId, tab: 'admin' }
          );
        }

        // Stage 3: Storekeeper / Item Issuer Stock-OUT queue (APPROVED & PARTIAL)
        for (const r of [...readyIssue.content, ...partialIssue.content]) {
          const isPartial = r.status === 'PARTIAL' || r.status === 'PARTIALLY_ISSUED';
          push(
            `${isPartial ? 'Partial Issue Pending' : 'Ready for Stock OUT'} · REQ ${r.requestId}`,
            `${deptLabel(r)} · Issue approved items`,
            '/stock-out',
            r.createdAt || r.requestDate,
            'alert',
            { requestId: r.requestId }
          );
        }

        // Returns & Stock-In restock inspection queue (RECEIVED)
        for (const ret of pendingReturns.content) {
          push(
            `${canReceive ? 'Return / Restock' : 'Return Inspection'} · ${ret.returnNumber}`,
            `${ret.returnType === 'SUPPLIER_RETURN' ? 'Supplier' : 'Department'} · Emp ${ret.createdBy}`,
            '/material-returns/inspect',
            ret.createdAt || ret.returnDate,
            'info',
            { returnId: ret.returnId }
          );
        }

        // Requester's own request & return progress updates
        if (isPureRequester) {
          const statusMsg: Record<string, string> = {
            PENDING_HOD: 'Awaiting HOD approval',
            MODIFY: 'Modification requested · Click to edit',
            HOD_APPROVED: 'HOD confirmed · Awaiting Admin',
            APPROVED: 'Approved · Ready for Stock OUT',
            PARTIAL: 'Partially issued by Store',
            PARTIALLY_ISSUED: 'Partially issued by Store',
            ISSUED: 'Items issued by Store',
            REJECTED: 'Rejected · View remarks'
          };
          for (const r of ownRequests.content.filter((x) => x.requestedBy === session.empCode && x.status !== 'CANCELLED').slice(0, 4)) {
            push(
              `REQ ${r.requestId} · ${r.status.replace(/_/g, ' ')}`,
              statusMsg[r.status] || 'View status',
              '/material-requests/list',
              r.createdAt || r.requestDate,
              r.status === 'REJECTED' || r.status === 'MODIFY' ? 'alert' : 'info',
              { requestId: r.requestId }
            );
          }

          for (const ret of ownReturns.content.filter((x) => x.createdBy === session.empCode && x.status !== 'CANCELLED').slice(0, 3)) {
            push(
              `Return ${ret.returnNumber} · ${ret.status}`,
              ret.status === 'RECEIVED' ? 'Awaiting inspection' : ret.status === 'APPROVED' ? 'Accepted & closed' : 'Draft pending',
              '/material-returns/list',
              ret.createdAt || ret.returnDate,
              'info',
              { returnId: ret.returnId }
            );
          }
        }

        // Sort newest-first across all queues so new requests/returns always appear at the top.
        items.sort((a, b) => b.ts - a.ts);
        this.notifications = items;
        this.cdr.markForCheck();
      }
    });
  }

  toggleProfile() {
    this.isProfileOpen.update((v) => !v);
    this.isNotificationsOpen.set(false);
    this.isSearchOpen.set(false);
  }

  closeAllPopovers() {
    this.isSearchOpen.set(false);
    this.isNotificationsOpen.set(false);
    this.isProfileOpen.set(false);
  }

  private buildDonutSlices(
    items: Array<{ name: string; percent: number; color: string }>
  ): CategorySlice[] {
    const gap = 2.5;
    let accumulated = 0;

    return items.map((item) => {
      const sliceLength = (item.percent / 100) * this.donutCircumference;
      const visibleLength = Math.max(sliceLength - gap, 0);
      const dashArray = `${visibleLength} ${this.donutCircumference - visibleLength}`;
      const dashOffset = -accumulated;
      accumulated += sliceLength;

      return {
        ...item,
        dashArray,
        dashOffset
      };
    });
  }
}
