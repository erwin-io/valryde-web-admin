import type { RouteChangeStatus, RouteChangeDecision } from './route-change.models';
export type TransitProposalStatus = RouteChangeStatus;
export type TransitProposalDecision = RouteChangeDecision;
export interface TransitProposal {
  id: string;
  operatorId: string;
  operatorName: string;
  submittedByUserId: string;
  submittedByName: string;
  proposedRouteCode: string | null;
  publicName: string;
  originName: string;
  destinationName: string;
  reason: string;
  status: TransitProposalStatus;
  reviewNotes: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface TransitProposalPage {
  proposals: TransitProposal[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}
