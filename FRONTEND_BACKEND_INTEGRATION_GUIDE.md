# Frontend ↔ Backend Integration Guide (StockFlow IMS)

> **Purpose:** Complete UI-to-Backend handoff document for the `Utkarsh IMS Backend` team. It maps every Angular screen, form field, table column, filter, and action button to its target microservice, Oracle table, and expected REST contract.

---

## 1. Environment & Global HTTP Contract

### Configured Service Base URLs (`src/environments/environment.ts`)
| Service | Port | Base URL | Status |
| :--- | :--- | :--- | :--- |
| `user-service` | `8085` | `http://192.168.8.28:8085/user-service` | **Live & Synced** |
| `catalog-service` | `8081` | `http://192.168.8.28:8081/catalog-service` | **Live & Synced** |
| `inventory-service` | `8082` | `http://192.168.8.28:8082/inventory-service` | Pending Backend APIs |
| `request-service` | `8083` | `http://192.168.8.28:8083/request-service` | Pending Backend APIs |
| `audit-service` | `8084` | `http://192.168.8.28:8084/audit-service` | Pending Backend APIs |

### Global Headers & Response Envelope (`src/app/services/auth.interceptor.ts`)
- **Outgoing Headers (attached automatically after login):**
  - `X-Emp-Code: <empCode>`
  - `X-Roles: <comma-separated uppercase roles>` (e.g. `ADMIN,ITEMISSUER`)
- **Expected Response Envelope (`ApiResponse<T>`):**
  ```ts
  interface ApiResponse<T> {
    success: boolean;
    data: T | null;
    error: { code: string; message: string; details: string[] } | null;
    correlationId?: string;
    timestamp?: string;
  }
  ```
- **Expected Pagination Wrapper (`PageResult<T>`):**
  ```ts
  interface PageResult<T> {
    content: T[];
    page: number;
    size: number;
    totalElements: number;
    totalPages: number;
    last: boolean;
  }
  ```
- **Standard HTTP Error Handling in Frontend:**
  - `401 UNAUTHORIZED` → Clears local session and redirects to `/login`
  - `403 FORBIDDEN` → Displays `"Permission Denied"`
  - `400 VALIDATION_FAILED` → Displays `error.details`
  - `409 CONFLICT` → Displays `error.message`

---

## 2. Currently Connected & Live Screens

### A. Login (`/login`) → `user-service` (`:8085`)
- **Files:** `src/app/login/login.ts`, `src/app/services/auth.service.ts`
- **Oracle Table:** `INV_USERS`
- **Live Endpoint:**
  - `POST /user-service/api/v1/auth/login`
  - Request: `{ "empCode": number }`
  - Response: `ApiResponse<{ empCode: number, roles: string[], active: boolean }>`

### B. Item Master (`/inventory`) → `catalog-service` (`:8081`)
- **Files:** `src/app/item-master/item-master.ts`, `src/app/services/catalog.service.ts`
- **Oracle Tables:** `INV_CATEGORIES`, `INV_SUB_CATEGORIES`, `INV_ITEM_MASTER`
- **Live Endpoints Wired:**
  - `GET /catalog-service/api/v1/categories?activeOnly=true`
  - `GET /catalog-service/api/v1/sub-categories`
  - `GET /catalog-service/api/v1/items?q=&page=0&size=20`
  - `POST /catalog-service/api/v1/items` (`ADMIN`)
  - `PUT /catalog-service/api/v1/items/{id}` (`ADMIN`)
  - `PATCH /catalog-service/api/v1/items/{id}/block?blocked=true|false` (`ADMIN`, `STOREKEEPER`, `ITEMISSUER`)
- **Small Gaps / Nice-to-Have Lookups for Catalog:**
  - Units (`unitId`) and Vendors (`vendorId`) currently have static/empty dropdowns on the frontend because `catalog-service` does not expose `GET /units` or `GET /vendors` yet.
  - `POST /categories` and `POST /sub-categories` are implemented in `CatalogService` on the frontend and can be exposed in a modal if needed.

---

## 3. Screens Waiting on Backend APIs (Module-by-Module)

All modules below have **complete UI templates, validation, Excel export, and empty states (`[]`)**, with zero dummy data.

### C. Stock IN (`/stock-in`) → `inventory-service` (`:8082`)
- **File:** `src/app/stock-in/stock-in.ts`
- **Oracle Table(s):** `INV_STOCK_IN_DETAIL` (+ updates `INV_AUDIT_LOG`)
- **UI Form Fields:**
  - Header: `IN_DATE` (date), `VENDOR_ID`, `INVOICE_NO`, `INVOICE_FILE`, `RECEIVED_BY` (logged-in `empCode`)
  - Multi-line items: `ITEM_ID`, `QUANTITY_IN`, `RATE`, `EXPIRY_DATE` (optional)
