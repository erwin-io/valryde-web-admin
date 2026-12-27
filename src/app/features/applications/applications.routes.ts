import { Routes } from '@angular/router';

export const APPLICATION_ROUTES: Routes = [
  {
    path: 'transit-proposals',
    title: 'New route proposals · Valryde Admin',
    loadComponent: () => import('./transit-proposal-list.page').then(m => m.TransitProposalListPage),
  },
  {
    path: 'transit-proposals/:proposalId',
    title: 'Review new route proposal · Valryde Admin',
    loadComponent: () => import('./transit-proposal-review.page').then(m => m.TransitProposalReviewPage),
  },
  {
    path: 'route-changes',
    title: 'Route change requests · Valryde Admin',
    loadComponent: () => import('./route-change-list.page').then(m => m.RouteChangeListPage),
  },
  {
    path: 'route-changes/:requestId',
    title: 'Review route change request · Valryde Admin',
    loadComponent: () => import('./route-change-review.page').then(m => m.RouteChangeReviewPage),
  },
  {
    path: 'vehicles',
    title: 'Vehicle applications · Valryde Admin',
    loadComponent: () => import('./application-list.page').then((m) => m.ApplicationListPage),
  },
  {
    path: 'vehicles/:applicationId',
    title: 'Vehicle application · Valryde Admin',
    loadComponent: () => import('./application-review.page').then((m) => m.ApplicationReviewPage),
  },
  {
    path: 'gps',
    title: 'GPS installations · Valryde Admin',
    loadComponent: () => import('./gps-request-list.page').then((m) => m.GpsRequestListPage),
  },
  {
    path: 'gps/:requestId',
    title: 'GPS installation · Valryde Admin',
    loadComponent: () => import('./gps-request-detail.page').then((m) => m.GpsRequestDetailPage),
  },
];
