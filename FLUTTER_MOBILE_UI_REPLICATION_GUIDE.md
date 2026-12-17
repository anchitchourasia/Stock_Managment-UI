# StockFlow IMS — Flutter Mobile UI Replication Guide

> **Purpose:** Complete, chronological blueprint for replicating the **StockFlow IMS** Angular Web UI (`E:\Admin System Inventory\assest-stock-management-system`) into a **Flutter Mobile Application**.
>
> **How `agy` should use this document:**
> 1. Read each module section in order (**0 → 10**) from Login to Reports.
> 2. Open the exact **Web Source Files** listed in each section directly from `E:\Admin System Inventory\assest-stock-management-system\...` to inspect exact TypeScript models, HTML labels, validation rules, and CSS theme tokens.
> 3. Replicate all labels, role guards, API contracts, and workflows faithfully in Flutter using mobile-native ergonomics (e.g., `NavigationDrawer` / `BottomNavigationBar` for the sidebar, `ListView` cards + `BottomSheet` / `Dialog` for wide data tables and modals).

---

## 0. Global Architecture, Environment, Auth & Theme

### 0.1 Environment & Microservice Base URLs
- **Web Source Files:**
  - `src/environments/environment.ts` (`E:\Admin System Inventory\assest-stock-management-system\src\environments\environment.ts`)
  - `src/environments/environment.development.ts`
- **Configured Gateway Base URLs:**
  - `userServiceUrl`: `http://192.168.8.28:8080/user-service`
  - `catalogServiceUrl`: `http://192.168.8.28:8080/catalog-service`
  - `inventoryServiceUrl`: `http://192.168.8.28:8080/inventory-service`
  - `requestServiceUrl`: `http://192.168.8.28:8080/request-service`
  - `auditServiceUrl`: `http://192.168.8.28:8080/audit-service`

### 0.2 Authentication, Headers & Error Handling
- **Web Source Files:**
  - `src/app/services/auth.service.ts`
  - `src/app/services/auth.interceptor.ts`
  - `src/app/guards/role.guard.ts`
  - `src/app/app.routes.ts`
  - `src/app/app.config.ts`
- **HTTP Contract:**
  - **Outgoing Headers** (attached to every authenticated request):
    - `X-Emp-Code`: `<empCode>`
    - `X-Roles`: `<comma-separated uppercase roles>` (e.g., `ADMIN,ITEMISSUER`)
  - **Response Envelope (`ApiResponse<T>`):** `{ success, data, error: { code, message, details[] }, correlationId, timestamp }`
  - **Pagination (`PageResult<T>`):** `{ content[], page, size, totalElements, totalPages, last }`
  - **Standard HTTP Status Handling:**
    - `401` (non-login) → Clear session & redirect to `/login`
    - `403` → Show `"Permission Denied"`
    - `400` → Join & show `error.details`
    - `409` → Show `error.message` (e.g., `"Duplicate or conflicting record"` / optimistic locking conflict)
    - `429` → Show `"Too many requests. Please wait a few seconds and try again."`
- **Role Capability Flags (`AuthService`):**
  - `canManageCatalog`: `ADMIN`
  - `canBlockItems`: `ADMIN`, `STOREKEEPER`
  - `canReceiveStock`: `ADMIN`, `ITEMRECEIVER`, `STOREKEEPER`
  - `canIssueStock`: `ADMIN`, `ITEMISSUER`, `STOREKEEPER`
  - `canReviewApprovals`: `ADMIN`, `APPROVER`
  - `canAdminApprove`: `ADMIN`
  - `canReviewReturns`: `ADMIN`, `APPROVER`, `ITEMRECEIVER`, `STOREKEEPER`
  - `canViewAuditLogs`: `ADMIN`, `APPROVER`, `AUDITOR`

### 0.3 Global Theme (Day / Night Mode) & Design Tokens
- **Web Source Files:**
  - `src/styles.css`
  - `src/index.html`
  - `src/app/services/theme.service.ts`
  - `src/app/services/smooth-scroll.service.ts`
- **Features to Replicate:**
  - Light (`light`) and Dark (`dark`) themes persisted locally (`ims_theme` / `SharedPreferences`), defaulting to system brightness.
  - Brand logo asset: `public/heg-logo.png` / `src/app/assets/heg-logo.png`.

---

## 1. Login Screen (`/login`)

- **Web Source Files:**
  - `src/app/login/login.ts`
  - `src/app/login/login.html`
  - `src/app/login/login.css`
  - **Optional Companion/Toggle Widgets:**
    - `src/app/shared/pip-companion/pip-companion.ts`, `.html`, `.css`, `pip-led.ts`
    - `src/app/shared/aquarium-toggle/aquarium-toggle.component.ts` (+ `src/app/shared/aquarium/*.ts`)
