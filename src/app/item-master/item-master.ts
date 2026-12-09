import { ChangeDetectorRef, Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { forkJoin } from 'rxjs';
import { AuthService } from '../services/auth.service';
import {
  CatalogService,
  CategoryResponse,
  ItemResponse,
  ItemUpsertRequest,
  SubCategoryResponse
} from '../services/catalog.service';
import { exportRowsToExcel } from '../shared/excel-export';
import { ConfirmAction } from '../shared/confirm-action/confirm-action';
import { validateQty2dp } from '../shared/qty-validation';

export interface InvCategory {
  CATEGORY_ID: number;
  CATEGORY_NAME: string;
  IS_ACTIVE: 0 | 1;
}

export interface InvSubCategory {
  ID: number;
  CATEGORY_ID: number;
  NAME: string;
  IS_ACTIVE: 0 | 1;
}

export interface UnitMaster {
  UNIT_ID: number;
  UNIT_NAME: string;
}

export interface VendorMaster {
  VENDOR_ID: string;
  VENDOR_NAME: string;
}

export interface InvItemMaster {
  ITEM_ID: number;
  ITEM_CODE: string;
  ITEM_NAME: string;
  CATEGORY_ID: number;
  SUB_CATEGORY_ID: number | null;
  UNIT_ID: number;
  VENDOR_ID: string | null;
  BARCODE_QR_VALUE: string | null;
  MIN_STOCK_LEVEL: number;
  COST_PRICE: number | null;
  LAST_PURCHASE_PRICE: number | null;
  QUANTITY: number;
  BLOCK_FOR_ISSUE: 'Y' | 'N';
  IS_ACTIVE: 0 | 1;
  CREATED_AT: string;
  UPDATED_AT: string;
  VERSION: number;
}

/**
 * Item Master (/inventory) view: manages catalog metadata (INV_ITEM_MASTER) with optimistic locking and block/unblock controls.
 * Stock quantities are read-only here and modified strictly through Stock IN, Stock OUT, and Material Returns.
 */
@Component({
  selector: 'app-item-master',
  standalone: true,
  imports: [CommonModule, FormsModule, ConfirmAction],
  templateUrl: './item-master.html',
  styleUrl: './item-master.css'
})
export class ItemMaster implements OnInit {
  private readonly router = inject(Router);
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly authService = inject(AuthService);
  private readonly catalogService = inject(CatalogService);

  readonly canManageCatalog = this.authService.canManageCatalog;
  readonly canBlockItems = this.authService.canBlockItems;
  readonly canReceiveStock = this.authService.canReceiveStock;

  categories = signal<InvCategory[]>([]);
  subCategories = signal<InvSubCategory[]>([]);
  units = signal<UnitMaster[]>([
    { UNIT_ID: 1, UNIT_NAME: 'Pcs' },
    { UNIT_ID: 2, UNIT_NAME: 'Pack' },
    { UNIT_ID: 3, UNIT_NAME: 'Nos' },
    { UNIT_ID: 4, UNIT_NAME: 'Ream' },
    { UNIT_ID: 5, UNIT_NAME: 'Bottle' },
    { UNIT_ID: 6, UNIT_NAME: 'Box' }
  ]);
  vendors = signal<VendorMaster[]>([]);

  items = signal<InvItemMaster[]>([]);
  loading = signal(false);
  saving = signal(false);
  loadError = signal('');

  // Filters
  searchTerm = signal('');
  selectedCategoryId = signal<number | null>(null);
  selectedSubCategoryId = signal<number | null>(null);
  selectedUnitId = signal<number | null>(null);
  selectedStatus = signal<'ALL' | 'ACTIVE' | 'INACTIVE' | 'BLOCKED' | 'LOW_STOCK' | 'OUT_OF_STOCK'>('ALL');
  inStockOnly = signal(false);

  // Pagination (backend PageResult)
  currentPage = signal(1);
  readonly pageSize = 20;
  totalElements = signal(0);
  backendTotalPages = signal(1);

  // Modals
  isFormOpen = signal(false);
  isEditMode = signal(false);
  isCategoryModalOpen = signal(false);
  categoryMode = signal<'category' | 'subCategory'>('category');
  newCategoryName = signal('');
  newSubCategoryParentId = signal<number | null>(null);
  newSubCategoryName = signal('');
  categoryError = signal('');
  savingCategory = signal(false);
  viewingItem = signal<InvItemMaster | null>(null);
  pendingBlockItem = signal<InvItemMaster | null>(null);
  formError = signal('');
  concurrentConflict = signal(false);

  formModel: {
    ITEM_ID: number | null;
    ITEM_CODE: string;
    ITEM_NAME: string;
    CATEGORY_ID: number | null;
    SUB_CATEGORY_ID: number | null;
    UNIT_ID: number;
    VENDOR_ID: string;
    BARCODE_QR_VALUE: string;
    MIN_STOCK_LEVEL: number;
    COST_PRICE: number | null;
    VERSION: number | null;
  } = this.createEmptyForm();

  availableFilterSubCategories = computed(() => {
    const catId = this.selectedCategoryId();
    const list = this.subCategories();
    if (!catId) return list;
    return list.filter((s) => s.CATEGORY_ID === catId);
  });

  filteredItems = computed(() => {
    const catId = this.selectedCategoryId();
    const subCatId = this.selectedSubCategoryId();
    const unitId = this.selectedUnitId();
    const status = this.selectedStatus();
    const stockedOnly = this.inStockOnly();

    return this.items().filter((item) => {
      if (catId && item.CATEGORY_ID !== catId) return false;
      if (subCatId && item.SUB_CATEGORY_ID !== subCatId) return false;
      if (unitId && item.UNIT_ID !== unitId) return false;
      if (stockedOnly && item.QUANTITY <= 0) return false;

      if (status !== 'ALL' && this.getItemStatus(item) !== status) return false;

      return true;
    });
  });

  getItemStatus(item: InvItemMaster): 'ACTIVE' | 'LOW_STOCK' | 'OUT_OF_STOCK' | 'BLOCKED' | 'INACTIVE' {
    if (item.BLOCK_FOR_ISSUE === 'Y') return 'BLOCKED';
    if (item.IS_ACTIVE !== 1) return 'INACTIVE';
    if (item.QUANTITY <= 0) return 'OUT_OF_STOCK';
    if (item.QUANTITY <= item.MIN_STOCK_LEVEL) return 'LOW_STOCK';
    return 'ACTIVE';
  }

  totalPages = computed(() => Math.max(1, this.backendTotalPages()));

  paginatedItems = computed(() => this.filteredItems());

  pageNumbers = computed(() => Array.from({ length: this.totalPages() }, (_, i) => i + 1));

  showingStart = computed(() => {
    if (this.filteredItems().length === 0) return 0;
    return (this.currentPage() - 1) * this.pageSize + 1;
  });

  showingEnd = computed(() => {
    const count = this.filteredItems().length;
    if (count === 0) return 0;
    return (this.currentPage() - 1) * this.pageSize + count;
  });

  get formSubCategories(): InvSubCategory[] {
    const catId = Number(this.formModel.CATEGORY_ID);
    return this.subCategories().filter((s) => s.CATEGORY_ID === catId);
  }

  ngOnInit(): void {
    this.loadCatalog();
  }

  loadCatalog(): void {
    this.loading.set(true);
    this.loadError.set('');

    forkJoin({
      cats: this.catalogService.getCategories(true),
      subs: this.catalogService.getSubCategories(null),
      units: this.catalogService.getUnits(true),
      vendors: this.catalogService.getVendors(true),
      itemsPage: this.catalogService.getItems(this.searchTerm().trim(), this.currentPage() - 1, this.pageSize)
    }).subscribe({
      next: ({ cats, subs, units, vendors, itemsPage }) => {
        const mappedCats = cats.map((c) => this.mapCategory(c));
        const mappedSubs = subs.map((s) => this.mapSubCategory(s));
        this.categories.set(mappedCats);
        this.subCategories.set(mappedSubs);
        if (units.length > 0) {
          this.units.set(units.map((u) => ({ UNIT_ID: u.id, UNIT_NAME: u.unitName })));
        }
        this.vendors.set(vendors.map((v) => ({ VENDOR_ID: String(v.id), VENDOR_NAME: v.vendorName })));
        this.totalElements.set(itemsPage.totalElements);
        this.backendTotalPages.set(Math.max(1, itemsPage.totalPages));
        this.items.set(itemsPage.content.map((dto) => this.mapItem(dto, mappedSubs)));
        this.loading.set(false);
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.loading.set(false);
        this.loadError.set(err.message || 'Unable to load catalog from backend.');
        this.cdr.markForCheck();
      }
    });
  }

  fetchItemsPage(): void {
    this.loading.set(true);
    this.loadError.set('');
    const subs = this.subCategories();

    this.catalogService
      .getItems(this.searchTerm().trim(), this.currentPage() - 1, this.pageSize)
      .subscribe({
        next: (pageRes) => {
          this.totalElements.set(pageRes.totalElements);
          this.backendTotalPages.set(Math.max(1, pageRes.totalPages));
          this.items.set(pageRes.content.map((dto) => this.mapItem(dto, subs)));
          this.loading.set(false);
          this.cdr.markForCheck();
        },
        error: (err: Error) => {
          this.loading.set(false);
          this.loadError.set(err.message || 'Failed to fetch items.');
          this.cdr.markForCheck();
        }
      });
  }

  onSearchChange(value: string) {
    this.searchTerm.set(value);
    this.currentPage.set(1);
    this.fetchItemsPage();
  }

  onCategoryFilterChange(value: string) {
    const parsed = value ? Number(value) : null;
    this.selectedCategoryId.set(parsed);
    this.selectedSubCategoryId.set(null);
  }

  onSubCategoryFilterChange(value: string) {
    this.selectedSubCategoryId.set(value ? Number(value) : null);
  }

  onUnitFilterChange(value: string) {
    this.selectedUnitId.set(value ? Number(value) : null);
  }

  onStatusFilterChange(value: string) {
    this.selectedStatus.set(value as 'ALL' | 'ACTIVE' | 'INACTIVE' | 'BLOCKED' | 'LOW_STOCK' | 'OUT_OF_STOCK');
  }

  goToStockIn(): void {
    this.router.navigate(['/stock-in']);
  }

  goToPage(page: number) {
    if (page >= 1 && page <= this.totalPages()) {
      this.currentPage.set(page);
      this.fetchItemsPage();
    }
  }

  openAddModal() {
    this.isEditMode.set(false);
    this.concurrentConflict.set(false);
    this.formError.set('');
    this.formModel = this.createEmptyForm();
    this.isFormOpen.set(true);
  }

  openEditModal(item: InvItemMaster) {
    this.isEditMode.set(true);
    this.concurrentConflict.set(false);
    this.formError.set('');
    this.formModel = {
      ITEM_ID: item.ITEM_ID,
      ITEM_CODE: item.ITEM_CODE,
      ITEM_NAME: item.ITEM_NAME,
      CATEGORY_ID: item.CATEGORY_ID || null,
      SUB_CATEGORY_ID: item.SUB_CATEGORY_ID,
      UNIT_ID: item.UNIT_ID,
      VENDOR_ID: item.VENDOR_ID ?? '',
      BARCODE_QR_VALUE: item.BARCODE_QR_VALUE ?? '',
      MIN_STOCK_LEVEL: item.MIN_STOCK_LEVEL,
      COST_PRICE: item.COST_PRICE,
      VERSION: item.VERSION
    };
    this.isFormOpen.set(true);
  }

  onFormCategoryChange() {
    const validSubs = this.formSubCategories;
    if (!validSubs.some((s) => s.ID === Number(this.formModel.SUB_CATEGORY_ID))) {
      this.formModel.SUB_CATEGORY_ID = validSubs.length ? validSubs[0].ID : null;
    }
  }

  closeFormModal() {
    this.isFormOpen.set(false);
  }

  openCategoryModal(mode: 'category' | 'subCategory' = 'category') {
    this.categoryMode.set(mode);
    this.categoryError.set('');
    this.newCategoryName.set('');
    this.newSubCategoryName.set('');
    this.newSubCategoryParentId.set(this.categories()[0]?.CATEGORY_ID ?? null);
    this.isCategoryModalOpen.set(true);
  }

  closeCategoryModal() {
    this.isCategoryModalOpen.set(false);
  }

  saveCategoryOrSub() {
    this.categoryError.set('');
    if (this.categoryMode() === 'category') {
      const name = this.newCategoryName().trim();
      if (!name) {
        this.categoryError.set('Category Name is mandatory.');
        return;
      }
      this.savingCategory.set(true);
      this.catalogService.createCategory(name).subscribe({
        next: () => {
          this.savingCategory.set(false);
          this.isCategoryModalOpen.set(false);
          this.loadCatalog();
        },
        error: (err: Error) => {
          this.savingCategory.set(false);
          this.categoryError.set(err.message || 'Failed to create category.');
        }
      });
      return;
    }

    const parentId = this.newSubCategoryParentId();
    const subName = this.newSubCategoryName().trim();
    if (!parentId) {
      this.categoryError.set('Parent Category is mandatory.');
      return;
    }
    if (!subName) {
      this.categoryError.set('Sub-Category Name is mandatory.');
      return;
    }
    this.savingCategory.set(true);
    this.catalogService.createSubCategory(Number(parentId), subName).subscribe({
      next: () => {
        this.savingCategory.set(false);
        this.isCategoryModalOpen.set(false);
        this.loadCatalog();
      },
      error: (err: Error) => {
        this.savingCategory.set(false);
        this.categoryError.set(err.message || 'Failed to create sub-category.');
      }
    });
  }

  /** Validates catalog fields (2dp scale) and saves via POST (new) or PUT with optimistic lock version (edit). */
  saveItem() {
    const name = this.formModel.ITEM_NAME.trim();
    if (!name) {
      this.formError.set('Item Name is mandatory.');
      return;
    }
    if (!this.formModel.UNIT_ID) {
      this.formError.set('Unit is mandatory.');
      return;
    }
    const minStockErr = validateQty2dp(this.formModel.MIN_STOCK_LEVEL, 'Min Stock Level', true);
    if (minStockErr) {
      this.formError.set(minStockErr);
      return;
    }
    if (this.formModel.COST_PRICE !== null && this.formModel.COST_PRICE !== undefined && String(this.formModel.COST_PRICE) !== '') {
      const costErr = validateQty2dp(this.formModel.COST_PRICE, 'Standard Cost Price', true);
      if (costErr) {
        this.formError.set(costErr);
        return;
      }
    }

    const payload: ItemUpsertRequest = {
      itemName: name,
      subCategoryId: this.formModel.SUB_CATEGORY_ID ? Number(this.formModel.SUB_CATEGORY_ID) : null,
      unitId: Number(this.formModel.UNIT_ID),
      vendorId: this.formModel.VENDOR_ID.trim() || null,
      barcodeQrValue: this.formModel.BARCODE_QR_VALUE.trim() || null,
      minStockLevel: Number(this.formModel.MIN_STOCK_LEVEL) || 0,
      autoApproveMaxQty: null,
      costPrice:
        this.formModel.COST_PRICE !== null && this.formModel.COST_PRICE !== undefined
          ? Number(this.formModel.COST_PRICE)
          : null,
      ...(this.isEditMode() ? { version: this.formModel.VERSION } : { quantity: 0 })
    };

    this.saving.set(true);
    this.concurrentConflict.set(false);
    this.formError.set('');

    const request$ =
      this.isEditMode() && this.formModel.ITEM_ID !== null
        ? this.catalogService.updateItem(this.formModel.ITEM_ID, payload)
        : this.catalogService.createItem(payload);

    request$.subscribe({
      next: () => {
        this.saving.set(false);
        this.isFormOpen.set(false);
        if (!this.isEditMode()) {
          this.currentPage.set(1);
        }
        this.fetchItemsPage();
      },
      error: (err: Error) => {
        this.saving.set(false);
        const msg = err.message || 'Failed to save item.';
        if (/concurrent|version|409/i.test(msg)) {
          this.concurrentConflict.set(true);
          this.formError.set('Item was modified concurrently by another user. Please refresh the item before saving again.');
        } else {
          this.formError.set(msg);
        }
        this.cdr.markForCheck();
      }
    });
  }

  /** Reloads latest item details & version after a 409 CONCURRENT_MODIFICATION conflict. */
  refreshEditingItem() {
    if (!this.formModel.ITEM_ID) return;
    this.saving.set(true);
    this.catalogService.getItemById(this.formModel.ITEM_ID).subscribe({
      next: (dto) => {
        this.saving.set(false);
        const mapped = this.mapItem(dto, this.subCategories());
        this.openEditModal(mapped);
        this.fetchItemsPage();
        this.cdr.markForCheck();
      },
      error: (err: Error) => {
        this.saving.set(false);
        this.formError.set(err.message || 'Failed to refresh item.');
        this.cdr.markForCheck();
      }
    });
  }

  requestBlockToggle(item: InvItemMaster) {
    this.pendingBlockItem.set(item);
  }

  confirmBlockToggle() {
    const item = this.pendingBlockItem();
    if (!item) return;
    this.pendingBlockItem.set(null);
    this.toggleBlockForIssue(item);
  }

  toggleBlockForIssue(item: InvItemMaster) {
    const nextBlocked = item.BLOCK_FOR_ISSUE !== 'Y';
    this.loadError.set('');

    this.catalogService.setBlocked(item.ITEM_ID, nextBlocked).subscribe({
      next: (updated) => {
        const mapped = this.mapItem(updated, this.subCategories());
        this.items.update((list) =>
          list.map((entry) => (entry.ITEM_ID === mapped.ITEM_ID ? mapped : entry))
        );
      },
      error: (err: Error) => {
        this.loadError.set(err.message || 'Failed to update block status.');
      }
    });
  }

  openViewModal(item: InvItemMaster) {
    this.viewingItem.set(item);
  }

  closeViewModal() {
    this.viewingItem.set(null);
  }

  getCategoryName(categoryId: number): string {
    return this.categories().find((c) => c.CATEGORY_ID === categoryId)?.CATEGORY_NAME ?? '—';
  }

  getSubCategoryName(subCategoryId: number | null): string {
    if (!subCategoryId) return '—';
    return this.subCategories().find((s) => s.ID === subCategoryId)?.NAME ?? '—';
  }

  getUnitName(unitId: number): string {
    return this.units().find((u) => u.UNIT_ID === unitId)?.UNIT_NAME ?? `Unit ${unitId}`;
  }

  getVendorName(vendorId: string | null): string {
    if (!vendorId) return '—';
    return this.vendors().find((v) => v.VENDOR_ID === vendorId)?.VENDOR_NAME ?? vendorId;
  }

  buildExportRows(): Record<string, unknown>[] {
    return this.filteredItems().map((item) => ({
      'Item Code': item.ITEM_CODE,
      'Item Name': item.ITEM_NAME,
      Category: this.getCategoryName(item.CATEGORY_ID),
      'Sub-Category': this.getSubCategoryName(item.SUB_CATEGORY_ID),
      Unit: this.getUnitName(item.UNIT_ID),
      Quantity: item.QUANTITY,
      'Min Stock Level': item.MIN_STOCK_LEVEL,
      'Cost Price (INR)': item.COST_PRICE ?? '',
      'Last Purchase Price (INR)': item.LAST_PURCHASE_PRICE ?? '',
      Status:
        item.BLOCK_FOR_ISSUE === 'Y'
          ? 'Blocked'
          : item.IS_ACTIVE !== 1
          ? 'Inactive'
          : item.QUANTITY <= 0
          ? 'Out of Stock'
          : item.QUANTITY <= item.MIN_STOCK_LEVEL
          ? 'Low Stock'
          : 'Active',
      'Block for Issue': item.BLOCK_FOR_ISSUE,
      'Default Vendor': this.getVendorName(item.VENDOR_ID),
      'Barcode / QR': item.BARCODE_QR_VALUE ?? '',
      'Updated At': item.UPDATED_AT.slice(0, 10)
    }));
  }

  exportExcel() {
    exportRowsToExcel(this.buildExportRows(), 'Item Master', 'item_master');
  }

  private mapCategory(dto: CategoryResponse): InvCategory {
    return {
      CATEGORY_ID: dto.id,
      CATEGORY_NAME: dto.name,
      IS_ACTIVE: dto.active ? 1 : 0
    };
  }

  private mapSubCategory(dto: SubCategoryResponse): InvSubCategory {
    return {
      ID: dto.id,
      CATEGORY_ID: dto.categoryId,
      NAME: dto.name,
      IS_ACTIVE: dto.active ? 1 : 0
    };
  }

  private mapItem(dto: ItemResponse, subs: InvSubCategory[]): InvItemMaster {
    const sub = dto.subCategoryId ? subs.find((s) => s.ID === dto.subCategoryId) : undefined;
    return {
      ITEM_ID: dto.id,
      ITEM_CODE: dto.itemCode,
      ITEM_NAME: dto.itemName,
      CATEGORY_ID: sub?.CATEGORY_ID ?? 0,
      SUB_CATEGORY_ID: dto.subCategoryId,
      UNIT_ID: dto.unitId,
      VENDOR_ID: dto.vendorId,
      BARCODE_QR_VALUE: dto.barcodeQrValue,
      MIN_STOCK_LEVEL: dto.minStockLevel,
      COST_PRICE: dto.costPrice,
      LAST_PURCHASE_PRICE: dto.lastPurchasePrice,
      QUANTITY: dto.quantity ?? 0,
      BLOCK_FOR_ISSUE: dto.blockedForIssue ? 'Y' : 'N',
      IS_ACTIVE: dto.active ? 1 : 0,
      CREATED_AT: dto.createdAt,
      UPDATED_AT: dto.updatedAt,
      VERSION: dto.version ?? 0
    };
  }

  private createEmptyForm() {
    const cats = this.categories();
    const firstCatId = cats.length ? cats[0].CATEGORY_ID : null;
    const firstSub = firstCatId
      ? this.subCategories().find((s) => s.CATEGORY_ID === firstCatId)?.ID ?? null
      : null;

    return {
      ITEM_ID: null as number | null,
      ITEM_CODE: 'AUTO',
      ITEM_NAME: '',
      CATEGORY_ID: firstCatId,
      SUB_CATEGORY_ID: firstSub,
      UNIT_ID: 1,
      VENDOR_ID: '',
      BARCODE_QR_VALUE: '',
      MIN_STOCK_LEVEL: 10,
      COST_PRICE: null as number | null,
      VERSION: null as number | null
    };
  }
}
