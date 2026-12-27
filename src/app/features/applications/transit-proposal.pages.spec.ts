import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { apiError } from '../../../testing/fixtures';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { TransitProposalListPage } from './transit-proposal-list.page';
import type { TransitProposal } from './transit-proposal.models';
import { TransitProposalReviewPage } from './transit-proposal-review.page';

const ID = '10000000-0000-4000-8000-000000000001';
const BASE = '/api/transit-route-proposals';
const REVIEW = '/api/admin/transit-route-proposals/' + ID + '/review';
const now = '2026-12-28T00:00:00.000Z';
const pending: TransitProposal = {
  id: ID, operatorId: 'op-1', operatorName: 'Operator', submittedByUserId: 'user-1', submittedByName: 'Alice',
  proposedRouteCode: '06Z', publicName: 'New service', originName: 'North', destinationName: 'South', reason: 'More connections',
  status: 'PENDING', reviewNotes: null, reviewedByUserId: null, reviewedAt: null, createdAt: now, updatedAt: now,
};

describe('Admin new route proposals', () => {
  let http: HttpTestingController;
  let confirmation: boolean;
  let dialogOpen: ReturnType<typeof vi.fn>;
  function create<T>(component: Type<T>): ComponentFixture<T> {
    confirmation = true;
    dialogOpen = vi.fn(() => ({afterClosed: () => of(confirmation)}));
    TestBed.configureTestingModule({
      imports: [component],
      providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting(),
        {provide: MatDialog,useValue:{open:dialogOpen}},
        {provide: MutationProgress,useValue:{run:(action:()=>unknown)=>action()}}],
    }).overrideComponent(component,{add:{providers:[{provide:MatDialog,useValue:{open:dialogOpen}}]}});
    http = TestBed.inject(HttpTestingController);
    return TestBed.createComponent(component);
  }
  afterEach(() => http.verify());
  const root = (f: ComponentFixture<unknown>) => f.nativeElement as HTMLElement;
  const text = (f: ComponentFixture<unknown>) => root(f).textContent ?? '';
  const button = (f: ComponentFixture<unknown>, name: string) =>
    [...root(f).querySelectorAll('button')].find(b=>b.textContent?.trim()===name)!;
  const fill = (f: ComponentFixture<unknown>, value: string) => {
    const notes = root(f).querySelector('textarea')!;
    notes.value=value; notes.dispatchEvent(new Event('input',{bubbles:true})); f.detectChanges();
  };
  async function reviewPage(proposal=pending) {
    const f = create(TransitProposalReviewPage);
    f.componentRef.setInput('proposalId',ID);
    await f.whenStable();
    http.expectOne(BASE+'/'+ID).flush({proposal});
    await f.whenStable(); return f;
  }

  it('renders a bounded pending list, endpoints and requester and links to the dedicated review', async () => {
    const f=create(TransitProposalListPage); await f.whenStable();
    const query=http.expectOne(r=>r.url===BASE);
    expect(query.request.params.get('status')).toBe('PENDING');
    expect(query.request.params.get('pageSize')).toBe('20');
    query.flush({proposals:[pending],pagination:{page:1,pageSize:20,total:1,totalPages:1}});
    await f.whenStable();
    expect(text(f)).toContain('06Z · New service');
    expect(text(f)).toContain('North → South');
    expect(text(f)).toContain('Alice');
    expect(root(f).querySelector('tr.mat-mdc-row a')?.getAttribute('href')).toContain('/applications/transit-proposals/'+ID);
  });
  it('approves via dedicated proposal endpoint only, requires confirmation, and links to separate draft editor afterward', async () => {
    const f=await reviewPage();
    expect(text(f)).toContain('More connections');
    expect(text(f)).toContain('all existing vehicle assignments remain unchanged');
    expect(text(f)).not.toContain('Create official route draft');
    confirmation=false; button(f,'Approve proposal').click();
    await vi.waitFor(()=>{f.detectChanges();expect(button(f,'Approve proposal').disabled).toBe(false);});
    http.expectNone(REVIEW);
    confirmation=true; button(f,'Approve proposal').click();
    await vi.waitFor(()=>expect(dialogOpen).toHaveBeenCalledTimes(2)); await Promise.resolve();
    const mutation=http.expectOne(REVIEW);
    expect(mutation.request.method).toBe('PATCH');
    expect(mutation.request.body).toEqual({decision:'APPROVED'});
    mutation.flush({proposal:{...pending,status:'APPROVED',reviewedAt:now}});
    await vi.waitFor(()=>{f.detectChanges();expect(text(f)).toContain('Approved for planning');});
    expect([...root(f).querySelectorAll('a')].find(a=>a.textContent?.trim()==='Create official route draft')?.getAttribute('href')).toBe('/transit/routes/new');
    expect(button(f,'Approve proposal')).toBeUndefined();
    http.expectNone('/api/admin/transit-routes');
  });
  it('requires rejection notes and shows final rejection, without touching canonical routes', async () => {
    const f=await reviewPage();
    button(f,'Reject proposal').click(); f.detectChanges();
    expect(text(f)).toContain('Enter a reason for rejection'); expect(dialogOpen).not.toHaveBeenCalled();
    fill(f,'  Service already covered  '); button(f,'Reject proposal').click(); await Promise.resolve();
    const mutation=http.expectOne(REVIEW); expect(mutation.request.body).toEqual({decision:'REJECTED',reviewNotes:'Service already covered'});
    mutation.flush({proposal:{...pending,status:'REJECTED',reviewNotes:'Service already covered',reviewedAt:now}});
    await vi.waitFor(()=>{f.detectChanges();expect(text(f)).toContain('rejected without changing any official route or assignment');});
    expect(text(f)).toContain('Service already covered');
    expect(text(f)).not.toContain('Create official route draft');
  });
  it('blocks repeated review until a fresh read after a conflict and denies unavailable records', async () => {
    const f=await reviewPage(); button(f,'Approve proposal').click(); await Promise.resolve();
    http.expectOne(REVIEW).flush(apiError('CONFLICT','Already reviewed'),{status:409,statusText:'Conflict'});
    await vi.waitFor(()=>{f.detectChanges();expect(text(f)).toContain('Refresh the proposal');expect(button(f,'Approve proposal').disabled).toBe(true);});
    button(f,'Refresh').click();
    http.expectOne(BASE+'/'+ID).flush({proposal:{...pending,status:'WITHDRAWN'}});
    await f.whenStable(); expect(text(f)).toContain('cannot be reviewed'); expect(button(f,'Approve proposal')).toBeUndefined();
  });
});
