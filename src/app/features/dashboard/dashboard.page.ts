import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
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
  icon: string;
  action: string;
}

/**
 * "What needs attention" counts come straight from the Admin application and GPS-setup lists;
 * registry totals and time-stamped tracking counts use separate authorized snapshots.
 */
@Component({
  selector: 'app-dashboard-page',
  imports: [DatePipe, DecimalPipe, MatButtonModule, MatCardModule, MatIconModule, PageHeader, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './dashboard.page.html',
  styleUrl: './dashboard.page.scss',
})
export class DashboardPage {
  private readonly applications = inject(ApplicationsService);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly user = inject(AuthService).user;
  protected readonly taskGroups = NAVIGATION.filter((group) => group.label !== null);
  protected readonly attentionState = signal<'loading' | 'ready' | 'error'>('loading');
  protected readonly attention = signal<AttentionItem[]>([]);


  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  protected readonly registered = signal<CountState>({ kind: 'loading' });
  protected readonly tracking = signal<CountState>({ kind: 'loading' });
  protected readonly metricVisuals: Readonly<Record<string, { icon: string; tone: string }>> = {
    Operators: { icon: 'business', tone: 'info' },
    'Registered jeepneys': { icon: 'directions_bus', tone: 'info' },
    'Transit routes': { icon: 'route', tone: 'info' },
    'Online trackers': { icon: 'check_circle', tone: 'success' },
    'Offline trackers': { icon: 'cloud_off', tone: 'warning' },
    'Unknown tracker status': { icon: 'help_outline', tone: 'neutral' },
    'Current positions': { icon: 'location_on', tone: 'info' },
    'Off-route vehicles': { icon: 'warning_amber', tone: 'error' },
  };
  protected readonly trackerDistribution = computed(() => {
    const snapshot = this.tracking();
    if (snapshot.kind !== 'ready') return [];
    const statuses = snapshot.rows.slice(0, 3);
    const total = statuses.reduce((sum, row) => sum + row.count, 0);
    return total > 0 ? statuses.map((row) => ({
      label: row.label,
      tone: this.metricVisuals[row.label].tone,
      percent: row.count / total * 100,
    })) : [];
  });
  protected readonly pendingTotal = computed(() => this.attention().reduce((sum, item) => sum + item.count, 0));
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
              icon: 'assignment', action: 'Review applications',
              count: apps.filter((a) => a.status === 'PENDING').length,
              route: '/applications/vehicles',
              filter: 'PENDING',
            },
            {
              label: 'GPS requests awaiting approval',
              icon: 'satellite_alt', action: 'Review requests',
              count: requests.filter((r) => r.status === 'PENDING').length,
              route: '/applications/gps',
              filter: 'PENDING',
            },
            {
              label: 'GPS installations to schedule',
              icon: 'event', action: 'Schedule installation',
              count: requests.filter((r) => r.status === 'APPROVED').length,
              route: '/applications/gps',
              filter: 'APPROVED',
            },
            {
              label: 'Installations awaiting completion or verification',
              icon: 'fact_check', action: 'Review installation status',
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
