# Frontend Changelog — StockFlow IMS (`assest-stock-management-system`)

A running record of all frontend bug fixes, behavior changes, and backend contract syncs.

---

## Issue-1 — Stock OUT: Non-Editable Request Quantity & Batch-Driven Rate
- **Date:** 2026-12-05
- **Module:** Stock OUT (`src/app/stock-out/`)
- **Problem:**
  - `Quantity Out` was editable and could diverge from the approved Material Request quantity (or fail to update when switching items within the same request).
  - `Rate (₹)` was editable and fell back to catalog `DEFAULT_RATE` instead of strictly reflecting the selected/FIFO `INV_STOCK_IN_DETAIL` batch rate.
  - `+ Add Row` allowed adding arbitrary items not present on the selected Material Request.
- **Frontend Changes:**
  - `src/app/stock-out/stock-out.html`:
    - Made `Quantity Out` and `Rate (₹)` inputs `readonly` (`.readonly-input`).
    - Removed `+ Add Row` button so line items are strictly driven by the selected Material Request.
    - Bound `Total Value (₹)` to `line.TOTAL_VALUE`.
  - `src/app/stock-out/stock-out.ts`:
    - Added `TOTAL_VALUE` to `StockOutDraftLine` and updated `grandTotal` to sum `TOTAL_VALUE`.
    - Removed `onLineFieldChange()` and `addLine()`.
    - Updated `onItemSelected()` to always sync `QUANTITY_OUT` from the active request item's remaining approved quantity (`(approvedQty || requestQty) - issuedQty`).
    - Removed `DEFAULT_RATE` fallback; added `computeBatchRateAndTotal()` to compute `RATE` and `TOTAL_VALUE` strictly from the selected `STOCK_IN_ID` batch or across available `IN_DATE ASC` FIFO batches.
  - `src/app/stock-out/stock-out.css`:
    - Added `.readonly-input` and `.form-field input[readonly]` styles.
- **Backend Sync (`inventory-service`):**
  - `POST /inventory-service/api/v1/stock-out` updated to validate `requestId` existence/status (`APPROVED`/`PARTIAL`), reject unrequested or duplicate `itemId`s, enforce `quantityOut == (approvedQty - issuedQty)`, and compute `RATE` / `TOTAL_VALUE` server-side from `INV_STOCK_IN_DETAIL`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-2 — Stock OUT: Lock Out Date to Today's Date
- **Date:** 2026-12-05
- **Module:** Stock OUT (`src/app/stock-out/`)
- **Problem:**
  - `Out Date` was editable, allowing users to backdate or future-date Stock OUT entries.
- **Frontend Changes:**
  - `src/app/stock-out/stock-out.html`:
    - Changed `Out Date` `<input type="date">` to `readonly` (`[value]="outDate()"`, `tabindex="-1"`, `.readonly-input.readonly-date`) locked to `todayIso()`.
  - `src/app/stock-out/stock-out.css`:
    - Added `.readonly-date { pointer-events: none; }` so the browser's date-picker popup cannot be opened.
- **Backend Sync:**
  - None required for UI lock (if server-side date enforcement is desired, `inventory-service` can also ignore/validate `outDate` against `LocalDate.now()`).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-3 — Stock OUT: Allow Editable Quantity Out `<=` Remaining Approved Quantity
- **Date:** 2026-12-05
- **Module:** Stock OUT (`src/app/stock-out/`)
- **Problem:**
  - Partial issuing requires `Quantity Out` to be editable as long as `1 <= Quantity Out <= (approvedQty - issuedQty)` (rather than strictly locked to the full remaining approved quantity).
- **Frontend Changes:**
  - `src/app/stock-out/stock-out.ts`:
    - Added `MAX_QUANTITY_OUT` to `StockOutDraftLine` populated from `(approvedQty || requestQty) - issuedQty`.
    - Added `onQuantityChange()` to update `QUANTITY_OUT` and recalculate batch `RATE` and `TOTAL_VALUE` live via `computeBatchRateAndTotal()`.
    - Added validation in `submitStockOut()` rejecting `QUANTITY_OUT > MAX_QUANTITY_OUT`.
  - `src/app/stock-out/stock-out.html`:
    - Made `Quantity Out` editable (`min="1"`, `[max]="line.MAX_QUANTITY_OUT || null"`) with a `Max: X` hint, while keeping `Rate (₹)` and `Out Date` `readonly`.
- **Backend Sync (`inventory-service`):**
  - Requested `InventoryService.validateRequestItemsForIssue(...)` to relax `quantityOut == remainingApprovedQty` to `quantityOut > 0 && quantityOut <= remainingApprovedQty`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-4 — Stock OUT: Partial Request Visibility & All 3 Fulfillment Scenarios
- **Date:** 2026-12-05
- **Module:** Stock OUT (`src/app/stock-out/`)
- **Problem:**
  - `loadData()` auto-selected `mergedReqs[0]`, which immediately triggered `filteredApprovedRequests()` on its items and hid other `APPROVED` and `PARTIAL` requests from the Request ID dropdown until their item was manually selected.
  - `filteredApprovedRequests()` matched `stockId` even when that item on a `PARTIAL` request was already 100% issued.
  - No row-level available stock indicator or out-of-stock guidance for subset/partial issuing.
- **Frontend Changes:**
  - `src/app/stock-out/stock-out.ts`:
    - Stopped auto-selecting `mergedReqs[0]` on `loadData()` / after submit (`requestId` starts `null`), so all `APPROVED` and `PARTIAL` requests appear immediately in the Request ID dropdown.
    - Added `filterByItemMode` so Request ID filtering by item activates only when picking an item directly (and resets when selecting/clearing a Request ID), and checks `(approvedQty || requestQty) - issuedQty > 0`.
    - Added `AVAILABLE_QTY` to `StockOutDraftLine`: auto-caps initial `QUANTITY_OUT` to `Math.min(MAX_QUANTITY_OUT, AVAILABLE_QTY)` when stock is partial, and blocks submit with a clear prompt to remove (`×`) `0`-stock rows.
  - `src/app/stock-out/stock-out.html` & `stock-out.css`:
    - Added `[status]` badge in Request ID options (`[APPROVED]`, `[PARTIAL]`) and `— Select Approved / Partial Request —` default option.
    - Added `Avail: X · Req Rem: Y` and red `Out of Stock (0) — remove row` hint below `Quantity Out`.
