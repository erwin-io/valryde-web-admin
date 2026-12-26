import type { StatusTone } from '../../shared/ui/status-badge';

export type RouteChangeStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'WITHDRAWN';
export type RouteChangeDecision = 'APPROVED' | 'REJECTED';

export interface RouteChangeRequest {
  id: string;
  operatorId: string;
  submittedByUserId: string;
  submittedByName: string;
  jeepneyId: string | null;
  groupId: string | null;
  currentAssignmentId: string;
  currentRouteId: string;
  routeId: string;
  reason: string | null;
  status: RouteChangeStatus;
  reviewNotes: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  approvedAssignmentId: string | null;
  createdAt: string;
  updatedAt: string;
  currentRouteCode: string;
  routeCode: string;
  jeepneyPlateNo: string | null;
  groupName: string | null;
  operatorName: string;
}

export interface RouteChangePage {
  requests: RouteChangeRequest[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export const ROUTE_CHANGE_STATUS: Record<RouteChangeStatus, { label: string; icon: string; tone: StatusTone }> = {
  PENDING: { label: 'Pending review', icon: 'pending_actions', tone: 'warning' },
  APPROVED: { label: 'Approved', icon: 'check_circle', tone: 'success' },
  REJECTED: { label: 'Rejected', icon: 'cancel', tone: 'error' },
  WITHDRAWN: { label: 'Withdrawn', icon: 'undo', tone: 'neutral' },
};
export function routeRequestTarget(request: RouteChangeRequest): string {
  return request.jeepneyId ? request.jeepneyPlateNo || 'Jeepney' : request.groupName || 'Fleet group';
}