- **UI Labels & Elements:**
  - **Header:** Brand badge (`StockFlow`), Theme Toggle (`AquariumToggleComponent`).
  - **Editorial Hero (Compact on Mobile):** Eyebrow `INVENTORY & ASSET MANAGEMENT`, Headline `Every asset tells a story.`, Pills: `Passwordless EmpCode Auth`, `Role-Based Access (INV_USERS)`, `Full Audit Trail`.
  - **Login Card:**
    - Caption: `QUIET SPACES · EMP_CODE LOGIN`
    - Title: `Welcome back`
    - Input: `Emp Code` (`empCode`, numeric keyboard, placeholder `e.g. 1001`, positive integer validation: `"Positive ID only"` / `"Required"`)
    - Checkbox: `Keep me signed in` (`rememberMe`, persists session in local storage vs session-only)
    - Helper badge: `Passwordless · INV_USERS`
    - Primary Button: `Sign in with Emp Code` → Loading: `Checking...` → Success: `Welcome back!` (navigates to `/dashboard` after 650ms)
    - Status Banner: Shows welcome message `Welcome, Emp <empCode> (<roles>)` or error message; card shakes on error.
- **API Used:** `POST /user-service/api/v1/auth/login` with `{ empCode }`.

---

## 2. App Shell & Dashboard Overview (`/dashboard`)

- **Web Source Files:**
  - `src/app/dashboard/dashboard.ts`
  - `src/app/dashboard/dashboard.html`
  - `src/app/dashboard/dashboard.css`
  - **Shell Shared Widgets:**
    - `src/app/shared/glass-cube/glass-cube.ts` (3D sidebar brand accent)
    - `src/app/shared/spotlight-card.directive.ts` (KPI card hover/touch spotlight)
    - `src/app/shared/notif-scene/notif-scene.component.ts` (+ `src/app/shared/notif-scene/*.ts`, `.css` — animated notification bell scene)
    - `src/app/shared/cat-roam/*.ts` (optional desktop ambient mascot — skip or keep lightweight on mobile)
- **Navigation Menu (`menuItems` + Role Gates):**
  1. `Dashboard` → `/dashboard` (All roles)
  2. `Inventory` → `/inventory` (`ADMIN`, `APPROVER`, `ITEMISSUER`, `ITEMRECEIVER`, `STOREKEEPER`, `AUDITOR`)
  3. `Stock IN` (Expandable Submenu; `ADMIN`, `ITEMRECEIVER`, `STOREKEEPER`):
     - `Receive Stock` → `/stock-in`
     - `Stock IN Records` → `/stock-in/records`
  4. `Dispatch` (Expandable Submenu; `ADMIN`, `ITEMISSUER`, `STOREKEEPER`):
     - `Issue Stock` → `/stock-out`
     - `Dispatch Records` → `/stock-out/records`
  5. `Material Requests` (Expandable Submenu):
     - `New Request` → `/material-requests/new`
     - `Approvals` → `/material-requests/approvals` (`ADMIN`, `APPROVER`)
     - `All Requests` → `/material-requests/list`
     - `Partially Issued` → `/material-requests/list?status=PARTIALLY_ISSUED` (`ADMIN`, `ITEMISSUER`, `STOREKEEPER`)
  6. `Material Returns` (Expandable Submenu):
     - `New Return` → `/material-returns/new`
     - `Inspect & Approve` → `/material-returns/inspect` (`ADMIN`, `APPROVER`, `ITEMRECEIVER`, `STOREKEEPER`)
     - `All Returns` → `/material-returns/list`
  7. `Audit Logs` → `/audit-logs` (`ADMIN`, `APPROVER`, `AUDITOR`)
  8. `Reports` → `/reports` (`ADMIN`, `ITEMISSUER`, `ITEMRECEIVER`, `STOREKEEPER`, `AUDITOR`, `REQUESTER`)
  9. `Logout` button pinned at bottom of drawer/sidebar.
- **Topbar Features:**
  - **Quick Search (`globalSearch`):** Searches `quickTargets` filtered by user roles (`Dashboard Overview`, `Item Master (Inventory)`, `Stock IN (FIFO Receipts)`, `Dispatch (FIFO Issue)`, `Material Requests & Approvals`, `Material Returns`, `Audit Logs`, `Reports & Analytics`).
  - **Workflow Notification Bell:**
    - Polls every 30s + refreshes on route navigation & bell tap.
    - Role-based queues:
      - `APPROVER` / `ADMIN`: `PENDING_HOD` requests → `/material-requests/approvals?tab=hod&requestId=<id>`
      - `ADMIN`: `HOD_APPROVED` requests → `/material-requests/approvals?tab=admin&requestId=<id>`
      - `ITEMISSUER` / `STOREKEEPER` / `ADMIN`: `APPROVED`, `PARTIAL`, `PARTIALLY_ISSUED` requests → `/stock-out?requestId=<id>` (labels: `Ready for Dispatch`, `Approved · Ready for Dispatch`)
      - `APPROVER` / `ITEMRECEIVER` / `STOREKEEPER` / `ADMIN`: `SUBMITTED` / `RECEIVED` returns → `/material-returns/inspect?returnId=<id>`
      - `REQUESTER`: Own active/recent requests & returns.
    - Tapping a notification deep-links & auto-dismisses its `dismissKey` (`ims_dismissed_notifs`).
  - **Profile Pill & Menu:** Shows `empName (empCode)`, `deptName · roles`, initials avatar, and Sign Out.
