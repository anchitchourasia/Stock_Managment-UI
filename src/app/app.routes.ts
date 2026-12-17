import { Routes } from '@angular/router';
import { Login } from './login/login';
import { Dashboard } from './dashboard/dashboard';
import { StockIn } from './stock-in/stock-in';
import { StockOut } from './stock-out/stock-out';
import { MaterialRequests } from './material-requests/material-requests';
import { roleGuard } from './guards/role.guard';

export const routes: Routes = [
  { path: '', redirectTo: 'login', pathMatch: 'full' },
  { path: 'login', component: Login },
  {
    path: '',
    component: Dashboard,
    children: [
      { path: 'dashboard', children: [] },
      {
        path: 'inventory',
        loadComponent: () => import('./item-master/item-master').then((m) => m.ItemMaster),
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'APPROVER', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR'] }
      },
      {
        path: 'stock-in',
        component: StockIn,
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'] }
      },
      {
        path: 'stock-in/records',
        component: StockIn,
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'ITEMRECEIVER', 'STOREKEEPER'], view: 'records' }
      },
      {
        path: 'stock-out',
        component: StockOut,
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'] }
      },
      {
        path: 'stock-out/records',
        component: StockOut,
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'ITEMISSUER', 'STOREKEEPER'], view: 'records' }
      },
      { path: 'material-requests', redirectTo: 'material-requests/list', pathMatch: 'full' },
      { path: 'material-requests/:view', component: MaterialRequests, canActivate: [roleGuard] },
      { path: 'material-returns', redirectTo: 'material-returns/list', pathMatch: 'full' },
      {
        path: 'material-returns/:view',
        loadComponent: () => import('./material-returns/material-returns').then((m) => m.MaterialReturns),
        canActivate: [roleGuard]
      },
      {
        path: 'audit-logs',
        loadComponent: () => import('./audit-logs/audit-logs').then((m) => m.AuditLogs),
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'APPROVER', 'AUDITOR'] }
      },
      {
        path: 'reports',
        loadComponent: () => import('./reports/reports').then((m) => m.Reports),
        canActivate: [roleGuard],
        data: { roles: ['ADMIN', 'ITEMISSUER', 'ITEMRECEIVER', 'STOREKEEPER', 'AUDITOR', 'REQUESTER'] }
      }
    ]
  }
];
