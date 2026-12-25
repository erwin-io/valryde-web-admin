import { direction, transitRoute } from '../../../testing/fixtures';
import { OperatingPlan, OperatingPlanList, OperatingPlanResponse, PlanDirection } from './operating-plan.models';
import { RouteDirection } from './transit.models';

export const PLAN_ID = 'plan-1';
export const PLAN_ROUTE_ID = transitRoute().id;
export const PLAN_URL = `/api/admin/transit-routes/${PLAN_ROUTE_ID}/plans`;

export function planDirection(canonical: RouteDirection = direction(), overrides: Partial<PlanDirection> = {}): PlanDirection {
  return {
    id: `plan-${canonical.id}`, planId: PLAN_ID, directionId: canonical.id,
    directionLabel: canonical.directionLabel, originName: canonical.originName, destinationName: canonical.destinationName,
    geometry: canonical.geometry, corridorM: canonical.corridorM, status: canonical.status,
    ...overrides,
  };
}

export function operatingPlan(overrides: Partial<OperatingPlan> = {}): OperatingPlan {
  const directions = overrides.directions ?? [planDirection()];
  return {
    id: PLAN_ID, routeId: PLAN_ROUTE_ID, name: 'Event draft', kind: 'EVENT', serviceType: 'ONE_WAY',
    revision: 1, status: 'DRAFT', scheduleStatus: 'NONE', effectiveStart: null, effectiveEnd: null,
    createdAt: '2026-12-24T00:00:00Z', updatedAt: '2026-12-24T00:00:00Z', directions,
    validation: { canSubmit: directions.some(d => d.status === 'ACTIVE'), requiredDirectionCount: 1, errors: [] },
    ...overrides,
  };
}

export function planResponse(overrides: Partial<OperatingPlan> = {}): OperatingPlanResponse {
  return { plan: operatingPlan(overrides), livePlanId: null, defaultPlanId: PLAN_ID };
}

export function planCatalogue(overrides: Partial<OperatingPlan> = {}): OperatingPlanList {
  return { plans: [operatingPlan(overrides)], livePlanId: null, defaultPlanId: PLAN_ID };
}