- **Dashboard Body (Role-Scoped Modes + 30s Auto-Refresh):**
  - **Warehouse/Admin Mode** (`ADMIN`, `ITEMISSUER`, `ITEMRECEIVER`, `STOREKEEPER`, `AUDITOR`):
    - **4 KPI Cards:** `Total Inventory Value`, `Total Stock Items`, `Low Stock Alerts`, `Pending Approvals`.
    - **Inventory Value by Category** (Interactive Donut Chart with 2-decimal percentages).
    - **Top Used Items** (Name-matched icons + quantity).
    - **Low Stock Items** alert list.
    - **Current Stock Ledger** summary table & **Expiry Tracking · Next 30 Days** panel.
    - **Recent Activity** feed (`View All →` `/stock-in`).
  - **Department-Scoped Mode** (`APPROVER` & `REQUESTER`):
    - Skips warehouse ledger/expiring API calls (prevents `403`).
    - KPIs show `Dept Consumption Value`, `Dept Units Issued`, `Categories Used`, and `Pending Approvals` (hidden for `REQUESTER`-only).
    - Donut shows `Department Spend by Category`.
    - Hides warehouse-only `Low Stock Items`, `Current Stock Ledger`, and `Expiry Tracking` panels.
- **APIs Used:** `AuditService.getDashboardSummary()`, `AuditService.getDashboardAnalytics()`, `InventoryService.getStockLedger()`, `InventoryService.getExpiringStock()`, `CatalogService.getDepartments()`, `RequestService` queues.

---

## 3. Item Master / Inventory (`/inventory`)

- **Allowed Roles:** `ADMIN`, `APPROVER`, `ITEMISSUER`, `ITEMRECEIVER`, `STOREKEEPER`, `AUDITOR` (`REQUESTER` cannot access).
- **Web Source Files:**
  - `src/app/item-master/item-master.ts`
  - `src/app/item-master/item-master.html`
  - `src/app/item-master/item-master.css`
  - `src/app/services/catalog.service.ts`
  - `src/app/shared/confirm-action/confirm-action.ts`
  - `src/app/shared/qty-validation.ts` (`validateQty2dp`)
  - `src/app/shared/excel-export.ts`
- **UI Features & Labels:**
  - **Filters:** Search (`Item Code`, `Item Name`, `Barcode/QR`), Category dropdown, Cascaded Sub-Category dropdown, Unit dropdown, Status filter (`ALL`, `ACTIVE`, `INACTIVE`, `BLOCKED`, `LOW_STOCK`, `OUT_OF_STOCK`), `In Stock Only` toggle.
  - **Table / Mobile Card List:** `Item Code`, `Item Name`, `Category / Sub-Category`, `Unit`, `Quantity` (read-only), `Min Stock`, `Cost Price (₹)`, `Last Purchase Price (₹)`, `Status` badge, `Actions` (`View Details & QR`, `Edit` [`ADMIN`], `Block / Unblock for Issue` [`ADMIN`, `STOREKEEPER`] — prompt references `Dispatch`).
  - **Add / Edit Item Modal (`ADMIN`):**
    - Fields: `Item Code` (auto-generated `ITM-XXXX`), `Item Name *`, `Category *`, `Sub-Category`, `Unit *`, `Min Stock Level` (2dp), `Auto-Approve Max Qty`, `Standard Cost Price (₹)` (2dp).
    - **Optimistic Locking (`HIGH-10`):** Sends `version` on `PUT`; on `409 CONCURRENT_MODIFICATION`, displays conflict prompt with `Refresh Item` button.
  - **Category / Sub-Category Modal (`ADMIN`):** Create new categories (`POST /categories`) or sub-categories (`POST /sub-categories`).
  - **Item Detail & QR Modal:** Displays full metadata + `ITEM_CODE` QR preview.
  - **Export to Excel** button.
- **APIs Used (`CatalogService`):** `GET /categories`, `GET /sub-categories`, `GET /units`, `GET /vendors`, `GET /items`, `POST /items`, `PUT /items/{id}`, `PATCH /items/{id}/block`, `POST /categories`, `POST /sub-categories`.

---

## 4. Stock IN (`/stock-in` & `/stock-in/records`)

- **Allowed Roles:** `ADMIN`, `ITEMRECEIVER`, `STOREKEEPER`
- **Views:**
  - `/stock-in` — **Receive Stock** (Receipt Entry Form)
  - `/stock-in/records` — **Stock IN Records** (Batch Ledger, QR Print & Expiry Reconciliation)