- **UI Table / Actions:**
  - Lists received batches (`STOCK_IN_ID`, `IN_DATE`, `ITEM_ID`/`ITEM_CODE`/`ITEM_NAME`, `VENDOR_ID`/`VENDOR_NAME`, `QUANTITY_IN`, `RATE`, `TOTAL_VALUE`, `REMAINING_QTY`, `EXPIRY_DATE`, `INVOICE_NO`, `BATCH_QR_CODE`, `QR_PRINTED_FLAG`)
  - **QR Print Preview & Mark Printed** (`QR_PRINTED_FLAG = 'Y'`)
- **Needed Backend Endpoints:**
  1. `GET /inventory-service/api/v1/stock-in?page=0&size=20` → `PageResult<StockInResponse>`
  2. `POST /inventory-service/api/v1/stock-in` → Create receipt header + batch lines, auto-generate `BATCH_QR_CODE` (`<ITEM_CODE>|<STOCK_IN_ID>`), initialize `REMAINING_QTY = QUANTITY_IN`
  3. `PATCH /inventory-service/api/v1/stock-in/{stockInId}/qr-printed` → Marks `QR_PRINTED_FLAG = 'Y'`
  4. Lookup support: Active items list from `catalog-service` (`GET /items`) + vendors list

### D. Stock OUT (`/stock-out`) → `inventory-service` (`:8082`)
- **File:** `src/app/stock-out/stock-out.ts`
- **Oracle Table(s):** `INV_STOCK_OUT_DETAIL`, `INV_STOCK_IN_DETAIL` (decrements `REMAINING_QTY`), `INV_MATERIAL_REQUEST_ITEMS` (updates `ISSUED_QTY`)
- **UI Form Fields:**
  - Header: `OUT_DATE` (date), `REQUEST_ID` (approved/partial material request), `OUT_BY` (logged-in `empCode`)
  - Multi-line FIFO issue: `ITEM_ID`, `STOCK_IN_ID` (oldest batch with `REMAINING_QTY > 0` auto-selected by `IN_DATE`), `QUANTITY_OUT`, `RATE`
- **UI Table:**
  - Issued stock history (`STOCK_OUT_ID`, `OUT_DATE`, `ITEM_CODE`, `ITEM_NAME`, `STOCK_IN_ID`, `REQUEST_ID`, `OUT_BY`, `QUANTITY_OUT`, `RATE`, `TOTAL_VALUE`)
- **Needed Backend Endpoints:**
  1. `GET /inventory-service/api/v1/stock-in/available?itemId=...` → Batches with `REMAINING_QTY > 0` ordered by `IN_DATE ASC` (FIFO)
  2. `GET /inventory-service/api/v1/stock-out?page=0&size=20` → `PageResult<StockOutResponse>`
  3. `POST /inventory-service/api/v1/stock-out` → Validates non-blocked item & sufficient batch `REMAINING_QTY`, inserts `INV_STOCK_OUT_DETAIL`, decrements `INV_STOCK_IN_DETAIL.REMAINING_QTY`, updates request `ISSUED_QTY`

### E. Material Requests (`/material-requests/new`, `/approvals`, `/list`) → `request-service` (`:8083`)
- **File:** `src/app/material-requests/material-requests.ts`
- **Oracle Table(s):** `INV_MATERIAL_REQUESTS`, `INV_MATERIAL_REQUEST_ITEMS`, `INV_MATERIAL_REQUEST_HISTORY`
- **Statuses:** `'PENDING' | 'APPROVED' | 'REJECTED' | 'PARTIAL' | 'ISSUED' | 'CANCELLED'`
- **UI Views & Actions:**
  1. **New Request (`/material-requests/new`):**
     - `DEPARTMENT_ID`, `REQUEST_DATE`, `REQUESTED_BY` (`empCode`), `PURPOSE`, line items (`STOCK_ID`, `REQUEST_QTY`, `REMARKS`)
  2. **Approvals (`/material-requests/approvals`):**
     - View `INV_MATERIAL_REQUEST_HISTORY` (`ACTION`: `SUBMITTED | APPROVED | REJECTED`, `ACTION_BY`, `ACTION_AT`, `REMARK`)
     - Edit `APPROVED_QTY` per line item
     - **Approve** or **Reject** (with confirmation modal & `approvalRemark`)
  3. **All Requests (`/material-requests/list`):**
     - Animated **Spotlight Status Tabs** (`ALL`, `PENDING`, `APPROVED`, `REJECTED`, `PARTIAL`, `ISSUED`, `CANCELLED`) with live counts