- **Backend Sync (`inventory-service`):**
  - Confirmed `POST /inventory-service/api/v1/stock-out` supports subset `items[]`, `0 < quantityOut <= (approvedQty - issuedQty)`, and `PARTIAL` ↔ `ISSUED` transitions.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-5 — Material Requests: Sort Approval History by `ID ASC`
- **Date:** 2026-12-05
- **Module:** Material Requests (`src/app/material-requests/`)
- **Problem:**
  - `Approval History` displayed `PARTIAL_ISSUED` and `ISSUED` before `SUBMITTED` → `HOD_MODIFIED` → `APPROVED` because `inventory-service` and `request-service` had ~7 minutes of host clock skew and `request-service` ordered by `ACTION_AT ASC`.
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.ts`:
    - Updated `selectedRequestHistory` computed signal to sort filtered records by `ID ASC` (`a.ID - b.ID`), ensuring true chronological sequence regardless of microservice clock skew.
- **Backend Sync (`request-service` & `inventory-service`):**
  - Requested `ORDER BY ID ASC` on `INV_MATERIAL_REQUEST_HISTORY` in `request-service` and unified DB `SYSTIMESTAMP` across both services.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-6 — Dashboard Topbar: Close Search, Notifications & Profile Popovers on Outside Click
- **Date:** 2026-12-05
- **Module:** Dashboard Shell (`src/app/dashboard/`)
- **Problem:**
  - The topbar search dropdown, notifications popover, and user profile menu only closed when clicking their own toggle icon or pressing `Escape`, not when clicking elsewhere on the screen.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Added `@HostListener('document:click', ['$event'])` (`onDocumentClick`) to call `closeAllPopovers()` whenever a click occurs outside `.search-wrap` and `.popover-anchor`.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-7 — Dashboard & Reports: Resolve Department Names Instead of `Dept #<ID>`
- **Date:** 2026-12-05
- **Module:** Dashboard (`src/app/dashboard/`) & Reports (`src/app/reports/`)
- **Problem:**
  - `departmentConsumption` displayed fallback labels like `Dept #400` / `Dept #10` when `audit-service` did not resolve a department name.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts` & `src/app/reports/reports.ts`:
    - Fetch `catalogService.getDepartments()` alongside analytics and map any missing or `Dept #<id>` name to the matching department's `departmentName` from `catalog-service`.
- **Backend Sync (`audit-service`):**
  - Updated `audit-service` to resolve `departmentName` from the authoritative Oracle departments table.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-8 — Role Access: Revoke Inventory Visibility from `REQUESTER`
- **Date:** 2026-12-05
- **Module:** Routing & Dashboard Sidebar (`app.routes.ts`, `dashboard.ts`)
- **Problem:**
  - `/inventory` (sidebar, Ctrl+K quick search, and route guard) was visible and accessible to `REQUESTER` users.
- **Frontend Changes:**
  - `src/app/app.routes.ts`:
    - Added `data: { roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR'] }` to `/inventory` so `REQUESTER`-only sessions are redirected to `/dashboard`.
  - `src/app/dashboard/dashboard.ts`:
    - Added `roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR']` to the `Inventory` sidebar item and `Item Master (Inventory)` quick search target.
- **Backend Sync:**
  - None required (`GET /catalog-service/api/v1/items` remains readable for Material Requests / Returns item dropdowns).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-9 — Material Returns: Lock & Auto-Fetch Department, Return Number & Return Date
- **Date:** 2026-12-05
- **Module:** Material Returns (`src/app/material-returns/`)
- **Problem:**
  - In `New Material Return`, `Return Number`, `Return Date`, and `Department` were manually editable, and `Department` defaulted to the first catalog department instead of the logged-in user's department.
- **Frontend Changes:**
  - `src/app/material-returns/material-returns.ts`:
    - Auto-matched `departmentId` from `authService.session()?.deptName` / `deptCode` against `catalogService.getDepartments()` and added `departmentDisplayName` computed signal.
    - Improved `returnNumber` sequence calculation (`Math.max(totalElements, maxReturnId) + 1`) and ensured `returnDate` resets to `todayIso()` after save.
  - `src/app/material-returns/material-returns.html` & `material-returns.css`:
    - Made `Return Number`, `Return Date` (`.readonly-date`), and `Department` `readonly` non-editable fields.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-10 — Material Returns: Employee-Scoped Issued Items, Locked Row Fields & Issued Qty Cap
- **Date:** 2026-12-05
- **Module:** Material Returns (`src/app/material-returns/`, `src/app/services/request.service.ts`)
- **Problem:**
  - On `DEPARTMENT_RETURN`, the item dropdown showed all catalog items instead of only items issued to the logged-in employee, row fields were editable before selecting an item, and `Return Qty` was not capped to the employee's issued/returnable quantity.
- **Frontend Changes:**
  - `src/app/services/request.service.ts`:
    - Added `EligibleReturnItem` interface and `getEligibleReturnItems()` (`GET /request-service/api/v1/material-returns/eligible-items`).
  - `src/app/material-returns/material-returns.ts`:
    - Added `eligibleReturnItems`, `returnableItemsDropdown` (filtered to `returnableQty > 0` for `DEPARTMENT_RETURN`), and `getMaxReturnableQty(line)`.
    - Filtered `getBatchesForItem()` to only the employee's issued batches on `DEPARTMENT_RETURN`, and added `Return Qty <= maxReturnableQty` validation in `saveReturn()`.
  - `src/app/material-returns/material-returns.html`:
    - Bound the Item dropdown to `returnableItemsDropdown()`, locked `Batch ID`, `Return Qty`, `Accepted Qty`, and `Remarks` (`[disabled]="!line.STOCK_ID"`) until an item is selected, and displayed `Max returnable: X`.
- **Backend Sync (`request-service`):**
  - Added `GET /request-service/api/v1/material-returns/eligible-items` and server-side employee-scoped returnable quantity validation.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-11 — Material Returns: Hide `Accepted Qty` Column for `REQUESTER`
