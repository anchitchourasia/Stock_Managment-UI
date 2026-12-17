import { AfterViewInit, ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, ViewChild, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterModule } from '@angular/router';
import { Subscription, catchError, filter, forkJoin, interval, map, of, switchMap } from 'rxjs';
import { AuditService } from '../services/audit.service';
import { AuthService } from '../services/auth.service';
import { CatalogService } from '../services/catalog.service';
import { InventoryService } from '../services/inventory.service';
import { RequestResponse, RequestService, RequestSummary, ReturnResponse } from '../services/request.service';
import { SmoothScrollService } from '../services/smooth-scroll.service';
import { AquariumToggleComponent } from '../shared/aquarium-toggle/aquarium-toggle.component';
import { CatRoamService } from '../shared/cat-roam/roam.service';
import { GlassCube } from '../shared/glass-cube/glass-cube';
import { NotifSceneComponent, type NotifPeekInput } from '../shared/notif-scene/notif-scene.component';
import { STAGES, toStageKey, type StageKey } from '../shared/notif-scene/stages';
import { SpotlightCardDirective } from '../shared/spotlight-card.directive';

export type NotifStage = 'hod' | 'admin' | 'modify' | 'ready' | 'return' | 'restock' | 'rejected';

export interface WorkflowNotification {
  id: number;
  title: string;
  detail: string;
  route: string;
  type: string;
  ts?: number;
  queryParams?: Record<string, string | number>;
  dismissKey?: string;
  stage?: NotifStage;
}

interface SubMenuItem {
  name: string;
  route: string;
  queryParams?: Record<string, string>;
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
  baseColor: string;
  startDeg: number;
  endDeg: number;
  path: string;
}

/**
 * Main application shell & Dashboard overview: sliding sidebar, topbar search/notifications/profile, theme toggle, and 10s live KPIs.
 */
@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, SpotlightCardDirective, AquariumToggleComponent, GlassCube, NotifSceneComponent],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css'
})
export class Dashboard implements OnInit, AfterViewInit, OnDestroy {
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly inventoryService = inject(InventoryService);
  private readonly auditService = inject(AuditService);
  private readonly catalogService = inject(CatalogService);
  private readonly requestService = inject(RequestService);
  private readonly smoothScroll = inject(SmoothScrollService);
  private readonly catRoam = inject(CatRoamService);

  @ViewChild(NotifSceneComponent) private notifScene?: NotifSceneComponent;

