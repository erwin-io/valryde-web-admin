import { StatusTone } from '../../shared/ui/status-badge';
import { LineStringGeometry, RecordStatus } from './transit.models';

export type PlanKind = 'NORMAL' | 'EVENT';
export type PlanServiceType = 'TWO_WAY' | 'ONE_WAY' | 'CIRCULAR';
export type PlanStatus = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'ARCHIVED' | 'LEGACY';
export type PlanScheduleStatus = 'NONE' | 'SCHEDULED' | 'APPLIED' | 'COMPLETED' | 'CANCELLED' | 'OVERDUE';

export interface OperatingPlanSummary {
  id: string;
  routeId: string;
  name: string;
  kind: PlanKind;
  serviceType: PlanServiceType;
  status: PlanStatus;
  revision: number;
  createdAt: string;
  updatedAt: string;
  effectiveStart: string | null;
  effectiveEnd: string | null;
  scheduleStatus: PlanScheduleStatus;
  lastReconcileError?: string | null;
}

/** Plan-local id edits a draft. directionId is the stable canonical direction slot. */
export interface PlanDirection {
  id: string;
  planId: string;
  directionId: string;
  directionLabel: string;
  originName: string;
  destinationName: string;
  geometry: LineStringGeometry;
  corridorM: number;
  status: RecordStatus;
}

export interface PlanSimilarityMatch {
  disposition: 'error' | 'warning';
  samePlan: boolean;
  candidateDirectionId: string;
  matchedDirectionId: string;
}

export interface OperatingPlan extends OperatingPlanSummary {
  directions: PlanDirection[];
  validation: { canSubmit: boolean; requiredDirectionCount: number; errors: string[]; warnings?: string[]; matches?: PlanSimilarityMatch[] };
}

/** Derived review status only; do not change the persisted direction lifecycle. */
export function invalidOverlapDirectionIds(plan: OperatingPlan | null | undefined): ReadonlySet<string> {
  const matches = plan?.validation.matches;
  return new Set((Array.isArray(matches) ? matches : [])
    .filter(match => match?.samePlan && match.disposition === 'error')
    .flatMap(match => [match.candidateDirectionId, match.matchedDirectionId]));
}

export interface PlanPointers { livePlanId: string | null; defaultPlanId: string | null }
export interface OperatingPlanList extends PlanPointers { plans: OperatingPlanSummary[] }
export interface OperatingPlanResponse extends PlanPointers { plan: OperatingPlan }

export type CreatePlanInput = Pick<OperatingPlanSummary, 'name' | 'kind' | 'serviceType'> & {
  copyFromPlanId?: string;
};
export type PlanPatch = Partial<Pick<OperatingPlanSummary, 'name' | 'serviceType' | 'effectiveStart' | 'effectiveEnd'>>;
export type PlanDirectionCreate = Pick<PlanDirection, 'directionLabel' | 'originName' | 'destinationName' | 'geometry' | 'corridorM'>;
export type PlanDirectionPatch = Partial<PlanDirectionCreate & Pick<PlanDirection, 'status'>>;
export type PlanAction = 'submit' | 'approve' | 'return-to-draft' | 'activate' | 'schedule' | 'cancel-schedule' | 'archive';
export interface PlanActionInput { reason?: string; effectiveStart?: string; effectiveEnd?: string }

export const PLAN_SERVICE_TYPES: Record<PlanServiceType, string> = {
  TWO_WAY: 'Two-way', ONE_WAY: 'One-way', CIRCULAR: 'Circular',
};

export const PLAN_STATUS: Record<PlanStatus, { label: string; tone: StatusTone; icon: string }> = {
  DRAFT: { label: 'Draft', tone: 'neutral', icon: 'edit_note' },
  IN_REVIEW: { label: 'In review', tone: 'warning', icon: 'rate_review' },
  APPROVED: { label: 'Approved', tone: 'success', icon: 'verified' },
  ARCHIVED: { label: 'Archived', tone: 'neutral', icon: 'inventory_2' },
  LEGACY: { label: 'Legacy · requires review', tone: 'warning', icon: 'warning' },
};

export const PLAN_SCHEDULE_STATUS: Record<PlanScheduleStatus, string> = {
  NONE: 'Not scheduled', SCHEDULED: 'Scheduled', APPLIED: 'Applied', COMPLETED: 'Completed',
  CANCELLED: 'Cancelled', OVERDUE: 'Overdue',
};

/** Display the server's timestamps in the operating timezone, not the workstation timezone. */
export function planDate(iso: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
    hourCycle: 'h23',
  }).format(date) : '—';
}

export function toPhilippineDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return '';
  return new Date(date.getTime() + 8 * 60 * 60 * 1000).toISOString().slice(0, 16);
}

export function fromPhilippineDateTimeInput(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(value + ':00+08:00');
  if (!Number.isFinite(date.getTime())) return null;
  const iso = date.toISOString();
  return toPhilippineDateTimeInput(iso) === value ? iso : null;
}