- **Date:** 2026-12-05
- **Module:** Material Returns (`src/app/material-returns/`)
- **Problem:**
  - `REQUESTER` users saw an editable `Accepted Qty` field on `New Material Return` before storekeeper inspection.
- **Frontend Changes:**
  - `src/app/material-returns/material-returns.html`:
    - Hid the `Accepted Qty` header and input column when `!canReviewReturns()`.
  - `src/app/material-returns/material-returns.ts`:
    - Defaulted `acceptedQty` to `RETURN_QTY` on submit when `!canReviewReturns()`.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-12 — Material Returns: Make `Reason` Required
- **Date:** 2026-12-05
- **Module:** Material Returns (`src/app/material-returns/`)
- **Problem:**
  - `Reason` was optional on the `New Material Return` form.
- **Frontend Changes:**
  - `src/app/material-returns/material-returns.html`:
    - Added `*` required indicator and `required` attribute to the `Reason` field.
  - `src/app/material-returns/material-returns.ts`:
    - Added mandatory validation for `reason` in `saveReturn()`.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-13 — Material Returns: Restrict `SUPPLIER_RETURN` to Store/Admin Roles
- **Date:** 2026-12-05
- **Module:** Material Returns (`src/app/material-returns/`)
- **Problem:**
  - `REQUESTER` users could select `SUPPLIER_RETURN` in the Return Type dropdown and submit supplier returns.
- **Frontend Changes:**
  - `src/app/material-returns/material-returns.html`:
    - Locked `Return Type` to `readonly` `DEPARTMENT_RETURN` when `!canReviewReturns()`.
  - `src/app/material-returns/material-returns.ts`:
    - Guarded `onReturnTypeChange()` and `saveReturn()` against `SUPPLIER_RETURN` when `!canReviewReturns()`.
- **Backend Sync (`request-service`):**
  - Requested `POST /request-service/api/v1/material-returns` to reject `SUPPLIER_RETURN` with `403 FORBIDDEN` unless caller has `ADMIN`, `APPROVER`, `ITEMRECEIVER`, or `STOREKEEPER`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-14 — Dashboard: Preserve Decimals in `Inventory Value by Category` Percentages
- **Date:** 2026-12-05
- **Module:** Dashboard (`src/app/dashboard/`)
- **Problem:**
  - `Math.round(c.percent)` rounded small category shares (e.g., `Pantry: 0.4%`) down to `0%`, which was misleading.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Changed `Math.round(c.percent)` to `Math.round((Number(c.percent) || 0) * 100) / 100` so decimal percentages from `audit-service` (up to 2 decimal places) are preserved in both the donut slices and legend.
- **Backend Sync:**
  - None required (`audit-service` already returns decimal `percent` values).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-15 — Dashboard: Match `Top Used Items` Icons to Item Names
- **Date:** 2026-12-05
- **Module:** Dashboard (`src/app/dashboard/`)
- **Problem:**
  - `Top Used Items` assigned icons (`ream`, `sanitizer`, `bottle`, `toner`, `spray`) purely by array index (`idx % 5`), causing mismatched symbols for items like snacks, soap, or IT peripherals.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Replaced index-based icon assignment with `pickItemIcon(itemName)` keyword matching (`ream`, `sanitizer`, `bottle`, `toner`, `spray`, and `box` fallback).
  - `src/app/dashboard/dashboard.html`:
    - Added `*ngSwitchDefault` package/box SVG icon for general items.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-16 — Material Requests, Material Returns & Stock OUT: Support 3-Decimal Quantities (Max 15 Integer Digits)
- **Date:** 2026-12-07
- **Module:** Shared (`src/app/shared/qty-validation.ts`), Material Requests, Material Returns, Stock OUT
- **Problem:**
  - Quantity inputs (`REQUEST_QTY`, `APPROVED_QTY`, `RETURN_QTY`, `ACCEPTED_QTY`, `QUANTITY_OUT`) used `step="1"` / `min="1"` / `Math.max(1, ...)`, blocking fractional quantities up to 3 decimal places.
- **Frontend Changes:**
  - `src/app/shared/qty-validation.ts`:
    - Added `validateQty3dp()` (max 15 integer digits, max 3 decimal places) and `roundQty3dp()`.
  - `src/app/material-requests/material-requests.html` & `material-requests.ts`:
    - Updated `REQUEST_QTY` (`min="0.001" step="0.001"`) and `APPROVED_QTY` (`step="0.001"`), and validated with `validateQty3dp()`.
  - `src/app/material-returns/material-returns.html` & `material-returns.ts`:
    - Updated `RETURN_QTY` (`min="0.001" step="0.001"`) and `ACCEPTED_QTY` (`step="0.001"`), and validated with `validateQty3dp()`.
  - `src/app/stock-out/stock-out.html` & `stock-out.ts`:
    - Updated `QUANTITY_OUT` (`min="0.001" step="0.001"`) and replaced `Math.max(1, ...)` with `roundQty3dp()`.
- **Backend Sync (`request-service`):**
  - Aligned with `request-service` 3-decimal precision (`quantity`, `approvedQty`, `returnQty`, `acceptedQty`, max 15 integer digits).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-17 — Security & Validation Alignment (`MED-05`, `MED-14`, `MED-17`, `LOW-01`, `LOW-06`)
- **Date:** 2026-12-07
- **Modules:** `auth.service.ts`, `qty-validation.ts`, `item-master`, `stock-in`, `stock-out`, `material-requests`, `audit-logs`
- **Frontend Changes:**
  - **`MED-05` (`src/app/services/auth.service.ts`):** Restricted `canBlockItems` to `['ADMIN', 'STOREKEEPER']` (removed `ITEMISSUER`).
  - **`MED-14` (`stock-in.ts`, `stock-out.ts`):** Added `if (this.submitting()) return;` double-submit guards in `submitReceipt()` and `submitStockOut()` (alongside disabled buttons).
  - **`MED-17` (`qty-validation.ts`, `item-master`, `stock-in`, `stock-out`):** Added `validateQty2dp` (max 10 integer digits, 2 decimal places) for `minStockLevel`, `costPrice`, `quantity`, `quantityOut`, and `rate`, and updated HTML `step="0.01"`.
  - **`LOW-01` (`material-requests.ts`, `material-requests.html`):** Prevented submitting `approvedQty <= 0` during HOD/Admin approval (requires > 0 or Reject).
  - **`LOW-06` (`audit-logs.ts`):** Added `fromDate <= toDate` check in `fetchLogs()` before querying `audit-service`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-18 — Item Master: Optimistic Locking (`version`) & `409 CONCURRENT_MODIFICATION` Handling (`HIGH-10`)
