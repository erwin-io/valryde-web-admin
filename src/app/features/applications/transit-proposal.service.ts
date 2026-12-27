import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, map } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import type { TransitProposal, TransitProposalDecision, TransitProposalPage, TransitProposalStatus } from './transit-proposal.models';

@Injectable({ providedIn: 'root' })
export class TransitProposalService {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);

  list(query: { page: number; pageSize: number; status?: TransitProposalStatus }): Observable<TransitProposalPage> {
    let params = new HttpParams().set('page', query.page).set('pageSize', query.pageSize);
    if (query.status) params = params.set('status', query.status);
    return this.http.get<TransitProposalPage>(`${this.api}/transit-route-proposals`, { params });
  }
  detail(id: string): Observable<TransitProposal> {
    return this.http.get<{ proposal: TransitProposal }>(`${this.api}/transit-route-proposals/${encodeURIComponent(id)}`).pipe(map(body => body.proposal));
  }
  review(id: string, decision: TransitProposalDecision, reviewNotes?: string): Observable<TransitProposal> {
    return this.http.patch<{ proposal: TransitProposal }>(
      `${this.api}/admin/transit-route-proposals/${encodeURIComponent(id)}/review`,
      { decision, ...(reviewNotes ? { reviewNotes } : {}) },
    ).pipe(map(body => body.proposal));
  }
}