- **Needed Backend Endpoints:**
  1. `GET /request-service/api/v1/material-requests?status=&page=0&size=20` (plus status counts for tabs)
  2. `GET /request-service/api/v1/material-requests/{requestId}` (header + `items[]` + `history[]`)
  3. `POST /request-service/api/v1/material-requests` (auto-approve rules if `REQUEST_QTY <= AUTO_APPROVE_MAX_QT`, else `PENDING`)
  4. `POST /request-service/api/v1/material-requests/{requestId}/approve` (body: `{ remark, items: [{ requestItemId, approvedQty }] }`)
  5. `POST /request-service/api/v1/material-requests/{requestId}/reject` (body: `{ remark }`)
  6. Lookup: `GET /departments` (currently static `[10, 20, 30, 40]`)

### F. Material Returns (`/material-returns/new`, `/inspect`, `/list`) → `request-service` (`:8083`)
- **File:** `src/app/material-returns/material-returns.ts`
- **Oracle Table(s):** `INV_MATERIAL_RETURNS`, `INV_GOODS_RETURN_ITEMS`
- **Types & Statuses:**
  - `RETURN_TYPE`: `'DEPARTMENT_RETURN' | 'SUPPLIER_RETURN'`
  - `STATUS`: `'DRAFT' | 'RECEIVED' | 'APPROVED' | 'CANCELLED'`
- **UI Views & Actions:**
  1. **New Return (`/material-returns/new`):**
     - `RETURN_NUMBER`, `RETURN_DATE`, `RETURN_TYPE`, `DEPARTMENT_ID` (if department return) or `SUPPLIER_ID` (if supplier return), `REASON`, `CREATED_BY` (`empCode`)
     - Line items: `STOCK_ID`, `BATCH_ID` (`STOCK_IN_ID`), `RETURN_QTY`, `ACCEPTED_QTY`, `REMARKS`
     - Actions: **Save Draft** (`DRAFT`) or **Receive Return** (`RECEIVED`)
  2. **Inspect & Approve (`/material-returns/inspect`):**
     - Inspect line items, **Approve Return** (`APPROVED`) or **Cancel Return** (`CANCELLED`, with confirmation modal)
  3. **All Returns (`/material-returns/list`):**
     - Animated **Spotlight Status Tabs** (`ALL`, `DRAFT`, `RECEIVED`, `APPROVED`, `CANCELLED`) with live counts
- **Needed Backend Endpoints:**
  1. `GET /request-service/api/v1/material-returns?status=&page=0&size=20`
  2. `GET /request-service/api/v1/material-returns/{returnId}`
  3. `POST /request-service/api/v1/material-returns` (create as `DRAFT` or `RECEIVED`)
  4. `PATCH /request-service/api/v1/material-returns/{returnId}/status?status=APPROVED|CANCELLED`

### G. Audit Logs (`/audit-logs`) → `audit-service` (`:8084`)
- **File:** `src/app/audit-logs/audit-logs.ts`
- **Oracle Table:** `INV_AUDIT_LOG`
- **UI Filters & Columns:**
  - Filters: Smart Date Range (`fromDate`, `toDate` via `<app-smart-date>`), `ACTION_TYPE` (`INSERT`, `UPDATE`, `DELETE`, `APPROVE`, `QR_ISSUE`, `QR_AUDIT`), `TABLE_NAME` (`INV_ITEM_MASTER`, `INV_STOCK_IN_DETAIL`, `INV_STOCK_OUT_DETAIL`, `INV_MATERIAL_REQUESTS`), `USER_ID`
  - Table Columns: `AUDIT_ID`, `ACTION_DATE`, `USER_ID`, `ACTION_TYPE`, `TABLE_NAME`, `RECORD_ID`, `OLD_VALUE` / `NEW_VALUE` JSON diff modal
- **Needed Backend Endpoints:**
  1. `GET /audit-service/api/v1/audit-logs?fromDate=&toDate=&actionType=&tableName=&userId=&page=0&size=20` → `PageResult<AuditLogResponse>`

### H. Dashboard Overview (`/dashboard`) → Aggregated Summary
- **File:** `src/app/dashboard/dashboard.ts`
- **Widgets Currently Empty (`0` / `[]`):**
  1. **KPI Cards:** Total Inventory Value, Total Stock Items, Total Assets, Active Licences
  2. **Inventory Value by Category (Donut):** `[{ name, percent, value }]`
  3. **Top Used Items:** `[{ name, quantity }]`
  4. **Low Stock Items & Notifications Bell & Sidebar Store Queue:** Items where `currentStock <= minStockLevel` + pending approval requests count
  5. **Recent Inventory Updates Table & Recent Activity Feed**

---

## 4. Placeholder Sidebar Items (Not Built Yet)
The following sidebar entries in `src/app/dashboard/dashboard.ts` are currently disabled/unrouted until Phase 2 requirements & DB tables are confirmed:
- `Assets`
- `Licences`
- `Transfers`
- `Reports`
- `Settings`