- **Date:** 2026-12-07
- **Module:** Catalog / Item Master (`src/app/services/catalog.service.ts`, `src/app/item-master/`)
- **Problem:**
  - Concurrent edits to the same catalog item could silently overwrite each other without sending `version`.
- **Frontend Changes:**
  - `src/app/services/catalog.service.ts`:
    - Added optional `version?: number | null` to `ItemUpsertRequest`.
  - `src/app/item-master/item-master.ts` & `item-master.html`:
    - Tracked `VERSION` in `formModel` from `ItemResponse.version`, passed `version` in `PUT /catalog-service/api/v1/items/{id}`, and handled `409 CONCURRENT_MODIFICATION` with a clear prompt and a `Refresh Item` button (`refreshEditingItem()`).
- **Backend Sync (`catalog-service`):**
  - Aligned with `HIGH-10` optimistic locking on `PUT /catalog-service/api/v1/items/{id}`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-19 — Material Returns Inspect UI: Scrollable `Select Return` List, Search/Status Filters & Detail Spacing
- **Date:** 2026-12-07
- **Module:** Material Returns (`src/app/material-returns/`)
- **Problem:**
  - On `/material-returns/inspect`, the left `Select Return` list stretched vertically without a scrollbar, had no search/status filter, and `.detail-meta` labels had no spacing before values.
- **Frontend Changes:**
  - `src/app/material-returns/material-returns.ts` & `material-returns.html`:
    - Added `inspectSearch`, `inspectStatusFilter` (`All`, `Pending (Draft / Received)`, `DRAFT`, `RECEIVED`, `APPROVED`, `CANCELLED`), and `inspectReturns` computed list with live count badge.
    - Added `Reason` row to `.detail-meta`.
  - `src/app/material-returns/material-returns.css`:
    - Added bounded `max-height: calc(100vh - 290px)` + `overflow-y: auto` scrollbar on `.ret-selector-list`, sticky `.inspect-detail-card`, and `gap: 6px` on `.detail-meta div` (compatible with both Day and Night themes).
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-20 — Material Requests: Preserve Inspected Request When Redirecting From `All Requests` to `Approvals`
- **Date:** 2026-12-07
- **Module:** Material Requests (`src/app/material-requests/`)
- **Problem:**
  - Clicking `Inspect` on `/material-requests/list` navigated to `/material-requests/approvals`, where `loadApprovalInbox()` overwrote `requests()` with the empty pending inbox and reset `selectedRequestId` to `0`, hiding the inspected request.
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.ts` & `material-requests.html`:
    - Added `pendingInspectId` and `inspectedDetail` so `loadApprovalInbox(preserveSelectedId)` keeps the inspected request's detail & history visible on the right without polluting the pending inbox list on the left.
    - Updated the empty inbox message to `"No pending requests in this inbox."`.
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-21 — Material Requests: In-Place Inspect Modal on `All Requests`
- **Date:** 2026-12-07
- **Module:** Material Requests (`src/app/material-requests/`)
- **Problem:**
  - Clicking `Inspect` on `/material-requests/list` redirected away to `/material-requests/approvals`.
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.ts`, `material-requests.html`, `material-requests.css`:
    - Clicking `Inspect` on `/material-requests/list` now opens an in-place modal showing request metadata, Approval History (sorted by `ID ASC`), and Line Items without leaving `/material-requests/list` (with an optional `Open in Approvals →` button when `PENDING_HOD` or `HOD_APPROVED`).
- **Backend Sync:**
  - None required.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-22 — Material Requests: Live Animated Approval History Tracker
- **Date:** 2026-12-07
- **Module:** Material Requests (`src/app/material-requests/`, `src/styles.css`)
- **Problem:**
  - Approval History had no vertical connector track, stage icons, or live indicator, and remarks ran directly into the timestamp (`ok07-12-2026 14:06`).
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.ts`, `material-requests.html`, `material-requests.css`:
    - Added a shared `#historyTimeline` template used in both `Approvals` and the `Inspect` modal, with stage-specific SVG icons, connected vertical track, staggered `histSlideIn` animation, `liveRing` pulse + `LIVE` badge on active requests, separated remark block, right-aligned timestamps, and a dashed next-step pending indicator.
  - `src/styles.css`:
    - Added `:root[data-theme="dark"]` styling for `.hist-card`, `.hist-line`, `.hist-actor`, `.hist-time`, and `.hist-remark`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-23 — Material Requests: Glowing Vertical Motion-UI Tracker Component
- **Date:** 2026-12-07
- **Module:** Shared (`src/app/shared/workflow-tracker/workflow-tracker.ts`), Material Requests (`src/app/material-requests/`)
- **Frontend Changes:**
  - Replaced plain timeline markup with standalone `WorkflowTrackerComponent` (`OnPush` + Signals) directly inside the existing vertical Approval History slot, featuring glowing conduits with traveling light-packets (`wtPacketDrop`), dual sonar radar rings (`wtSonar`), glowing active cards with shimmer sweep (`wtCardSweep`), high-detail animated supply truck (headlight cone, spinning wheels, exhaust puffs, bounce), and Day/Night theme support.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-24 — Material Requests: Enable In-Place `Track` / `Inspect` Modal for `REQUESTER` Role
