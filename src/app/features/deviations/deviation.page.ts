import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { firstValueFrom, fromEvent, takeUntil, timeout } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { AuthService } from '../../core/auth/auth.service';
import { TrackingRealtime } from '../../core/tracking-realtime';
import { PageHeader } from '../../shared/ui/page-header';
import { ComplianceEvent, DeviationVehicle, EventQuery, eventRange, isCurrent, localDateTime, PAGE_SIZE, validId } from './deviation.model';
import { DeviationService } from './deviation.service';

type State = 'loading' | 'ready' | 'denied' | 'unavailable' | 'too-large';
const stateFor = (err: unknown): State => err instanceof HttpErrorResponse
  ? [401, 403].includes(err.status) ? 'denied' : err.status === 422 ? 'too-large' : 'unavailable' : 'unavailable';

@Component({
  selector: 'app-deviation-page',
  imports: [PageHeader, DatePipe, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './deviation.page.html',
  styleUrl: './deviation.page.scss',
})
export class DeviationPage {
  private readonly api = inject(API_BASE_URL);
  private readonly auth = inject(AuthService);
  private readonly service = inject(DeviationService);
  private readonly destroy = inject(DestroyRef);
  private readonly rows = signal<DeviationVehicle[]>([]);
  private readonly clock = signal(Date.now());
  private readonly snapshotAt = signal(0);
  private readonly scope = signal({ operatorId: '', directionId: '' });
  private readonly historyQuery = signal<EventQuery>({
    ...eventRange(localDateTime(new Date(Date.now() - 86400000)), localDateTime(new Date(Date.now() + 60_000)))!,
    operatorId: '', directionId: '', jeepneyId: '', offset: 0,
  });
  protected readonly liveState = signal<State>('loading');
  protected readonly eventState = signal<State>('loading');
  protected readonly events = signal<ComplianceEvent[]>([]);
  protected readonly nextOffset = signal<number | null>(null);
  protected readonly offset = computed(() => this.historyQuery().offset);
  protected readonly error = signal('');
  protected readonly operator = signal('');
  protected readonly direction = signal('');
  protected readonly jeepney = signal('');
  protected readonly plate = signal('');
  protected readonly from = signal(localDateTime(new Date(Date.now() - 86400000)));
  protected readonly to = signal(localDateTime(new Date(Date.now() + 60_000)));
  protected readonly currentRows = computed(() => this.filteredRows().filter(row =>
    isCurrent(row, this.snapshotAt(), this.clock()) && row.routeCompliance === 'OFF_ROUTE'));
  protected readonly unknownCount = computed(() => this.filteredRows().filter(row =>
    !isCurrent(row, this.snapshotAt(), this.clock())).length);
  protected readonly onRouteCount = computed(() => this.filteredRows().filter(row =>
    isCurrent(row, this.snapshotAt(), this.clock()) && row.routeCompliance === 'ON_ROUTE').length);
  protected readonly labelFor = computed(() => new Map(this.rows().map(row => [row.jeepneyId, row.plateNo])));
  private readonly filteredRows = computed(() => this.rows().filter(row => row.plateNo.toLowerCase().includes(this.plate().trim().toLowerCase())));
  private readonly refreshHistory = signal(0);
  private readonly denied = signal(false);

  constructor() {
    const realtime = new TrackingRealtime({
      apiBase: this.api, pageUrl: window.location.href, token: () => this.auth.token(),
      reconcile: async (_reason, abort) => {
        const token = this.auth.token();
        const scope = this.scope();
        if (!token || abort.aborted || this.denied()) return;
        try {
          const result = await firstValueFrom(this.service.vehicles(scope.operatorId, scope.directionId)
            .pipe(timeout(12000), takeUntil(fromEvent(abort, 'abort'))));
          if (abort.aborted || token !== this.auth.token() || scope !== this.scope() || this.denied()) return;
          this.rows.set(result.vehicles);
          this.snapshotAt.set(Date.parse(result.snapshotAt));
          this.clock.set(Date.now());
          this.liveState.set('ready');
        } catch (err) {
          if (abort.aborted || token !== this.auth.token() || scope !== this.scope()) return;
          const state = stateFor(err);
          this.rows.set([]);
          this.liveState.set(state);
          if (state === 'denied') this.deny();
        }
      },
    });
    effect(onCleanup => {
      const token = this.auth.token();
      this.scope();
      this.rows.set([]);
      this.snapshotAt.set(0);
      if (token && !this.denied()) { this.liveState.set('loading'); realtime.start(); }
      else this.deny();
      onCleanup(() => realtime.stop());
    });
    // Reset a denial only for a changed session token. Both panels fail closed together.
    effect(() => {
      const token = this.auth.token();
      if (token) this.denied.set(false);
    });
    effect(onCleanup => {
      const token = this.auth.token();
      const query = this.historyQuery();
      this.refreshHistory();
      this.events.set([]);
      this.nextOffset.set(null);
      if (!token || this.denied()) { this.eventState.set('denied'); return; }
      this.eventState.set('loading');
      const sub = this.service.events(query).pipe(timeout(12000)).subscribe({
        next: page => {
          if (token !== this.auth.token() || this.denied() || query !== this.historyQuery()) return;
          this.events.set(page.events); this.nextOffset.set(page.nextOffset); this.eventState.set('ready');
        },
        error: err => {
          if (token !== this.auth.token() || query !== this.historyQuery()) return;
          const state = stateFor(err);
          this.eventState.set(state);
          if (state === 'denied') this.deny();
        },
      });
      onCleanup(() => sub.unsubscribe());
    });
    const tick = setInterval(() => this.clock.set(Date.now()), 500);
    this.destroy.onDestroy(() => { clearInterval(tick); realtime.stop(); });
  }

  protected apply() {
    const range = eventRange(this.from(), this.to());
    const operatorId = this.operator().trim(), directionId = this.direction().trim(), jeepneyId = this.jeepney().trim();
    if (!range || ![operatorId, directionId, jeepneyId].every(validId)) {
      this.error.set('Enter valid optional UUIDs and an ordered date range of at most 30 days.');
      return;
    }
    this.error.set('');
    this.scope.set({ operatorId, directionId });
    this.historyQuery.set({ ...range, operatorId, directionId, jeepneyId, offset: 0 });
  }
  protected page(next: number) { this.historyQuery.update(query => ({ ...query, offset: Math.max(0, next) })); }
  protected previous() { this.page(this.offset() - PAGE_SIZE); }
  protected reload() { this.refreshHistory.update(n => n + 1); }
  private deny() {
    this.denied.set(true);
    this.rows.set([]); this.events.set([]); this.nextOffset.set(null);
    this.liveState.set('denied'); this.eventState.set('denied');
  }
}