- **Web Source Files:**
  - `src/app/stock-in/stock-in.ts`
  - `src/app/stock-in/stock-in.html`
  - `src/app/stock-in/stock-in.css`
  - `src/app/services/inventory.service.ts`
  - `src/app/shared/qty-validation.ts` (`validateWholeQty`, `validateQty2dp`)
- **UI Features & Labels:**
  - **Redirect Navigation:** Header button `Stock IN Records →` on `/stock-in` (plus inline `View Stock IN Records →` in the post-submit success banner) and `← Receive Stock` on `/stock-in/records`.
  - **Receipt Header (`/stock-in`):** `In Date`, `Vendor *` (from `CatalogService.getVendors(true)`), `Invoice No`, `Invoice File` (file picker), `Received By` (logged-in `empCode`).
  - **Multi-Line Items:** `Item *`, `Quantity In *` (whole integers only, `step="1"`, `min="1"`), `Rate (₹) *` (2dp), `Expiry Date` (optional), `Line Total (₹)`, `+ Add Row` / Remove row, `Grand Total (₹)`.
  - **Submit Guard (`MED-14`):** Double-submit guard (`if (submitting()) return;`).
  - **Stock IN Records List (`/stock-in/records`):** `Stock IN ID`, `In Date`, `Item Code & Name`, `Vendor`, `Received By`, `Qty In`, `Remaining Qty`, `Rate (₹)`, `Total Value (₹)`, `Expiry Date`, `Batch Status` (`ACTIVE` green | `EXPIRED` red + `Expired: <qty>` | `DEPLETED` slate), `Invoice No`, `Batch QR Code` (`<ITEM_CODE>|<STOCK_IN_ID>`), `QR Printed` flag.
  - **Check Expired Button (`ADMIN`, `STOREKEEPER`, `AUDITOR`):** Triggers `POST /stock-in/reconcile-expired` on demand to quarantine expired batches and refresh the list.
  - **QR Print Preview Modal:** Preview batch QR label and `Mark QR Printed` (`PATCH /stock-in/{id}/qr-printed`).
  - **Scan Dissolve Feedback:** Brief visual highlight pulse on records list when new batches save.
  - **Export to Excel** button (includes `Batch Status` and `Expired Qty`).
- **APIs Used (`InventoryService`):** `GET /stock-in`, `POST /stock-in`, `PATCH /stock-in/{stockInId}/qr-printed`, `POST /stock-in/reconcile-expired`.

---

## 5. Dispatch — formerly Stock OUT (`/stock-out` & `/stock-out/records`)

> **Terminology Note:** Routes remain `/stock-out` and `/stock-out/records`, while all user-facing UI labels use **Dispatch** (`Dispatch`, `Dispatch Records`, `Dispatch Transaction Ledger`).

- **Allowed Roles:** `ADMIN`, `ITEMISSUER`, `STOREKEEPER`
- **Views:**
  - `/stock-out` — **Issue Stock** (Dispatch Entry Form)
  - `/stock-out/records` — **Dispatch Records** (Request-Grouped Dispatch Transaction Ledger & Traceability)
- **Web Source Files:**
  - `src/app/stock-out/stock-out.ts`
  - `src/app/stock-out/stock-out.html`
  - `src/app/stock-out/stock-out.css`
  - `src/app/services/inventory.service.ts`
  - `src/app/services/request.service.ts`
  - `src/app/shared/workflow-tracker/workflow-tracker.ts`
