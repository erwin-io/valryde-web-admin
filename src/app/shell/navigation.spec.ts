import { Routes } from '@angular/router';

import { routes } from '../app.routes';
import { activeNavigation, NAVIGATION } from './navigation';

describe('NAVIGATION', () => {
  const shellRoutes = routes.find((r) => r.path === '')?.children ?? [];

  it('links only to implemented shell routes', async () => {
    for (const item of NAVIGATION.flatMap((g) => g.items)) {
      const direct = shellRoutes.some((r) => `/${r.path}` === item.route);
      const lazy = shellRoutes.find((r) => r.loadChildren && item.route.startsWith(`/${r.path}/`));
      const children = lazy ? ((await (lazy.loadChildren as () => Promise<Routes>)()) ?? []) : [];
      const viaLazy = !!lazy && children.some((c) => `/${lazy.path}/${c.path}` === item.route);
      expect(direct || viaLazy, item.route).toBe(true);
    }
  });

  it('exposes authorized tracking but no out-of-scope modules', () => {
    const labels = NAVIGATION.map((g) => g.label);
    expect(labels).toContain('Tracking Operations');
    expect(NAVIGATION.flatMap((g) => g.items).map((i) => i.route).join()).not.toMatch(
      /booking|payment|revenue|stops/,
    );
  });

  it.each([
    ['/tracking', '/tracking'],
    ['/tracking?status=ACTIVE#map', '/tracking'],
    ['/tracking/deviations', '/tracking/deviations'],
    ['/tracking/deviations?status=OPEN', '/tracking/deviations'],
    ['/transit/routes/new', '/transit/routes'],
    ['/transit/routes/123/directions/new', '/transit/routes'],
    ['/transit/directions/123/edit', '/transit/routes'],
    ['/transit/directions/123/geometry', '/transit/routes'],
    ['/fleet/jeepneys/123', '/fleet/jeepneys'],
    ['/fleet/groups/123', '/fleet/groups'],
    ['/applications/vehicles/123', '/applications/vehicles'],
    ['/applications/gps/123', '/applications/gps'],
    ['/applications/route-changes/123', '/applications/route-changes'],
    ['/identity/admins/123', '/identity/admins'],
    ['/identity/commuters/456', '/identity/commuters'],
    ['/system/reports/tracking', '/system/reports/tracking'],
  ])('selects exactly the owning menu entry for %s', (url, expected) => {
    expect(activeNavigation(url)?.route).toBe(expected);
  });

  it('does not activate partial segment lookalikes', () => {
    expect(activeNavigation('/tracking-other')).toBeUndefined();
    expect(activeNavigation('/fleet/jeepneys-import')).toBeUndefined();
    expect(activeNavigation('/identity/users/123')).toBeUndefined(); // legacy generic deep link is not one of the scoped nav entries
  });
});