  readonly currentSession = this.authService.session;
  /** True when the user only holds REQUESTER/APPROVER access and must see department-scoped Dashboard data only. */
  readonly isDeptScopedOnly = computed(
    () => !this.authService.hasAnyRole('ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')
  );
  /** True when the user only holds REQUESTER access (hides the Pending Approvals KPI card). */
  readonly isRequesterOnly = computed(
    () => !this.authService.hasAnyRole('ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')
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
  hoveredCategory = signal<number | null>(null);
  donutTilt = signal('rotateX(22deg) rotateY(0deg)');
  get hoveredSlice(): CategorySlice | null {
    const idx = this.hoveredCategory();
    return idx !== null ? this.categories[idx] ?? null : null;
  }

  isNeighborSlice(index: number): boolean {
    const active = this.hoveredCategory();
    const len = this.categories.length;
    if (active === null || len < 3 || active === index) return false;
    return (active - 1 + len) % len === index || (active + 1) % len === index;
  }

  onDonutMouseMove(event: MouseEvent): void {
    const el = event.currentTarget as HTMLElement | null;
    if (!el || this.categories.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const nx = (event.clientX - rect.left) / rect.width;
    const ny = (event.clientY - rect.top) / rect.height;
    const tiltY = ((nx - 0.5) * 18).toFixed(2);
    const tiltX = (22 - (ny - 0.5) * 14).toFixed(2);
    this.donutTilt.set(`rotateX(${tiltX}deg) rotateY(${tiltY}deg)`);

    const svgX = nx * 156;
    const svgY = ny * 156;
    const dx = svgX - 78;
    const dy = svgY - 78;
    const dist = Math.hypot(dx, dy);
    if (dist < 34 || dist > 79) {
      this.hoveredCategory.set(null);
      return;
    }
    let deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
    if (deg < 0) deg += 360;

    const idx = this.categories.findIndex((s) => deg >= s.startDeg && deg <= s.endDeg);
    this.hoveredCategory.set(idx >= 0 ? idx : null);
  }

  onDonutMouseLeave(): void {
    this.hoveredCategory.set(null);
    this.donutTilt.set('rotateX(22deg) rotateY(0deg)');
  }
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
    'stock-in': false,
    'stock-out': false,
    requests: false,
    returns: false
  };

  // Topbar interactive widgets (Command Search, Notifications, Profile)
  globalSearch = signal('');
  isSearchOpen = signal(false);
  isNotificationsOpen = signal(false);
  isProfileOpen = signal(false);

  notifications: WorkflowNotification[] = [];

  // Dispatch Bell motion & state signals
  bellState = signal<'idle' | 'waiting' | 'arriving'>('idle');
  arrivalStage = signal<NotifStage>('hod');
  arrivalSeq = signal(0);
  nudgeSeq = signal(0);
  peekItem = signal<{ item: WorkflowNotification; extraCount: number; stage: NotifStage } | null>(null);
  unseenKeys = signal<Set<string>>(new Set());
  unseenCount = computed(() => this.unseenKeys().size);
  badgeRoll = signal<{ prev: number; curr: number; seq: number }>({ prev: 0, curr: 0, seq: 0 });
  liveAnnouncement = signal('');
  popoverOpenedOnce = signal(false);
  readonly enableBellChime = false;

  readonly quickTargets: Array<{ label: string; category: string; route: string; roles?: string[] }> = [
    { label: 'Dashboard Overview', category: 'Page', route: '/dashboard' },
    { label: 'Item Master (Inventory)', category: 'Page', route: '/inventory', roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR'] },
    { label: 'Stock IN (FIFO Receipts)', category: 'Page', route: '/stock-in', roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'] },
    { label: 'Dispatch (FIFO Issue)', category: 'Page', route: '/stock-out', roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'] },
    { label: 'Material Requests & Approvals', category: 'Page', route: '/material-requests' },
    { label: 'Material Returns', category: 'Page', route: '/material-returns' },
    { label: 'Audit Logs', category: 'Page', route: '/audit-logs', roles: ['ADMIN', 'APPROVER', 'AUDITOR'] },
    { label: 'Reports & Analytics', category: 'Page', route: '/reports', roles: ['ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR', 'REQUESTER'] }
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
    {
      name: 'Stock IN',
      key: 'stock-in',
      route: '/stock-in',
      roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'],
      children: [
        { name: 'Receive Stock', route: '/stock-in' },
        { name: 'Stock IN Records', route: '/stock-in/records' }
      ]
    },
    {
      name: 'Dispatch',
      key: 'stock-out',
      route: '/stock-out',
      roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'],
      children: [
        { name: 'Issue Stock', route: '/stock-out' },
        { name: 'Dispatch Records', route: '/stock-out/records' }
      ]
    },
    {
      name: 'Material Requests',
      key: 'requests',
      route: '/material-requests',
      children: [
        { name: 'New Request', route: '/material-requests/new' },
        { name: 'Approvals', route: '/material-requests/approvals', roles: ['ADMIN', 'APPROVER'] },
        { name: 'All Requests', route: '/material-requests/list' },
        {
          name: 'Partially Issued',
          route: '/material-requests/list',
          queryParams: { status: 'PARTIALLY_ISSUED' },
          roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER']
        }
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
    { name: 'Reports', key: 'reports', route: '/reports', roles: ['ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR', 'REQUESTER'] }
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
  private isNotifLoading = false;
  private deptNameMap = new Map<number, string>();
  compactTotalValue = '₹ 0';

  private hasLoadedNotifsOnce = false;
  private prevNotifKeys = new Set<string>();
  private arrivalTimers: ReturnType<typeof setTimeout>[] = [];
  private peekTimer: ReturnType<typeof setTimeout> | null = null;
  private peekStartedAt = 0;
  private peekRemainingMs = 5000;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private nudgeCountForSet = 0;
  private baseDocTitle = typeof document !== 'undefined' ? document.title : '';
  private titlePrefixed = false;

  ngOnInit(): void {
    if (this.isDashboardOverview) {
      this.smoothScroll.acquire('dashboard');
    }
    this.loadLiveStockOverview();
    this.loadWorkflowNotifications();
    this.refreshSub = interval(30000).subscribe(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      const url = this.router.url.split('?')[0];
      if (url === '/dashboard' || url === '/') {
        this.loadLiveStockOverview();
      }
      this.loadWorkflowNotifications();
    });
    // Refresh KPIs & bell immediately when navigating back to /dashboard (shell stays mounted).
    this.refreshSub.add(
      this.router.events
        .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
        .subscribe((e) => {
          if (e.urlAfterRedirects === '/dashboard' || e.urlAfterRedirects === '/') {
            this.smoothScroll.acquire('dashboard');
            this.loadLiveStockOverview();
          } else {
            this.smoothScroll.release('dashboard');
          }
          this.loadWorkflowNotifications();
        })
    );
  }

  ngAfterViewInit(): void {
    this.catRoam.start(
      this.notifScene ?? null,
      () => this.unseenCount() > 0 || !!this.peekItem() || this.bellState() === 'arriving' || this.isNotificationsOpen()
    );
  }

  ngOnDestroy(): void {
    this.catRoam.stopAll();
    this.refreshSub?.unsubscribe();
    this.smoothScroll.release('dashboard');
    this.clearBellTimers();
    this.restoreDocTitle();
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
              : 'Prioritize in next Dispatch';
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

  get visibleStats(): StatCard[] {
    return this.isRequesterOnly()
      ? this.stats.filter((s) => s.key !== 'licences')
      : this.stats;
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
      this.navigateTo(item.children?.[0]?.route ?? item.route);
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

  @HostListener('document:visibilitychange')
  onVisibilityChange() {
    if (typeof document !== 'undefined' && !document.hidden) {
      this.restoreDocTitle();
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
      this.dismissPeek();
    }
  }

  navigateTo(route: string, queryParams?: Record<string, string | number>, dismissKey?: string) {
    if (dismissKey) {
      this.dismissNotif(dismissKey);
      this.notifications = this.notifications.filter((n) => n.dismissKey !== dismissKey);
    }
    this.closeAllPopovers();
    this.globalSearch.set('');
    void this.router.navigate([route], queryParams ? { queryParams } : undefined);
  }

  private getDismissedNotifs(): Set<string> {
    try {
      const raw = localStorage.getItem('ims_dismissed_notifs');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  }

  private dismissNotif(key: string): void {
    const set = this.getDismissedNotifs();
    set.add(key);
    try {
      localStorage.setItem('ims_dismissed_notifs', JSON.stringify([...set].slice(-100)));
    } catch {
      // Ignore storage quota/restricted errors
    }
  }

  signOut() {
    this.closeAllPopovers();
    this.authService.logout();
    void this.router.navigate(['/login']);
  }

  toggleNotifications() {
    const wasOpen = this.isNotificationsOpen();
    this.isNotificationsOpen.update((v) => !v);
    if (this.isNotificationsOpen()) {
      this.markCurrentNotificationsSeen();
      this.loadWorkflowNotifications();
    } else if (wasOpen) {
      this.popoverOpenedOnce.set(true);
    }
    this.isProfileOpen.set(false);
    this.isSearchOpen.set(false);
  }

  get currentNotifStage(): StageKey {
    const top = this.notifications[0];
    return toStageKey(top?.stage ?? (this.bellState() === 'arriving' ? this.arrivalStage() : null), top?.type);
  }

  get scenePeek(): NotifPeekInput | null {
    const p = this.peekItem();
    return p ? { title: p.item.title, detail: p.item.detail, more: p.extraCount } : null;
  }

  notifStageLabel(n: WorkflowNotification): string {
    return STAGES[toStageKey(n.stage, n.type)].label;
  }

  notifStageRgb(n: WorkflowNotification): string {
    const key = toStageKey(n.stage, n.type);
    const dark = typeof document !== 'undefined' && document.documentElement.getAttribute('data-theme') === 'dark';
    return dark ? STAGES[key].dark : STAGES[key].light;
  }

  isUnseenNotif(n: WorkflowNotification): boolean {
    return !this.popoverOpenedOnce() && this.unseenKeys().has(this.notifIdentity(n));
  }

  stageStampLabel(stage: NotifStage): string {
    const labels: Record<NotifStage, string> = {
      hod: 'HOD',
      admin: 'ADMIN',
      modify: 'MODIFY',
      ready: 'READY',
      return: 'RETURN',
      restock: 'RESTOCK',
      rejected: 'REJECTED'
    };
    return labels[stage];
  }

  dismissPeek(event?: Event): void {
    event?.stopPropagation();
    if (this.peekTimer) {
      clearTimeout(this.peekTimer);
      this.peekTimer = null;
    }
    this.peekItem.set(null);
  }

  pausePeekTimer(): void {
    if (!this.peekTimer) return;
    clearTimeout(this.peekTimer);
    this.peekTimer = null;
    const elapsed = Date.now() - this.peekStartedAt;
    this.peekRemainingMs = Math.max(800, this.peekRemainingMs - elapsed);
  }

  resumePeekTimer(): void {
    if (!this.peekItem() || this.peekTimer) return;
    this.peekStartedAt = Date.now();
    this.peekTimer = setTimeout(() => {
      this.peekItem.set(null);
      this.peekTimer = null;
    }, this.peekRemainingMs);
  }

  onPeekClick(item: WorkflowNotification): void {
    this.dismissPeek();
    this.markCurrentNotificationsSeen();
    this.navigateTo(item.route, item.queryParams, item.dismissKey);
  }

  /**
   * Builds role-based workflow notifications for Material Requests, Material Returns, Stock Out, and Stock In restocks
   * instead of repeating dashboard low-stock or expiry widgets.
   */
  private loadWorkflowNotifications(): void {
    const session = this.authService.session();
    if (!session || this.isNotifLoading) return;
    this.isNotifLoading = true;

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
      partiallyIssued: req$(canIssue, 'PARTIALLY_ISSUED'),
      pendingReturns: ret$(canReviewRet, 'RECEIVED'),
      submittedReturns: ret$(isApprover || isAdmin, 'SUBMITTED'),
      ownRequests: req$(isPureRequester, '', 6),
      ownReturns: ret$(isPureRequester, '')
    })
      .pipe(
        switchMap((res) => {
          // Fetch version/history for active request notifications so resubmitted or updated requests
          // generate a fresh dismissKey and reappear in the bell even if an earlier cycle was dismissed.
          const ownFiltered = isPureRequester
            ? res.ownRequests.content.filter((x) => x.requestedBy === session.empCode && x.status !== 'CANCELLED').slice(0, 4)
            : [];
          const reqIds = Array.from(
            new Set([
              ...res.pendingHod.content.map((r) => r.requestId),
              ...res.hodApproved.content.map((r) => r.requestId),
              ...res.readyIssue.content.map((r) => r.requestId),
              ...res.partialIssue.content.map((r) => r.requestId),
              ...res.partiallyIssued.content.map((r) => r.requestId),
              ...ownFiltered.map((r) => r.requestId)
            ])
          );
          if (reqIds.length === 0) {
            return of({ ...res, detailMap: new Map<number, RequestResponse>() });
          }
          return forkJoin(
            reqIds.map((id) => this.requestService.getRequestById(id).pipe(catchError(() => of(null))))
          ).pipe(
            map((details) => {
              const detailMap = new Map<number, RequestResponse>();
              for (const d of details) {
                if (d) detailMap.set(d.requestId, d);
              }
              return { ...res, detailMap };
            })
          );
        })
      )
      .subscribe({
      next: ({ pendingHod, hodApproved, readyIssue, partialIssue, partiallyIssued, pendingReturns, submittedReturns, ownRequests, ownReturns, detailMap }) => {
        const items: WorkflowNotification[] = [];
        const dismissed = this.getDismissedNotifs();
        const push = (
          title: string,
          detail: string,
          route: string,
          ts: string,
          type = 'alert',
          queryParams?: Record<string, string | number>,
          dismissKey?: string,
          stage?: NotifStage
        ) => {
          if (dismissKey && dismissed.has(dismissKey)) return;
          items.push({ id: items.length + 1, title, detail, route, type, ts: Date.parse(ts) || 0, queryParams, dismissKey, stage });
        };
        const deptLabel = (r: RequestSummary) => {
          const name =
            r.departmentName && !/^Dept\s*#?\d+$/i.test(r.departmentName.trim())
              ? r.departmentName
              : this.deptNameMap.get(r.departmentId) || r.departmentName || `Dept ${r.departmentId}`;
          return name.replace(/#/g, '');
        };

        const reqMeta = (r: RequestSummary, prefix: string) => {
          const detail = detailMap.get(r.requestId);
          const lastHist = detail?.history?.length ? detail.history[detail.history.length - 1] : null;
          const verSuffix = detail ? `:v${detail.version ?? 0}:h${lastHist?.id ?? 0}` : '';
          return {
            ts: lastHist?.actionAt || r.createdAt || r.requestDate,
            isResubmitted: lastHist?.action === 'RESUBMITTED',
            dismissKey: `${session.empCode}:${prefix}:${r.requestId}:${r.status}${verSuffix}`
          };
        };

        // Stage 1: HOD approval queue (PENDING_HOD)
        for (const r of pendingHod.content) {
          const meta = reqMeta(r, 'hod');
          push(
            `${meta.isResubmitted ? 'Resubmitted · ' : ''}HOD Approval Needed · REQ ${r.requestId}`,
            `${deptLabel(r)} · Emp ${r.requestedBy}${r.purpose ? ' · ' + r.purpose : ''}`,
            '/material-requests/approvals',
            meta.ts,
            'alert',
            { requestId: r.requestId, tab: 'hod' },
            meta.dismissKey,
            'hod'
          );
        }

        // Stage 2: Admin final approval queue (HOD_APPROVED)
        for (const r of hodApproved.content) {
          const meta = reqMeta(r, 'admin');
          push(
            `Admin Approval Needed · REQ ${r.requestId}`,
            `${deptLabel(r)} · Ready for Stage 2`,
            '/material-requests/approvals',
            meta.ts,
            'alert',
            { requestId: r.requestId, tab: 'admin' },
            meta.dismissKey,
            'admin'
          );
        }

        // Stage 3: Storekeeper / Item Issuer Stock-OUT queue (APPROVED, PARTIAL, PARTIALLY_ISSUED)
        const seenIssueIds = new Set<number>();
        for (const r of [...readyIssue.content, ...partialIssue.content, ...partiallyIssued.content]) {
          if (seenIssueIds.has(r.requestId)) continue;
          seenIssueIds.add(r.requestId);
          const isPartial = r.status === 'PARTIAL' || r.status === 'PARTIALLY_ISSUED';
          const meta = reqMeta(r, 'issue');
          push(
            `${isPartial ? 'Partial Issue Pending' : 'Ready for Dispatch'} · REQ ${r.requestId}`,
            `${deptLabel(r)} · Issue approved items`,
            '/stock-out',
            meta.ts,
            'alert',
            { requestId: r.requestId },
            meta.dismissKey,
            'ready'
          );
        }

        // Submitted Returns awaiting HOD receipt (SUBMITTED -> RECEIVED)
        for (const ret of submittedReturns.content) {
          push(
            `Return Approval Needed · ${ret.returnNumber}`,
            `${ret.returnType === 'SUPPLIER_RETURN' ? 'Supplier' : 'Department'} · Emp ${ret.createdBy}`,
            '/material-returns/inspect',
            ret.createdAt || ret.returnDate,
            'alert',
            { returnId: ret.returnId },
            `${session.empCode}:ret-hod:${ret.returnId}:${ret.status}`,
            'return'
          );
        }

        // Received Returns awaiting Admin final approval / Store restock (RECEIVED -> APPROVED)
        if (isAdmin || canReceive) {
          for (const ret of pendingReturns.content) {
            push(
              `${isAdmin ? 'Final Return Approval' : 'Return Received'} · ${ret.returnNumber}`,
              `${ret.returnType === 'SUPPLIER_RETURN' ? 'Supplier' : 'Department'} · Emp ${ret.createdBy}`,
              '/material-returns/inspect',
              ret.createdAt || ret.returnDate,
              isAdmin ? 'alert' : 'info',
              { returnId: ret.returnId },
              `${session.empCode}:ret-rec:${ret.returnId}:${ret.status}`,
              isAdmin ? 'return' : 'restock'
            );
          }
        }

        // Requester's own request & return progress updates
        if (isPureRequester) {
          const statusMsg: Record<string, string> = {
            PENDING_HOD: 'Awaiting HOD approval',
            MODIFY: 'Modification requested · Click to edit',
            HOD_APPROVED: 'HOD confirmed · Awaiting Admin',
            APPROVED: 'Approved · Ready for Dispatch',
            PARTIAL: 'Partially issued by Store',
            PARTIALLY_ISSUED: 'Partially issued by Store',
            ISSUED: 'Items issued by Store',
            REJECTED: 'Rejected · View remarks'
          };
          for (const r of ownRequests.content.filter((x) => x.requestedBy === session.empCode && x.status !== 'CANCELLED').slice(0, 4)) {
            const meta = reqMeta(r, 'req');
            const ownStage: NotifStage =
              r.status === 'MODIFY'
                ? 'modify'
                : r.status === 'REJECTED'
                ? 'rejected'
                : r.status === 'HOD_APPROVED'
                ? 'admin'
                : r.status === 'APPROVED' || r.status === 'PARTIAL' || r.status === 'PARTIALLY_ISSUED' || r.status === 'ISSUED'
                ? 'ready'
                : 'hod';
            push(
              `REQ ${r.requestId} · ${r.status.replace(/_/g, ' ')}`,
              statusMsg[r.status] || 'View status',
              '/material-requests/list',
              meta.ts,
              r.status === 'REJECTED' || r.status === 'MODIFY' ? 'alert' : 'info',
              { requestId: r.requestId },
              meta.dismissKey,
              ownStage
            );
          }

          for (const ret of ownReturns.content.filter((x) => x.createdBy === session.empCode && x.status !== 'CANCELLED').slice(0, 3)) {
            const retMsg =
              ret.status === 'SUBMITTED'
                ? 'Awaiting HOD receipt'
                : ret.status === 'RECEIVED'
                ? 'HOD received · Awaiting Admin approval'
                : ret.status === 'APPROVED'
                ? 'Approved & closed'
                : 'Draft pending';
            push(
              `Return ${ret.returnNumber} · ${ret.status}`,
              retMsg,
              '/material-returns/list',
              ret.createdAt || ret.returnDate,
              'info',
              { returnId: ret.returnId },
              `${session.empCode}:ret:${ret.returnId}:${ret.status}`,
              'return'
            );
          }
        }

        // Sort newest-first across all queues so new requests/returns always appear at the top.
        items.sort((a, b) => (b.ts ?? 0) - (a.ts ?? 0));
        this.processNotificationDiff(items);
        this.notifications = items;
        this.isNotifLoading = false;
        this.cdr.markForCheck();
      },
      error: () => {
        this.isNotifLoading = false;
      }
    });
  }

  private notifIdentity(n: WorkflowNotification): string {
    return n.dismissKey || `${n.route}|${n.title}`;
  }

  private getSeenNotifs(): Set<string> {
    try {
      const raw = sessionStorage.getItem('ims_seen_notifs');
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  }

  private saveSeenNotifs(set: Set<string>): void {
    try {
      sessionStorage.setItem('ims_seen_notifs', JSON.stringify([...set].slice(-120)));
    } catch {
      // Ignore storage quota/restricted errors
    }
  }

  private markCurrentNotificationsSeen(): void {
    const seen = this.getSeenNotifs();
    for (const n of this.notifications) {
      seen.add(this.notifIdentity(n));
    }
    this.saveSeenNotifs(seen);
    this.unseenKeys.set(new Set());
    this.nudgeCountForSet = 0;
    this.clearBellTimers();
    this.bellState.set('idle');
    this.dismissPeek();
    this.restoreDocTitle();
  }

  private processNotificationDiff(items: WorkflowNotification[]): void {
    const currKeys = new Set(items.map((i) => this.notifIdentity(i)));
    const seenSet = this.getSeenNotifs();
    const unseen = items.filter((i) => !seenSet.has(this.notifIdentity(i)));

    if (this.isNotificationsOpen()) {
      for (const k of currKeys) seenSet.add(k);
      this.saveSeenNotifs(seenSet);
      this.unseenKeys.set(new Set());
      this.prevNotifKeys = currKeys;
      this.bellState.set('idle');
      return;
    }

    this.unseenKeys.set(new Set(unseen.map((i) => this.notifIdentity(i))));

    if (!this.hasLoadedNotifsOnce) {
      this.hasLoadedNotifsOnce = true;
      this.prevNotifKeys = currKeys;
      this.badgeRoll.set({ prev: items.length, curr: items.length, seq: 0 });
      if (unseen.length > 0) {
        this.bellState.set('waiting');
        this.triggerGentleSwing();
        this.scheduleRenudge();
      } else {
        this.bellState.set('idle');
      }
      return;
    }

    const newlyArrived = items.filter(
      (i) => !this.prevNotifKeys.has(this.notifIdentity(i)) && !seenSet.has(this.notifIdentity(i))
    );
    const prevCount = this.notifications.length;
    this.prevNotifKeys = currKeys;

    if (prevCount !== items.length) {
      this.badgeRoll.update((b) => ({ prev: b.curr, curr: items.length, seq: b.seq + 1 }));
    }

    if (newlyArrived.length > 0) {
      this.nudgeCountForSet = 0;
      this.popoverOpenedOnce.set(false);
      this.triggerArrivalSequence(newlyArrived);
      if (typeof document !== 'undefined' && document.hidden) {
        this.setTabTitleCount(unseen.length);
      }
    } else if (unseen.length > 0 && this.bellState() === 'idle') {
      this.bellState.set('waiting');
      this.scheduleRenudge();
    } else if (unseen.length === 0) {
      this.bellState.set('idle');
      this.clearRenudgeTimer();
      this.restoreDocTitle();
    }
  }

  private triggerArrivalSequence(newlyArrived: WorkflowNotification[]): void {
    if (this.catRoam.isOut) {
      this.catRoam.requestCalmReturn(() => this.triggerArrivalSequence(newlyArrived));
      return;
    }
    const newest = newlyArrived[0];
    const stage: NotifStage = newest.stage ?? (newest.type === 'alert' ? 'hod' : 'ready');
    const activePeek = this.peekItem();
    const coalesce = this.bellState() === 'arriving' || (activePeek && Date.now() - this.peekStartedAt < 1500);

    if (coalesce && activePeek) {
      this.arrivalStage.set(stage);
      this.arrivalSeq.update((s) => s + 1);
      this.liveAnnouncement.set(`New notification: ${newest.title}`);
      this.showPeekCard(newest, activePeek.extraCount + newlyArrived.length, stage);
      this.cdr.markForCheck();
      return;
    }

    this.clearArrivalTimers();
    this.arrivalStage.set(stage);
    this.bellState.set('arriving');
    this.arrivalSeq.update((s) => s + 1);
    this.liveAnnouncement.set(`New notification: ${newest.title}`);
    this.playChime();
    this.showPeekCard(newest, Math.max(0, newlyArrived.length - 1), stage);

    this.arrivalTimers.push(
      setTimeout(() => {
        this.bellState.set(this.unseenCount() > 0 ? 'waiting' : 'idle');
        this.scheduleRenudge();
        this.cdr.markForCheck();
      }, 2300)
    );
  }

  private triggerGentleSwing(): void {
    this.nudgeSeq.update((s) => s + 1);
  }

  private showPeekCard(item: WorkflowNotification, extraCount: number, stage: NotifStage): void {
    if (this.peekTimer) {
      clearTimeout(this.peekTimer);
      this.peekTimer = null;
    }
    this.peekItem.set({ item, extraCount, stage });
    this.peekRemainingMs = 5000;
    this.peekStartedAt = Date.now();
    this.peekTimer = setTimeout(() => {
      this.peekItem.set(null);
      this.peekTimer = null;
      this.cdr.markForCheck();
    }, this.peekRemainingMs);
  }

  private scheduleRenudge(): void {
    this.clearRenudgeTimer();
    if (this.unseenCount() === 0 || this.isNotificationsOpen() || this.nudgeCountForSet >= 3) return;
    this.nudgeTimer = setTimeout(() => {
      if (this.unseenCount() === 0 || this.isNotificationsOpen() || this.nudgeCountForSet >= 3) return;
      this.nudgeCountForSet += 1;
      this.nudgeSeq.update((s) => s + 1);
      this.cdr.markForCheck();
      this.scheduleRenudge();
    }, 180_000);
  }

  private clearArrivalTimers(): void {
    this.arrivalTimers.forEach(clearTimeout);
    this.arrivalTimers = [];
  }

  private clearRenudgeTimer(): void {
    if (this.nudgeTimer) {
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = null;
    }
  }

  private clearBellTimers(): void {
    this.clearArrivalTimers();
    this.clearRenudgeTimer();
    if (this.peekTimer) {
      clearTimeout(this.peekTimer);
      this.peekTimer = null;
    }
  }

  private setTabTitleCount(count: number): void {
    if (typeof document === 'undefined' || count <= 0) return;
    if (!this.titlePrefixed) {
      this.baseDocTitle = document.title.replace(/^\(\d+\)\s*/, '');
    }
    document.title = `(${count}) ${this.baseDocTitle}`;
    this.titlePrefixed = true;
  }

  private restoreDocTitle(): void {
    if (typeof document === 'undefined' || !this.titlePrefixed) return;
    document.title = this.baseDocTitle;
    this.titlePrefixed = false;
  }

  private playChime(): void {
    if (!this.enableBellChime || typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.close();
        return;
      }
      const now = ctx.currentTime;
      [660, 880].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.09);
        gain.gain.setValueAtTime(0.0001, now + i * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.035, now + i * 0.09 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.09);
        osc.stop(now + i * 0.09 + 0.3);
      });
    } catch {
      // Ignore Web Audio errors
    }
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
    const gapDeg = items.length > 1 ? 1.8 : 0;
    let accDeg = 0;

    return items.map((item) => {
      const sweep = Math.max(0, (item.percent / 100) * 360);
      const startDeg = accDeg;
      const endDeg = accDeg + sweep;
      accDeg = endDeg;

      const drawStart = startDeg + gapDeg / 2;
      const drawEnd = Math.max(drawStart + 0.5, endDeg - gapDeg / 2);

      return {
        ...item,
        baseColor: this.darkenHex(item.color, 0.36),
        startDeg,
        endDeg,
        path: this.buildWedgePath(78, 78, 70, 44, drawStart, drawEnd)
      };
    });
  }

  private buildWedgePath(
    cx: number,
    cy: number,
    outerR: number,
    innerR: number,
    startDeg: number,
    endDeg: number
  ): string {
    const span = endDeg - startDeg;
    if (span >= 359.5) {
      const mid = startDeg + 180;
      return `${this.buildWedgePath(cx, cy, outerR, innerR, startDeg, mid - 0.2)} ${this.buildWedgePath(
        cx,
        cy,
        outerR,
        innerR,
        mid,
        startDeg + 359.6
      )}`;
    }
    const rad = (d: number) => ((d - 90) * Math.PI) / 180;
    const pt = (r: number, d: number) => `${(cx + r * Math.cos(rad(d))).toFixed(2)} ${(cy + r * Math.sin(rad(d))).toFixed(2)}`;
    const large = span > 180 ? 1 : 0;
    return [
      `M ${pt(outerR, startDeg)}`,
      `A ${outerR} ${outerR} 0 ${large} 1 ${pt(outerR, endDeg)}`,
      `L ${pt(innerR, endDeg)}`,
      `A ${innerR} ${innerR} 0 ${large} 0 ${pt(innerR, startDeg)}`,
      'Z'
    ].join(' ');
  }

  private darkenHex(hex: string, amount: number): string {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return hex;
    const num = parseInt(clean, 16);
    const r = Math.max(0, Math.round(((num >> 16) & 255) * (1 - amount)));
    const g = Math.max(0, Math.round(((num >> 8) & 255) * (1 - amount)));
    const b = Math.max(0, Math.round((num & 255) * (1 - amount)));
    return `rgb(${r}, ${g}, ${b})`;
  }
}
