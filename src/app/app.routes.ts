import { Routes } from '@angular/router';

import { adminGuard } from './core/auth/admin.guard';

export const routes: Routes = [
  {
    path: 'sign-in',
    title: 'Sign in · Valryde Admin',
    loadComponent: () => import('./features/auth/sign-in.page').then((m) => m.SignInPage),
  },
  {
    path: 'access-denied',
    title: 'Access denied · Valryde Admin',
    loadComponent: () =>
      import('./features/auth/access-denied.page').then((m) => m.AccessDeniedPage),
  },
  {
    path: '',
    canActivateChild: [adminGuard],
    loadComponent: () => import('./shell/app-shell').then((m) => m.AppShell),
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
      { path: 'system/road-network', title: 'Road network data · Valryde Admin', loadComponent: () => import('./features/transit/road-network.page').then(m => m.RoadNetworkPage) },
      { path: 'system/reports/tracking', title: 'Tracking reports | Valryde Admin', loadComponent: () => import('./features/reports/tracking-reports.page').then(m => m.TrackingReportsPage) },
      { path: 'tracking/deviations', title: 'Route deviations | Valryde Admin', loadComponent: () => import('./features/deviations/deviation.page').then(m => m.DeviationPage) },
      { path: 'fleet/gps-devices', title: 'GPS devices | Valryde Admin', loadComponent: () => import('./features/gps-inventory/gps-inventory.page').then(m => m.GpsInventoryPage) },
      { path: 'system/geofences', title: 'Geofences | Valryde Admin', loadComponent: () => import('./features/geofences/geofences.page').then(m => m.GeofencesPage) },
      { path: 'tracking', title: 'Live tracking · Valryde Admin', loadComponent: () => import('./features/fleet/live-tracking.page').then(m => m.LiveTrackingPage) },
      {
        path: 'dashboard',
        title: 'Dashboard · Valryde Admin',
        loadComponent: () =>
          import('./features/dashboard/dashboard.page').then((m) => m.DashboardPage),
      },
      {
        path: 'transit',
        loadChildren: () => import('./features/transit/transit.routes').then((m) => m.TRANSIT_ROUTES),
      },
      {
        path: 'fleet/jeepneys',
        title: 'Jeepneys · Valryde Admin',
        loadComponent: () =>
          import('./features/fleet/jeepney-list.page').then((m) => m.JeepneyListPage),
      },
      {
        path: 'fleet/jeepneys/:jeepneyId',
        title: 'Jeepney · Valryde Admin',
        loadComponent: () =>
          import('./features/fleet/jeepney-detail.page').then((m) => m.JeepneyDetailPage),
      },
      {
        path: 'fleet/groups',
        title: 'Fleet groups · Valryde Admin',
        loadComponent: () =>
          import('./features/fleet/group-list.page').then((m) => m.GroupListPage),
      },
      {
        path: 'fleet/groups/:groupId',
        title: 'Fleet group · Valryde Admin',
        loadComponent: () =>
          import('./features/fleet/group-detail.page').then((m) => m.GroupDetailPage),
      },
      {
        path: 'fleet/operators',
        title: 'Operators · Valryde Admin',
        data: { role: 'OPERATOR' },
        loadComponent: () =>
          import('./features/fleet/role-directory.page').then((m) => m.RoleDirectoryPage),
      },
      {
        path: 'fleet/drivers',
        title: 'Drivers · Valryde Admin',
        data: { role: 'DRIVER' },
        loadComponent: () =>
          import('./features/fleet/role-directory.page').then((m) => m.RoleDirectoryPage),
      },
      {
        path: 'applications',
        loadChildren: () =>
          import('./features/applications/applications.routes').then((m) => m.APPLICATION_ROUTES),
      },

        { path: 'identity/admins', title: 'Admin accounts | Valryde Admin', data: { directoryRole: 'ADMIN' }, loadComponent: () => import('./features/identity/user-list.page').then(m => m.UserListPage) },
        { path: 'identity/admins/:userId', title: 'Admin account | Valryde Admin', data: { directoryRole: 'ADMIN' }, loadComponent: () => import('./features/identity/user-detail.page').then(m => m.UserDetailPage) },
        { path: 'identity/commuters', title: 'Commuter accounts | Valryde Admin', data: { directoryRole: 'COMMUTER' }, loadComponent: () => import('./features/identity/user-list.page').then(m => m.UserListPage) },
        { path: 'identity/commuters/:userId', title: 'Commuter account | Valryde Admin', data: { directoryRole: 'COMMUTER' }, loadComponent: () => import('./features/identity/user-detail.page').then(m => m.UserDetailPage) },
      {
        path: 'identity/users',
        title: 'User accounts · Valryde Admin',
        loadComponent: () =>
          import('./features/identity/user-list.page').then((m) => m.UserListPage),
      },
      {
        path: 'identity/users/:userId',
        title: 'User account · Valryde Admin',
        loadComponent: () =>
          import('./features/identity/user-detail.page').then((m) => m.UserDetailPage),
      },
      {
        path: 'system/reports/transit',
        title: 'Transit snapshot · Valryde Admin',
        loadComponent: () =>
          import('./features/reports/transit-snapshot.page').then((m) => m.TransitSnapshotPage),
      },
      {
        path: 'system/reports/operations',
        title: 'Operational snapshot · Valryde Admin',
        loadComponent: () => import('./features/reports/operational-snapshot.page').then(m => m.OperationalSnapshotPage),
      },
    ],
  },
  { path: '**', redirectTo: 'dashboard' },
];
