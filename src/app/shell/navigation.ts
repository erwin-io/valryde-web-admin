export interface NavItem {
  label: string;
  icon: string;
  route: string;
  /** Related routes outside this item's URL hierarchy. */
  relatedRoutes?: readonly string[];
}

export interface NavGroup {
  /** Business-domain heading; `null` for the ungrouped Dashboard entry. */
  label: string | null;
  items: NavItem[];
}

/**
 * Production navigation lists implemented, contract-backed routes only
 * (docs/ui-ux/NAVIGATION_STRUCTURE.md). Add a group's items as each module lands.
 */
export const NAVIGATION: NavGroup[] = [
  { label: null, items: [{ label: 'Dashboard', icon: 'dashboard', route: '/dashboard' }] },
  { label: 'Tracking Operations', items: [{ label: 'Live tracking map', icon: 'map', route: '/tracking' }, { label: 'Route deviations', icon: 'warning', route: '/tracking/deviations' }] },
  {
    label: 'Transit Network',
    items: [{ label: 'Routes & directions', icon: 'route', route: '/transit/routes', relatedRoutes: ['/transit/directions'] }, { label: 'Geofences', icon: 'fence', route: '/system/geofences' }],
  },
  {
    label: 'Fleet Management',
    items: [
      { label: 'Jeepneys', icon: 'directions_bus', route: '/fleet/jeepneys' },
      { label: 'Fleet groups', icon: 'workspaces', route: '/fleet/groups' },
      { label: 'Operators', icon: 'business', route: '/fleet/operators' },
      { label: 'Drivers', icon: 'badge', route: '/fleet/drivers' },
    ],
  },
  {
    label: 'Applications & Approvals',
    items: [
      { label: 'Vehicle applications', icon: 'assignment', route: '/applications/vehicles' },
      { label: 'Route change requests', icon: 'route', route: '/applications/route-changes' },
      { label: 'New route proposals', icon: 'add_road', route: '/applications/transit-proposals' },
      { label: 'GPS installations', icon: 'satellite_alt', route: '/applications/gps' },
      { label: 'GPS devices', icon: 'gps_fixed', route: '/fleet/gps-devices' },
    ],
  },
  {
    label: 'Identity & Access',
    items: [
      { label: 'Admin accounts', icon: 'admin_panel_settings', route: '/identity/admins' },
      { label: 'Commuter accounts', icon: 'people', route: '/identity/commuters' },
    ],
  },
  {
    label: 'System Administration',
    items: [
      { label: 'Road network data', icon: 'route', route: '/system/road-network' },
      { label: 'Operational snapshot', icon: 'monitor_heart', route: '/system/reports/operations' },
      { label: 'Transit snapshot', icon: 'table_view', route: '/system/reports/transit' },
      { label: 'Tracking reports', icon: 'analytics', route: '/system/reports/tracking' },
    ],
  },
];

/** Select exactly one owning navigation entry, preferring the most specific route. */
export function activeNavigation(url: string): NavItem | undefined {
  const path = url.split(/[?#]/, 1)[0].replace(/;[^/]+/g, '').replace(/\/+$/, '');
  return NAVIGATION.flatMap((group) => group.items)
    .flatMap((item) => [item.route, ...(item.relatedRoutes ?? [])].map((prefix) => ({ item, prefix })))
    .filter(({ prefix }) => path === prefix || path.startsWith(`${prefix}/`))
    .sort((left, right) => right.prefix.length - left.prefix.length)[0]?.item;
}
