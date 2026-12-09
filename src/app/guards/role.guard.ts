import { inject } from '@angular/core';
import { ActivatedRouteSnapshot, CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const roleGuard: CanActivateFn = (route: ActivatedRouteSnapshot) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const session = auth.session();

  if (!session) {
    return router.createUrlTree(['/login']);
  }

  const requiredRoles = (route.data?.['roles'] as string[] | undefined) ?? [];
  if (requiredRoles.length > 0 && !auth.hasAnyRole(...requiredRoles)) {
    return router.createUrlTree(['/dashboard']);
  }

  // Child view guards for Material Requests & Returns
  const view = route.paramMap.get('view');
  if (route.routeConfig?.path === 'material-requests/:view' && view === 'approvals' && !auth.canReviewApprovals()) {
    return router.createUrlTree(['/material-requests/list']);
  }
  if (route.routeConfig?.path === 'material-returns/:view' && view === 'inspect' && !auth.canReviewReturns()) {
    return router.createUrlTree(['/material-returns/list']);
  }

  return true;
};
