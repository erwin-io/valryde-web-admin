import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { forkJoin, map, Subscription, timeout } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { AuthService } from '../../core/auth/auth.service';
import { NAVIGATION } from '../../shell/navigation';
import { PageHeader } from '../../shared/ui/page-header';
import { ApplicationsService } from '../applications/applications.service';


type CountState = { kind: 'loading' | 'denied' | 'unavailable' } | {
  kind: 'ready'; rows: { label: string; count: number }[]; asOf?: string;
};
interface TrackingSnapshot {
  schemaVersion: number; complete: boolean; snapshotAt: string;
  summary: { total: number; online: number; offline: number; unknown: number; current: number; offRoute: number };
}
function failure(error: unknown): 'denied' | 'unavailable' {
  return error instanceof HttpErrorResponse && [401, 403].includes(error.status) ? 'denied' : 'unavailable';
}
function countRows(rows: [string, number][]) {
  return rows.map(([label, count]) => {
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid count');
    return { label, count };
  });
}
interface AttentionItem {
  label: string;
  count: number;
  route: string;
  filter: string;
}

/**
 * "What needs attention" counts come straight from the Admin application and GPS-setup lists;
 * registry totals and time-stamped tracking counts use separate authorized snapshots.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [DatePipe, MatButtonModule, MatIconModule, PageHeader, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header
      title="Dashboard"
      [description]="'Signed in as ' + (user()?.displayName ?? '') + '. Choose an administrative task.'"
    />
    <section aria-labelledby="summary-title">
      <div class="summary-head"><h2 id="summary-title">Operational summary</h2><button mat-stroked-button type="button" (click)="loadSummary()"><mat-icon aria-hidden="true">refresh</mat-icon>Refresh summary</button></div>
      <div class="summary-panels">
        @for (panel of [{title:'Fleet and transit registry', data:registered()}, {title:'Tracking snapshot', data:tracking()}]; track panel.title) {
          <div class="summary-panel">
            <h3>{{ panel.title }}</h3>
            @switch (panel.data.kind) {
              @case ('ready') {
                <dl class="metrics">@for (row of panel.data.rows; track row.label) { <div class="metric"><dt>{{ row.label }}</dt><dd>{{ row.count }}</dd></div> }</dl>
                @if (panel.data.asOf; as time) { <p class="muted">As of {{ time | date:'medium' }}. This is not a live feed.</p> }
              }
              @case ('loading') { <p role="status">Loading counts…</p> }
              @case ('denied') { <p role="alert">This session cannot view these counts.</p> }
              @case ('unavailable') { <p role="alert">Counts are unavailable. Missing data is not zero.</p> }
            }
          </div>
        }
      </div>

      <p class="muted"><a routerLink="/system/reports/operations">View operational reports and readiness.</a> · <a routerLink="/tracking">Open live tracking</a></p>
    </section>
    <section aria-labelledby="attention-title">
      <h2 id="attention-title">Needs attention</h2>
      @switch (attentionState()) {
        @case ('loading') {
          <p class="muted" role="status">Checking pending work…</p>
        }
        @case ('error') {
          <p class="muted" role="alert">
            Pending work could not be loaded.
            <button mat-button type="button" (click)="loadAttention()">Try again</button>
          </p>
        }
        @default {
          <ul class="tasks">
            @for (item of attention(); track item.label) {
              <li>
                <a
                  [routerLink]="item.route"
                  [queryParams]="{ filter: item.filter }"
                  [attr.aria-label]="item.count + ' ' + item.label"
                >
                  <strong class="count">{{ item.count }}</strong>
                  <span>{{ item.label }}</span>
                </a>
              </li>
            }
          </ul>
        }
      }
    </section>
    <section aria-labelledby="tasks-title">
      <h2 id="tasks-title">Administrative shortcuts</h2>
      <ul class="tasks">
        @for (item of tasks; track item.route) {
          <li>
            <a [routerLink]="item.route">
              <mat-icon aria-hidden="true">{{ item.icon }}</mat-icon>
              <span>{{ item.label }}</span>
            </a>
          </li>
        }
      </ul>
    </section>

  `,
  styles: `
    section { margin-block: 1.5rem 2rem; }
    h2 { font: var(--mat-sys-title-medium); margin: 0 0 .75rem; }
    h3 { font: var(--mat-sys-title-small); margin: 0 0 .75rem; }
    .summary-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .5rem; margin-bottom: .75rem; }
    .summary-head h2 { margin: 0; }
    .summary-panels, .tasks, .metrics { display: grid; gap: .75rem; margin: 0; }
    .summary-panels { grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); margin-bottom: .75rem; }
    .tasks { grid-template-columns: repeat(auto-fill, minmax(min(100%, 13rem), 1fr)); list-style: none; padding: 0; }
    .metrics { grid-template-columns: repeat(auto-fit, minmax(min(100%, 8rem), 1fr)); grid-auto-rows: 1fr; }
    .summary-panel, .metric, .tasks a { border: 1px solid var(--vr-border); border-radius: .5rem; background: var(--vr-surface); }
    .summary-panel { padding: 1rem; min-width: 0; }
    .metric { padding: .75rem; display: flex; flex-direction: column-reverse; justify-content: center; gap: .25rem; }
    .metric dt { color: var(--vr-text-secondary); font: var(--mat-sys-label-medium); }
    .metric dd, .count { color: var(--mat-sys-primary); font: var(--mat-sys-headline-small); font-variant-numeric: tabular-nums; margin: 0; }
    .tasks a { display: flex; align-items: center; gap: .75rem; height: 100%; min-height: 3.5rem; padding: .65rem .85rem; color: var(--vr-text); text-decoration: none; box-sizing: border-box; }
    .tasks a:hover, .tasks a:focus-visible { border-color: var(--mat-sys-primary); }
    .tasks mat-icon { color: var(--mat-sys-primary); flex-shrink: 0; }
    .muted { color: var(--vr-text-secondary); max-width: 72ch; margin: .5rem 0 0; }
  `,
})
export class DashboardPage {
  private readonly applications = inject(ApplicationsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly user = inject(AuthService).user;
  protected readonly tasks = NAVIGATION.flatMap((group) => group.items).filter(
    (item) => item.route !== '/dashboard',
  );
  protected readonly attentionState = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly attention = signal<AttentionItem[]>([]);


  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  protected readonly registered = signal<CountState>({ kind: 'loading' });
  protected readonly tracking = signal<CountState>({ kind: 'loading' });
  private summaryRequests = new Subscription();

  protected loadSummary(): void {
    this.summaryRequests.unsubscribe();
    this.summaryRequests = new Subscription();
    if (!this.user()?.roles.includes('ADMIN')) {
      this.registered.set({ kind: 'denied' });
      this.tracking.set({ kind: 'denied' });
      return;
    }
    this.registered.set({ kind: 'loading' });
    this.tracking.set({ kind: 'loading' });
    const register = forkJoin({
      operators: this.http.get<{ pagination: { total: number } }>(this.api + '/operators', { params: { page: 1, pageSize: 1 } }),
      jeepneys: this.http.get<{ jeepneys: unknown[] }>(this.api + '/jeepneys'),
      routes: this.http.get<{ routes: unknown[] }>(this.api + '/admin/transit-routes'),
    }).pipe(timeout(8000), map(({ operators, jeepneys, routes }) => countRows([
      ['Operators', operators.pagination.total], ['Registered jeepneys', jeepneys.jeepneys.length], ['Transit routes', routes.routes.length],
    ])));
    this.summaryRequests.add(register.subscribe({
      next: rows => this.registered.set({ kind: 'ready', rows }),
      error: e => this.registered.set({ kind: failure(e) }),
    }));
    this.summaryRequests.add(this.http.get<TrackingSnapshot>(this.api + '/admin/tracking/vehicles').pipe(
      timeout(8000), map(snapshot => {
        if (snapshot.schemaVersion !== 1 || snapshot.complete !== true || !Number.isFinite(Date.parse(snapshot.snapshotAt))) {
          throw new Error('Invalid tracking snapshot');
        }
        const s = snapshot.summary;
        const rows = countRows([
          ['Online trackers', s.online], ['Offline trackers', s.offline], ['Unknown tracker status', s.unknown],
          ['Current positions', s.current], ['Off-route vehicles', s.offRoute],
        ]);
        if (s.total !== s.online + s.offline + s.unknown || s.current > s.total || s.offRoute > s.current) {
          throw new Error('Inconsistent tracking summary');
        }
        return { kind: 'ready' as const, rows, asOf: snapshot.snapshotAt };
      }),
    ).subscribe({
      next: state => this.tracking.set(state),
      error: e => this.tracking.set({ kind: failure(e) }),
    }));
  }
  constructor() {
    this.loadAttention();
    effect(() => this.loadSummary());
    this.destroyRef.onDestroy(() => this.summaryRequests.unsubscribe());
  }

  protected loadAttention(): void {
    this.attentionState.set('loading');
    forkJoin([this.applications.listApplications(), this.applications.listGpsRequests()])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ([apps, requests]) => {
          this.attention.set([
            {
              label: 'Vehicle applications awaiting review',
              count: apps.filter((a) => a.status === 'PENDING').length,
              route: '/applications/vehicles',
              filter: 'PENDING',
            },
            {
              label: 'GPS requests awaiting approval',
              count: requests.filter((r) => r.status === 'PENDING').length,
              route: '/applications/gps',
              filter: 'PENDING',
            },
            {
              label: 'GPS installations to schedule',
              count: requests.filter((r) => r.status === 'APPROVED').length,
              route: '/applications/gps',
              filter: 'APPROVED',
            },
            {
              label: 'Installations awaiting completion or verification',
              count: requests.filter(
                (r) => r.status === 'SCHEDULED' || (r.status === 'INSTALLED' && r.verificationStatus !== 'VERIFIED'),
              ).length,
              route: '/applications/gps',
              filter: 'ACTION',
            },
          ]);
          this.attentionState.set('ready');
        },
        error: () => this.attentionState.set('error'),
      });
  }
}