- **Date:** 2026-12-07
- **Module:** Material Requests (`src/app/material-requests/`)
- **Problem:**
  - On `/material-requests/list`, the `Inspect` button was hidden for `REQUESTER` users, leaving the `Action` column empty and preventing employees from opening the live workflow tracker modal for their own requests.
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.html`:
    - Enabled the in-place tracking/inspect modal button for all roles (`Inspect` for `APPROVER`/`ADMIN`, `Track` for `REQUESTER`) while keeping the `Status` column intact.
    - Gated the `Open in Approvals →` button inside the modal to `isApprover() || isAdmin()`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-25 — Dashboard: Department-Scoped View for `REQUESTER`-Only Users
- **Date:** 2026-12-07
- **Module:** Dashboard (`src/app/dashboard/`)
- **Problem:**
  - `REQUESTER` users previously saw warehouse-wide KPIs (`Total Inventory Value`, `Total Stock Items`, `Low Stock Alerts`), warehouse category valuation, `Current Stock Ledger`, `Expiry Tracking`, warehouse alert notifications, and `/inventory` / `/stock-in` links that they cannot access.
  - Meanwhile, `audit-service` (`GET /dashboard/summary` and `GET /dashboard/analytics`) now scopes `pendingApprovalsCount`, `topUsedItems`, `categoryConsumption`, `departmentConsumption`, `monthlyUsage`, and `recentActivity` to the caller's VPMS department when `REQUESTER`-only.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Added `isRequesterOnly` computed signal (`!hasAnyRole('ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')`).
    - Skipped `inventoryService.getStockLedger` and `inventoryService.getExpiringStock` calls for `REQUESTER`-only users.
    - Populated the 4 KPI cards (`Dept Consumption Value`, `Dept Units Issued`, `Categories Used`, `Pending Approvals`) and donut chart (`Department Spend by Category`) strictly from department-scoped `analytics` + `summary.pendingApprovalsCount`, and cleared warehouse `lowStockItems` and `notifications`.
  - `src/app/dashboard/dashboard.html`:
    - Displayed the department `.count-badge` next to the Dashboard heading and renamed the donut panel to `Department Spend by Category` for `REQUESTER`-only users.
    - Hid warehouse-only panels (`low-stock-panel`, `summary-panel` Current Stock Ledger, and `Expiry Tracking`) and restricted links (`/inventory`, `/stock-in`), routing `Recent Activity` `View All →` to `/material-requests/list` for `REQUESTER`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-26 — Dashboard: Extend Department-Scoped Mode & 403 Fix to `APPROVER`
- **Date:** 2026-12-07
- **Module:** Dashboard (`src/app/dashboard/`)
- **Problem:**
  - `APPROVER` users received `403 FORBIDDEN` from `GET /inventory-service/api/v1/stock/ledger` and `GET /inventory-service/api/v1/stock/expiring` inside `forkJoin`, causing the entire Dashboard to fall into the empty error state and show zeros.
  - Additionally, `APPROVER` and `REQUESTER` should both see department-scoped Dashboard data, while `ADMIN`, `STOREKEEPER`, `ITEMISSUER`, `ITEMRECEIVER`, and `AUDITOR` see the full warehouse Dashboard.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Replaced `isRequesterOnly` with `isDeptScopedOnly` (`!hasAnyRole('ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR')`) so both `REQUESTER` and `APPROVER` use department-scoped mode.
    - Skipped `getStockLedger` and `getExpiringStock` when `isDeptScopedOnly()` is true, and added `catchError` fallbacks on both calls so a `403` never blanks out the Dashboard for any role.
    - Added `canViewInventory` (preserves `/inventory` link on Top Used Items for `APPROVER`) and `recentActivityRoute` (`/material-requests/approvals` for `APPROVER`, `/material-requests/list` for `REQUESTER`, `/stock-in` for warehouse roles).
  - `src/app/dashboard/dashboard.html`:
    - Updated department-scoped `*ngIf` guards to use `isDeptScopedOnly()`, `canViewInventory()`, and `recentActivityRoute()`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-27 — Shell & Transactions: Sticky Sidebar on Scroll + Whole-Number (Integer) Quantity Enforcement
- **Date:** 2026-12-07
- **Module:** Dashboard Shell (`src/app/dashboard/dashboard.css`), Shared Validation (`src/app/shared/qty-validation.ts`), `stock-in`, `stock-out`, `material-requests`, `material-returns`
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.css`:
    - Made `.sidebar` sticky (`position: sticky; top: 12px; height: calc(100vh - 24px); overflow-y: auto; scrollbar-width: none;`) on desktop so it stays fixed in view while scrolling pages, while keeping `position: fixed; height: auto;` on `<= 900px` mobile drawer.
  - `src/app/shared/qty-validation.ts`:
    - Added `validateWholeQty()` to reject decimal quantities with a clear error message.
  - `stock-in`, `stock-out`, `material-requests`, `material-returns`:
    - Updated quantity inputs (`QUANTITY_IN`, `QUANTITY_OUT`, `REQUEST_QTY`, `APPROVED_QTY`, `RETURN_QTY`, `ACCEPTED_QTY`) to `step="1"`, `min="1"` (or `min="0"` for `ACCEPTED_QTY`), blocked `.`/`,` keystrokes, and switched submit validation to `validateWholeQty` (keeping `2dp` on `Rate (₹)` in `stock-in`).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-28 — Login Pip & Aquarium Toggle: Keep Animations Always Live
- **Date:** 2026-12-07
- **Module:** `src/app/shared/pip-companion/pip-companion.ts`, `src/app/shared/aquarium/engine.ts`
- **Problem:**
  - Both `PipCompanion` and the Aquarium theme toggle checked `matchMedia('(prefers-reduced-motion: reduce)')`, which caused both animations to freeze completely whenever Windows Battery Saver, Remote Desktop, or Windows "Animation effects: Off" toggled `prefers-reduced-motion: reduce`.
- **Frontend Changes:**
  - `src/app/shared/aquarium/engine.ts`: Disabled `prefers-reduced-motion` `calm` freeze (`const calm = false;`) so water, bubbles, and fish stay live.
  - `src/app/shared/pip-companion/pip-companion.ts`: Removed the `reduced` early-return static freeze and wrapped `requestAnimationFrame(tick)` inside `ngZone.runOutsideAngular(...)` so Pip stays live at 60fps without triggering Angular change detection per frame.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-29 — Notification Bell: Role-Based Workflow Notifications (Requests, Approvals, Stock Out, Returns/Restock)