- **UI Features & Labels:**
  - **Redirect Navigation:** Header button `Dispatch Records →` on `/stock-out` (plus inline `View Dispatch Records →` in the post-dispatch success banner) and `← Issue Stock` on `/stock-out/records`.
  - **Deep-Link Support:** Supports `/stock-out?requestId=<id>` from Notification Bell or Material Requests (`All Requests` / `Inspect` modal) to auto-select & auto-fill the form.
  - **Status Filter Chips:** `All`, `Approved`, `Partially Issued` with live counts (`unfulfilledRequests` excludes fulfilled/terminal requests).
  - **Issue Header (`/stock-out`):** `Out Date` (locked readonly to today's date), `Request ID *` (`[APPROVED]` / `[PARTIALLY_ISSUED]`), `Out By (Emp Code)` (locked readonly to logged-in `empCode`).
  - **Request-Driven Line Items:**
    - Populated automatically from the selected request's remaining approved items (`(approvedQty || requestQty) - issuedQty`).
    - **FIFO Batch Selection:** Auto-selects oldest available batch (`IN_DATE ASC`) with `REMAINING_QTY > 0`; user can switch batch if multiple exist.
    - **Quantity Out:** Editable whole integer (`1 <= qty <= min(MAX_QUANTITY_OUT, AVAILABLE_QTY)`), displays `Avail: X · Req Rem: Y`. If `AVAILABLE_QTY === 0` while catalog stock `> 0`, displays `0 active batches (Catalog: <N>)` and a mismatch error instead of `"Out of Stock (0)"`.
    - **Rate (₹) & Total Value (₹):** Strictly readonly, computed from selected/FIFO batch rate.
  - **Dispatch Road Animation (`dispatchPhase`):** `idle` → `loading` → `departing` → `arriving` truck animation on successful issue (adaptable to a compact mobile dispatch banner/Lottie/animation).
  - **Optimistic Issue Sync:** Immediately updates `requestDetailsMap` + 60s `sessionStorage` floor (`ims_stockout_recent_issues`) and quiet background re-syncs at `1.5s` and `3.5s` so issued requests vanish from the dropdown immediately.
  - **Dispatch Records (`/stock-out/records`):**
    - **4 KPI Cards:** `Requests Dispatched`, `Total Units Issued`, `Total Issued Value (₹)`, `Source Batches Used`.
    - **Scalable Filter Bar (No unbounded dropdowns):** Text search (`Item, Batch ID / QR, Invoice`), compact `Request ID` input, compact `Emp Code` input, `From` / `to` `Out Date` range filter, and `Clear` button.
    - **Request-Grouped Ledger (no Dispatch ID column):** Grouped by `Request ID` (`<id>` + entry count), `Out Date` (single or range), `Dispatched Items & Source Batches` (3-column aligned grid combining same item+batch entries: `Item Name + Code | Batch <id> | Qty <qty>`), `Issued By`, `Total Qty Out`, `Total Value (₹)`, and `Trace` button.
    - **Stock Transaction Details Modal (`Trace`):**
      1. `1. Stock Issued Details` (`Request ID`, `Out Date`, `Issued By`, `Items Dispatched`, `Total Quantity Out`, `Total Value`)
      2. `2. Dispatched Items & Stock IN Batch Details` (per-item/batch cards with `Batch QR`, `Batch Status`, `Received Date`, `Expiry Date`, `Vendor`, `Invoice No`, `Received By`, `Batch Quantity Received`, `Batch Quantity Remaining`, and `Batch Quantity Expired` when `> 0`)
      3. `3. Request <id> & Approval History` (Request metadata + shared `WorkflowTrackerComponent`)
    - **Export to Excel** (`dispatch_records.xlsx`, grouped by Request ID without Dispatch ID, enriched with Batch QR, Batch In Date, Expiry, Status, Vendor, Invoice No).
- **APIs Used (`InventoryService`):** `GET /stock-in/available?itemId=...`, `GET /stock-in`, `GET /stock-out`, `POST /stock-out`.

---

## 6. Material Requests (`/material-requests/:view`)

- **Views:**
  - `/material-requests/new` (All roles)
  - `/material-requests/approvals` (`ADMIN`, `APPROVER`)
  - `/material-requests/list` (All roles; supports `?status=PARTIALLY_ISSUED`)
- **Web Source Files:**
  - `src/app/material-requests/material-requests.ts`
  - `src/app/material-requests/material-requests.html`
  - `src/app/material-requests/material-requests.css`
  - `src/app/services/request.service.ts`
  - `src/app/shared/spotlight-tabs/spotlight-tabs.ts`, `.html`, `.css`
  - `src/app/shared/workflow-tracker/workflow-tracker.ts`
  - `src/app/shared/confirm-action/confirm-action.ts`
- **UI Features & Labels:**
  - **View 1 — New Request (`/new`):**
    - `Department` (auto-resolved from session/catalog), `Request Date`, `Requested By` (`empCode`), `Purpose *`.
    - Multi-line items: `Item *` (shows `⛔ Out of Stock` and `⚠️ Low Stock` indicators + inline warning), `Request Qty *` (whole integer `>= 1`), `Remarks`.
    - Supports **Edit & Resubmit** when a request is in `MODIFY` status (strictly creator-only: `requestedBy === currentEmpCode`).
    - **4-Station Warehouse-to-Truck Journey Stepper:** `Request → HOD Review → Admin Gate → Dispatch Bay`.
  - **View 2 — Approvals (`/approvals`):**
    - Tabs: `HOD Inbox (PENDING_HOD)` and `Admin Inbox (HOD_APPROVED)` + Department filter.
    - Supports deep-link `?tab=hod|admin&requestId=<id>`.
    - **Line Item Review:** `Approved Qty` auto-filled with `Request Qty` (editable whole integer `1 <= approvedQty <= requestQty` — validated client-side via `validateApprovalQuantities()` before submit), `Approval Remark`.
    - **Actions:** `Approve` (`HOD Confirm` / `Admin Final Approve`), `Modify` (sends back to `MODIFY` with mandatory remark), `Reject` (with `ConfirmAction` modal & reason).
    - **Live Approval History (`WorkflowTrackerComponent`):** Glowing vertical timeline sorted by `ID ASC`, displaying `EMP-<code > · <name>`, stage icons, remarks, and timestamps.
  - **View 3 — All Requests (`/list`):**
    - Animated **Spotlight Status Tabs:** `ALL`, `PENDING_HOD`, `MODIFY`, `HOD_APPROVED`, `APPROVED`, `PARTIALLY_ISSUED`, `ISSUED`, `REJECTED`, `CANCELLED` with live counts.
    - **Row Actions:** `Inspect` / `Track` (opens in-place modal with metadata, `WorkflowTrackerComponent` timeline, and line items), `Edit & Resubmit` (for creator when `MODIFY`), `Dispatch →` / `Open in Dispatch →` (for `ADMIN`, `ITEMISSUER`, `STOREKEEPER` when `APPROVED`/`PARTIALLY_ISSUED` → `/stock-out?requestId=<id>`).
    - **Export to Excel** button.
- **APIs Used (`RequestService`):** `GET /material-requests`, `GET /material-requests/{id}`, `POST /material-requests`, `PUT /material-requests/{id}`, `POST /material-requests/{id}/approve`, `POST /material-requests/{id}/request-modification`, `POST /material-requests/{id}/reject`.

---

## 7. Material Returns (`/material-returns/:view`)

- **Views:**
  - `/material-returns/new` (All roles)
  - `/material-returns/inspect` (`ADMIN`, `APPROVER`, `ITEMRECEIVER`, `STOREKEEPER`)
  - `/material-returns/list` (All roles)
- **Web Source Files:**
  - `src/app/material-returns/material-returns.ts`
  - `src/app/material-returns/material-returns.html`
  - `src/app/material-returns/material-returns.css`
  - `src/app/services/request.service.ts`
  - `src/app/shared/spotlight-tabs/spotlight-tabs.ts`
  - `src/app/shared/confirm-action/confirm-action.ts`
- **UI Features & Labels:**
  - **View 1 — New Return (`/new`):**
    - `Return Number` (`RET-YYYY-XXXX`, readonly), `Return Date` (locked readonly to today), `Return Type` (`DEPARTMENT_RETURN` locked for `REQUESTER`; `SUPPLIER_RETURN` also available for store/admin roles), `Department` (auto-matched readonly from user session) or `Supplier` (if `SUPPLIER_RETURN`), `Reason *` (mandatory).
    - **Employee-Scoped Item & Batch Dropdowns:** For `DEPARTMENT_RETURN`, `returnableItemsDropdown` shows only items previously issued to the logged-in employee (`returnableQty > 0`), and `Batch ID` filters to that employee's issued batches.
    - Row fields (`Batch ID`, `Return Qty`, `Accepted Qty`, `Remarks`) stay disabled until an item is selected.
    - `Accepted Qty` column is hidden for `REQUESTER` (defaults to `RETURN_QTY`).
    - **Submit Button:** `Submit Return` (creates with status `SUBMITTED`).
  - **View 2 — Inspect & Approve (`/inspect`):**
    - Searchable & status-filterable `Select Return` list (`All`, `Pending`, `DRAFT`, `SUBMITTED`, `RECEIVED`, `APPROVED`, `CANCELLED`).
    - **3-Stage Return Workflow Tracker:** `Submitted → HOD Received → Admin Approved`.
    - **2-Stage Actions:** `Mark Received` (`APPROVER` / `ADMIN` on `SUBMITTED`/`DRAFT`), `Approve Return` (`ADMIN` only on `RECEIVED`), `Cancel Return` (with `ConfirmAction` modal).
  - **View 3 — All Returns (`/list`):**
    - **Spotlight Status Tabs:** `ALL`, `DRAFT`, `SUBMITTED`, `RECEIVED`, `APPROVED`, `CANCELLED` + Export to Excel.
- **APIs Used (`RequestService`):** `GET /material-returns/eligible-items`, `GET /material-returns`, `GET /material-returns/{id}`, `POST /material-returns`, `PATCH /material-returns/{id}/status`.

---

## 8. Audit Logs (`/audit-logs`)

- **Allowed Roles:** `ADMIN`, `APPROVER`, `AUDITOR`
- **Web Source Files:**
  - `src/app/audit-logs/audit-logs.ts`
  - `src/app/audit-logs/audit-logs.html`
  - `src/app/audit-logs/audit-logs.css`
  - `src/app/services/audit.service.ts`
  - `src/app/shared/smart-date/smart-date.ts`, `.html`, `.css`
- **UI Features & Labels:**
  - **Filters:** `SmartDate` range (`fromDate <= toDate` validated), `Action Type` (`SUBMITTED`, `DRAFT`, `MODIFY_REQUESTED`, `RESUBMITTED`, `HOD_APPROVED`, `HOD_MODIFIED`, `APPROVED`, `PARTIAL_ISSUED`, `ISSUED`, `REJECTED`, `CANCELLED`, `RECEIVED`, `STOCK_IN`, `STOCK_OUT`, `BATCH_EXPIRED`, `INSERT`, `UPDATE`), `Table Name` (`INV_CATEGORY_MASTER`, `INV_SUB_CATEGORY_GROUPS`, `INV_ITEM_MASTER`, `INV_STOCK_IN_DETAIL`, `INV_STOCK_OUT_DETAIL`, `INV_MATERIAL_REQUESTS`, `INV_MATERIAL_RETURNS`), `User ID`, `Record ID` (numeric check), `Page Size` (`50`, `100`, `200`, `500`).
  - **Table & JSON Diff Modal:** Displays `Audit ID`, `Action Date`, `User ID`, `Action Type`, `Table Name`, `Record ID`; tapping a row opens a JSON diff modal comparing `OLD_VALUE` vs `NEW_VALUE`.
  - **Export to Excel** button.
- **APIs Used (`AuditService`):** `GET /audit-service/api/v1/audit-logs`.

---

## 9. Reports & Analytics (`/reports`)

- **Allowed Roles:** `ADMIN`, `ITEMISSUER`, `ITEMRECEIVER`, `STOREKEEPER`, `AUDITOR`, `REQUESTER`
- **Web Source Files:**
  - `src/app/reports/reports.ts`
  - `src/app/reports/reports.html`
  - `src/app/reports/reports.css`
  - `src/app/services/inventory.service.ts`
  - `src/app/services/audit.service.ts`
  - `src/app/services/catalog.service.ts`
- **UI Features & Labels:**
  - **Cloud Cuts Header Band** + Refresh & Export buttons (`Export Stock Ledger`, `Export Expired Batches`, `Export Monthly Usage`).
  - **Analytics Cards:** `Category Consumption` bar/chart, `Department Consumption` (resolves `Dept #<id>` via `CatalogService.getDepartments()`), `Top Consuming Department` highlight, `Monthly Usage` (`inQty`, `outQty`, `outValue`).
  - **Current Stock Ledger Table / Cards:** `Item Code`, `Item Name`, `Total IN`, `Total OUT`, `Expired`, `Closing Stock` (`Total IN - Total OUT - Expired`), `Min Stock Level`, `Status` (`In Stock`, `Low Stock`, `Out of Stock`, `Blocked`) + `Export Stock Ledger`.
  - **Expired & Quarantined Batches Card:** Displays batch-level expired stock (`Batch ID`, `Batch QR`, `Item`, `In Date`, `Expiry Date`, `Qty IN`, `Expired Qty`, `Loss Value (₹)`, `Status: EXPIRED`) with header totals (`<N> batches · <units> units · ₹ <loss value>`) + `Export Expired Batches` (`expired_batches_report.xlsx`).
- **APIs Used:** `InventoryService.getStockLedger(0, 100)`, `InventoryService.getStockIn(0, 200)` (for expired batches), `AuditService.getDashboardAnalytics()`, `CatalogService.getDepartments()`.

---

## 10. Shared Components & Utilities Reference

| Feature / Utility | Web Source File(s) | Flutter Equivalent |
| :--- | :--- | :--- |
| **Role Route Guard** | `src/app/guards/role.guard.ts` | `GoRouter` `redirect` guard checking `AuthProvider` roles |
| **Quantity Validation** | `src/app/shared/qty-validation.ts` | Dart input formatters + validators (`validateWholeQty`, `validateQty2dp`, `validateQty3dp`) |
| **Excel / CSV Export** | `src/app/shared/excel-export.ts` | `excel` / `csv` + `share_plus` / `path_provider` |
| **Confirm Dialog** | `src/app/shared/confirm-action/confirm-action.*` | Reusable `AlertDialog` / `showModalBottomSheet` |
| **Smart Date Picker** | `src/app/shared/smart-date/smart-date.*` | `showDateRangePicker` with preset chips |
| **Spotlight Status Tabs** | `src/app/shared/spotlight-tabs/spotlight-tabs.*` | Horizontal scrollable `ChoiceChip` / `TabBar` with count badges |
| **Workflow Timeline** | `src/app/shared/workflow-tracker/workflow-tracker.ts` | Custom vertical stepper/timeline widget with animated active node |
| **Home (Legacy/Unused)** | `src/app/home/home.*` | Not routed in `app.routes.ts` (skip in Flutter) |

---

## 11. Complete Web Project Directory Structure

```text
assest-stock-management-system/
├── .vscode/
│   ├── extensions.json
│   ├── launch.json
│   ├── mcp.json
│   └── tasks.json
├── public/
│   ├── favicon.ico
│   └── heg-logo.png
├── src/
│   ├── app/
│   │   ├── assets/
│   │   │   └── heg-logo.png
│   │   ├── audit-logs/
│   │   │   ├── audit-logs.css
│   │   │   ├── audit-logs.html
│   │   │   └── audit-logs.ts
│   │   ├── dashboard/
│   │   │   ├── dashboard.css
│   │   │   ├── dashboard.html
│   │   │   └── dashboard.ts
│   │   ├── guards/
│   │   │   └── role.guard.ts
│   │   ├── home/
│   │   │   ├── home.css
│   │   │   ├── home.html
│   │   │   └── home.ts
│   │   ├── item-master/
│   │   │   ├── item-master.css
│   │   │   ├── item-master.html
│   │   │   └── item-master.ts
│   │   ├── login/
│   │   │   ├── login.css
│   │   │   ├── login.html
│   │   │   └── login.ts
│   │   ├── material-requests/
│   │   │   ├── material-requests.css
│   │   │   ├── material-requests.html
│   │   │   └── material-requests.ts
│   │   ├── material-returns/
│   │   │   ├── material-returns.css
│   │   │   ├── material-returns.html
│   │   │   └── material-returns.ts
│   │   ├── reports/
│   │   │   ├── reports.css
│   │   │   ├── reports.html
│   │   │   └── reports.ts
│   │   ├── services/
│   │   │   ├── audit.service.ts
│   │   │   ├── auth.interceptor.ts
│   │   │   ├── auth.service.ts
│   │   │   ├── catalog.service.ts
│   │   │   ├── inventory.service.ts
│   │   │   ├── request.service.ts
│   │   │   ├── smooth-scroll.service.ts
│   │   │   └── theme.service.ts
│   │   ├── shared/
│   │   │   ├── aquarium/
│   │   │   │   ├── engine.ts
│   │   │   │   ├── math.ts
│   │   │   │   ├── palette.ts
│   │   │   │   ├── renderer.ts
│   │   │   │   ├── shaders.ts
│   │   │   │   └── world.ts
│   │   │   ├── aquarium-toggle/
│   │   │   │   └── aquarium-toggle.component.ts
│   │   │   ├── cat-roam/
│   │   │   │   ├── butterfly.ts
│   │   │   │   ├── cat-art.ts
│   │   │   │   ├── config.ts
│   │   │   │   ├── director.ts
│   │   │   │   ├── idle.ts
│   │   │   │   ├── motion.ts
│   │   │   │   ├── perches.ts
│   │   │   │   ├── roam.service.ts
│   │   │   │   └── walker.ts
│   │   │   ├── confirm-action/
│   │   │   │   ├── confirm-action.css
│   │   │   │   ├── confirm-action.html
│   │   │   │   └── confirm-action.ts
│   │   │   ├── glass-cube/
│   │   │   │   └── glass-cube.ts
│   │   │   ├── notif-scene/
│   │   │   │   ├── cat-peek.ts
│   │   │   │   ├── ease.ts
│   │   │   │   ├── geometry.ts
│   │   │   │   ├── glow.ts
│   │   │   │   ├── noise.ts
│   │   │   │   ├── notif-scene.component.css
│   │   │   │   ├── notif-scene.component.ts
│   │   │   │   ├── stages.ts
│   │   │   │   ├── theme.ts
│   │   │   │   └── timeline.ts
│   │   │   ├── pip-companion/
│   │   │   │   ├── pip-companion.css
│   │   │   │   ├── pip-companion.html
│   │   │   │   ├── pip-companion.ts
│   │   │   │   └── pip-led.ts
│   │   │   ├── smart-date/
│   │   │   │   ├── smart-date.css
│   │   │   │   ├── smart-date.html
│   │   │   │   └── smart-date.ts
│   │   │   ├── spotlight-tabs/
│   │   │   │   ├── spotlight-tabs.css
│   │   │   │   ├── spotlight-tabs.html
│   │   │   │   └── spotlight-tabs.ts
│   │   │   ├── workflow-tracker/
│   │   │   │   └── workflow-tracker.ts
│   │   │   ├── excel-export.ts
│   │   │   ├── qty-validation.ts
│   │   │   └── spotlight-card.directive.ts
│   │   ├── stock-in/
│   │   │   ├── stock-in.css
│   │   │   ├── stock-in.html
│   │   │   └── stock-in.ts
│   │   ├── stock-out/
│   │   │   ├── stock-out.css
│   │   │   ├── stock-out.html
│   │   │   └── stock-out.ts
│   │   ├── app.config.ts
│   │   ├── app.css
│   │   ├── app.html
│   │   ├── app.routes.ts
│   │   └── app.ts
│   ├── environments/
│   │   ├── environment.development.ts
│   │   └── environment.ts
│   ├── index.html
│   ├── main.ts
│   └── styles.css
├── .editorconfig
├── .gitignore
├── .prettierrc
├── angular.json
├── FRONTEND_BACKEND_INTEGRATION_GUIDE.md
├── FRONTEND_CHANGELOG.md
├── package.json
├── package-lock.json
├── README.md
├── SESSION_LOG_61c8cf4c.md
├── tsconfig.app.json
├── tsconfig.json
└── tsconfig.spec.json
```