- **Date:** 2026-12-08
- **Module:** Dashboard Shell (`src/app/dashboard/dashboard.ts`, `src/app/dashboard/dashboard.html`)
- **Problem:**
  - The topbar notification bell previously duplicated Dashboard low-stock and expiring-batch alerts instead of guiding users through actionable workflow steps.
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts`:
    - Removed `lowAlerts` and `expAlerts` from `this.notifications`.
    - Added `loadWorkflowNotifications()` (called on init, 10s refresh, and bell open) synced with `RequestService`:
      - `APPROVER` / `ADMIN`: `PENDING_HOD` requests → `/material-requests/approvals`.
      - `ADMIN`: `HOD_APPROVED` requests → `/material-requests/approvals`.
      - `ITEMISSUER` / `STOREKEEPER` / `ADMIN`: `APPROVED` & `PARTIAL` requests ready for issue → `/stock-out`.
      - `APPROVER` / `ITEMRECEIVER` / `STOREKEEPER` / `ADMIN`: `RECEIVED` returns needing inspection / Stock-In restock → `/material-returns/inspect`.
      - `REQUESTER`-only: own active/recent material requests & returns → `/material-requests/list` and `/material-returns/list`.
  - `src/app/dashboard/dashboard.html`:
    - Updated badge to show only when `notifications.length > 0`, titled `Workflow Notifications`, and added empty-state message.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-30 — Material Requests: Hide Low-Stock / Out-of-Stock / Blocked Items from Request Dropdown
- **Date:** 2026-12-08
- **Module:** Material Requests (`src/app/material-requests/`)
- **Problem:**
  - Requesters could see and raise new material requests for items currently in Low Stock (`quantity <= minStockLevel`), Out of Stock (`quantity <= 0`), blocked, or inactive.
- **Frontend Changes:**
  - `src/app/material-requests/material-requests.ts`:
    - Preserved full `itemsCatalog` for historical/inspection labels (`getItemLabel`) and added `requestableItems` computed signal filtering to `ACTIVE && !BLOCKED_FOR_ISSUE && QUANTITY > 0 && QUANTITY > MIN_STOCK_LEVEL`.
    - Added submit-time check rejecting any item not in `requestableItems()`.
  - `src/app/material-requests/material-requests.html`:
    - Switched the Create Material Request item `<select>` to iterate over `requestableItems()`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-31 — Smart Deep-Link Workflow Notifications (Auto-Select & Auto-Fill Target Form)
- **Date:** 2026-12-08
- **Module:** `dashboard`, `stock-out`, `material-requests`, `material-returns`
- **Frontend Changes:**
  - `src/app/dashboard/dashboard.ts` & `dashboard.html`:
    - Added `queryParams` to workflow notifications and `navigateTo(route, queryParams)` (`?requestId=...`, `?tab=hod|admin`, `?returnId=...`).
  - `src/app/stock-out/stock-out.ts`:
    - Added `ActivatedRoute` `queryParamMap` listener so clicking a Stock OUT notification (`?requestId=...`) automatically selects that `Request ID` and populates all approved/remaining items, available stock, Auto FIFO batches, rates, and quantities.
  - `src/app/material-requests/material-requests.ts`:
    - Added `queryParamMap` listener so clicking an HOD/Admin approval notification opens the matching inbox tab (`hod`/`admin`) and pre-selects that `requestId`.
  - `src/app/material-returns/material-returns.ts`:
    - Added `queryParamMap` listener so clicking a return notification pre-selects that `returnId`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-32 — Approval History: Display Employee Name Alongside `EMP-<code >`
- **Date:** 2026-12-08
- **Module:** `request.service.ts`, `workflow-tracker.ts`, `material-requests.ts`
- **Frontend Changes:**
  - Added optional `actionByName` on `RequestHistoryView` / `ACTION_BY_NAME` on `MaterialRequestHistory` & `TrackerHistoryItem`.
  - Rendered `EMP-<code > · <name>` in `WorkflowTrackerComponent`, using `h.actionByName` from `request-service` (with fallback to `authService.session().empName` for the signed-in user).
  - **Backend Note:** `request-service` (`GET /api/v1/material-requests/{id}`) currently returns only numeric `actionBy` in `history[]`; once `request-service` includes `actionByName`, all historical actors' names will appear automatically.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-33 — Scan Dissolve Feedback on Stock OUT Auto-Fill & Workflow Tracker
- **Date:** 2026-12-08
- **Module:** `stock-out` (`stock-out.ts`, `stock-out.html`, `stock-out.css`), `workflow-tracker.ts`
- **Frontend Changes:**
  - Added a lightweight, GPU-composited (`transform` + `opacity`, `0.72s` single-pass, `pointer-events: none`) scanner-beam sweep (`soScanBeam` / `soScanReveal`) on `.so-table-wrap` whenever a Request ID populates Stock OUT items (including smart notification deep-links).
  - Added a single-pass `wtScanBeam` scanner sweep on `.wt-timeline::before` when opening the Workflow Tracker timeline.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-34 — Particle Halo on Workflow Tracker + Scan Dissolve on Stock IN Save
- **Date:** 2026-12-08
- **Module:** `workflow-tracker.ts`, `stock-in` (`stock-in.ts`, `stock-in.html`, `stock-in.css`)
- **Frontend Changes:**
  - `workflow-tracker.ts`: Added a subtle GPU-only orbiting **Particle Halo** (`.wt-halo` with 4 micro-particles) around the active tracker orb.
  - `stock-in`: Added a single-pass `0.72s` **Scan Dissolve** sweep (`siScanBeam`) on `Stock IN Records` when new batches are saved.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-35 — Glass Cube Sidebar Accent + Cloud Cuts on Reports Header
- **Date:** 2026-12-08
- **Module:** Shared (`src/app/shared/glass-cube/glass-cube.ts`), Dashboard Shell (`dashboard.ts`, `dashboard.html`), Reports (`src/app/reports/reports.css`)
- **Frontend Changes:**
  - Created standalone `GlassCube` (`22px` pure-CSS 3D rotating frosted-glass cube) and mounted it beside the `Inventory & Asset Management` brand mark in the sidebar (auto-hidden when collapsed).
  - Added a subtle diagonal **Cloud Cuts** light-curtain gradient (`rpCloudCuts`) across the `.rp-header` band in `reports.css` with Bright/Night mode support.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-36 — Stock OUT: Dedicated Dispatch Road (Parked Idling, Cargo-Loaded Glow & Smooth 4.4s Dispatch Run)
- **Date:** 2026-12-08
- **Module:** Stock OUT (`src/app/stock-out/`)
- **Frontend Changes:**
  - Replaced the fixed bottom-of-screen overlay with a dedicated rounded **Dispatch Road** (`.so-dispatch-lane`) positioned directly between the Item Issue card and Stock OUT Records, synced to Bright & Night themes.
  - Parked the **HEG** cargo truck on the left side with a gentle engine-idle vibration and slow exhaust puffs; added a glowing cargo-bay highlight (`is-loaded`) when a Request ID populates items.
  - On `issueStock()` success, the truck's wheels spin, headlight beam brightens, road dust clouds billow behind the tires, and the truck drives smoothly across the road (`4.4s`) before resetting for the next issue.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-37 — Material Requests: Auto-Fill App Qty + `MODIFY` & Resubmit Workflow
- **Date:** 2026-12-08
- **Module:** `request.service.ts`, `material-requests` (`material-requests.ts`, `.html`, `.css`), `workflow-tracker.ts`, `dashboard.ts`
- **Frontend Changes:**
  - Auto-filled `APPROVED_QTY` with `REQUEST_QTY` during `PENDING_HOD` review while keeping it editable.
  - Added `'MODIFY'` status, `requestModification()` (`POST .../request-modification`), and `resubmitRequest()` (`PUT /material-requests/{id}`) in `RequestService`.
  - Added a separate **Modify** button in Approvals (requires remark instructions), **`MODIFY`** status tab & pill, HOD modification-instructions banner, and **Edit & Resubmit** flow on `/material-requests/list` & modal that loads the same Request ID back into the form and resubmits to `PENDING_HOD`.
  - Updated `WorkflowTrackerComponent` (`MODIFY_REQUESTED`, `RESUBMITTED`, `MODIFY`) and `Dashboard` workflow notifications.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-38 — Material Requests: Creator-Only `Edit & Resubmit` Integrity on `MODIFY` Requests
- **Date:** 2026-12-08
- **Module:** `material-requests.ts`
- **Frontend Changes:**
  - Removed the `|| this.isAdmin()` bypass from `canEditModifyRequest()` and added a creator-only guard inside `startModifyRequest()` (`detail.requestedBy === this.currentEmpCode()`), matching `request-service`'s strict `403 FORBIDDEN` enforcement on `PUT /material-requests/{requestId}`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-39 — Material Requests: 4-Station Warehouse-to-Truck Journey Stepper
- **Date:** 2026-12-08
- **Module:** Material Requests (`material-requests.ts`, `.html`, `.css`)
- **Frontend Changes:**
  - Upgraded `.stepper-card` into a cohesive 4-station **Warehouse-to-Truck Journey** (`Request → HOD Review → Admin Gate → Dispatch Bay`) with a sliding **HEG Cargo Crate** (`mr-crate-runner`) and status chip (`storyState`) that glides smoothly across stations on Request Submit, HOD Approve, Admin Final Approve, and Modify Send-Back—connecting seamlessly into the Stock OUT Dispatch Truck.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-40 — Dashboard: Hide `Pending Approvals` KPI Card from `REQUESTER`-Only Users
- **Date:** 2026-12-09
- **Module:** Dashboard (`src/app/dashboard/dashboard.ts`, `dashboard.html`)
- **Frontend Changes:**
  - Added `isRequesterOnly` computed signal and `visibleStats` getter to exclude the `Pending Approvals` KPI card (`key: 'licences'`) for `REQUESTER`-only users while keeping it visible for `APPROVER` (HOD) and all warehouse/admin roles.
  - Added `NavigationEnd` router listener in `Dashboard.ngOnInit()` to refresh KPIs and workflow notifications immediately when navigating back to `/dashboard` (instead of waiting for the 10s poll).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-41 — Material Returns: `SUBMITTED` Status, HOD `RECEIVED` -> Admin `APPROVED` Separation & Return Tracker
- **Date:** 2026-12-09
- **Module:** `request.service.ts`, `material-returns` (`material-returns.ts`, `.html`, `.css`), `dashboard.ts`
- **Frontend Changes:**
  - Added `'SUBMITTED'` to `ReturnStatus` and `CreateReturnDto['status']`; switched Requester **Submit Return** (and Store/Admin default submit) to create `'SUBMITTED'` returns instead of `'DRAFT'`.
  - Separated 2-stage return approvals: `APPROVER` (HOD) / `ADMIN` can click **Mark Received** on `SUBMITTED`/`DRAFT` returns (`canMarkReceived`), while only **`ADMIN`** sees **Approve Return** on `RECEIVED` returns (`canApproveReturn`).
  - Added a 3-stage **Return Workflow Tracker** (`Submitted → HOD Received → Admin Approved`) on the Inspect & Approve card and synced Notification Bell queues (`SUBMITTED` → `APPROVER`/`ADMIN`, `RECEIVED` → `ADMIN`).
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-42 — Material Requests: Show Low-Stock & Out-of-Stock Indicators in Item Dropdown
- **Date:** 2026-12-09
- **Module:** Material Requests (`material-requests.ts`, `.html`, `.css`)
- **Frontend Changes:**
  - Updated `requestableItems` to include active, unblocked items even when stock is `0` or low (`<= minStockLevel`), so requesters can still raise requests for them.
  - Added `⛔ Out of Stock` and `⚠️ Low Stock` indicators in the item `<select>` options plus an inline warning hint (`... — fulfillment may take longer`) below the dropdown when selected.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-43 — Sidebar: Add Logout Button
- **Date:** 2026-12-09
- **Module:** Dashboard Shell (`src/app/dashboard/dashboard.html`)
- **Frontend Changes:**
  - Added a **Logout** button pinned at the bottom of the sidebar (`signOut()`), reusing existing `.navigation button` styles and collapsed-rail tooltip (`Logout`) with zero CSS budget increase.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-44 — Sidebar: Remove Unused Placeholder Menu Items
- **Date:** 2026-12-09
- **Module:** Dashboard Shell (`src/app/dashboard/dashboard.ts`)
- **Frontend Changes:**
  - Removed `Assets`, `Licences`, `Transfers`, and `Settings` placeholder items from `menuItems`.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-45 — Stock OUT & Notifications: Include `PARTIALLY_ISSUED`, Hide Fulfilled Requests & Add Status Filter Chips
- **Date:** 2026-12-09
- **Module:** Stock OUT (`src/app/stock-out/`), Dashboard (`dashboard.ts`)
- **Frontend Changes:**
  - `stock-out.ts`, `stock-out.html`, `stock-out.css`:
    - Fetched `PARTIALLY_ISSUED` alongside `APPROVED` and `PARTIAL` (deduplicated by `requestId`).
    - Added `unfulfilledRequests` computed signal excluding terminal statuses and any request with 0 remaining unissued quantity across all items.
    - Added compact status filter chips (`All`, `Approved`, `Partially Issued`) with live counts above the Request ID dropdown.
  - `dashboard.ts`:
    - Added `PARTIALLY_ISSUED` query to `loadWorkflowNotifications()` so partially issued requests also notify Stock OUT users.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-46 — Material Requests (All Requests): `PARTIALLY_ISSUED` Filter Tab & Role-Gated Stock OUT Deep-Link
- **Date:** 2026-12-09
- **Module:** Material Requests (`material-requests.ts`, `material-requests.html`), Dashboard Sidebar (`dashboard.ts`, `dashboard.html`)
- **Frontend Changes:**
  - Replaced `'PARTIAL'` tab with `'PARTIALLY_ISSUED'` in `statusOptions` and matched both `'PARTIAL'` and `'PARTIALLY_ISSUED'` in `filteredRequests` and `statusTabs` counts.
  - Added `canStockOutRequest` (gated to `canIssueStock`: `ADMIN`, `ITEMISSUER`, `STOREKEEPER`) and `openInStockOut(requestId)` navigating to `/stock-out?requestId=<id>` (auto-selecting & auto-filling the Stock OUT form) from both the All Requests table and the Inspect modal.
  - Added **`Partially Issued`** sidebar submenu link directly beneath **All Requests** (gated to `ADMIN`, `ITEMISSUER`, `STOREKEEPER`), linking to `/material-requests/list?status=PARTIALLY_ISSUED` and pre-selecting the `PARTIALLY_ISSUED` filter tab.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-47 — Notification Bell: Auto-Dismiss Any Notification After Opening & Redirecting
- **Date:** 2026-12-09
- **Module:** Dashboard Shell (`src/app/dashboard/dashboard.ts`, `dashboard.html`)
- **Frontend Changes:**
  - Tagged all workflow notifications with status-scoped `dismissKey` (`<empCode>:<stage>:<id>:<status>`) and persisted dismissed keys in `localStorage` (`ims_dismissed_notifs`) on click in `navigateTo()`, so opening any notification redirects to the target page (auto-filling/selecting the item) and automatically removes that notification—while any subsequent status transition generates a fresh notification key.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-48 — Dashboard: Responsive Role-Based Grid Layout for `REQUESTER` & `APPROVER`
- **Date:** 2026-12-09
- **Module:** Dashboard (`src/app/dashboard/dashboard.html`, `dashboard.css`)
- **Problem:**
  - When warehouse-only KPI/panels were hidden for `REQUESTER` and `APPROVER`, `.stats-grid` (4 cols), `.analytics-grid` (3 cols), and `.bottom-grid` (2 cols) left empty right-hand gaps.
- **Frontend Changes:**
  - Added `.stats-grid.cols-3` (`isRequesterOnly()`), `.analytics-grid.cols-2` (`isDeptScopedOnly()`), and `.bottom-grid.cols-1` (`isDeptScopedOnly()`) with responsive `@media` overrides so `REQUESTER`, `APPROVER`, and Warehouse/Admin roles each get a balanced full-width grid.
- **Verification:**
  - `npm run build` passed (`exit code 0`).

---

## Issue-49 — Stock OUT: Immediate Request Dropdown Removal & Propagation Sync
- **Date:** 2026-12-12
- **Module:** Stock OUT (`src/app/stock-out/stock-out.ts`)
- **Problem:**
  - After issuing stock for a request, the same `Request ID` remained visible in the Stock OUT dropdown until multiple manual refreshes because `request-service` status/issued-qty propagation lagged behind `inventory-service` `POST /stock-out`.
- **Frontend Changes:**
  - `src/app/stock-out/stock-out.ts`:
    - Added `recordOptimisticIssue()` on `issueStock()` success to immediately increment `issuedQty` in `requestDetailsMap` (removing fully issued requests from `unfulfilledRequests` at once) and persist a 60s `sessionStorage` floor (`ims_stockout_recent_issues`) so even immediate manual refreshes do not resurrect stale quantities.
    - Added `applyRecentIssueFloor()` in `preloadRequestDetails()` and `onRequestSelected()` to enforce the floor until the backend catches up, and `scheduleQuietSyncIfNeeded()` / `refreshRequestsQuietly()` to automatically re-sync request statuses in the background at `1.5s` and `3.5s`.
- **Verification:**
  - `npx tsc --noEmit` passed.

---

## Flagged / Pending Follow-Ups
- **Server-Side `RETURN_NUMBER` Generation (`request-service` + `material-returns`):**
  - Currently `RET-YYYY-XXXX` is generated client-side in `material-returns.ts`, which can cause `409 CONFLICT` if two users submit concurrently. Move `RETURN_NUMBER` generation to `request-service` (like `ITM-XXXX` in `catalog-service`) after team discussion.
- **Self-Approval Policy for `ADMIN`-Created Requests (`request-service`):**
  - Currently `request-service` blocks self-confirmation (`"Requester cannot self-confirm their own material request"`) even when `ADMIN` (e.g., `EMP-191`) creates a request for their own department (`ADMINISTRATION`). Decide later whether to keep strict Maker-Checker (assign a second `APPROVER`/`ADMIN`) or allow `ADMIN` auto-skip / self-approval on `request-service`.
