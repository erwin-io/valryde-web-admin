import { FormsModule } from '@angular/forms';
import { LocalDateTimePicker } from '../../shared/ui/local-date-time-picker';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatTableModule } from '@angular/material/table';
import { FilterPanel } from '../../shared/ui/filter-panel';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { mergeOptions, trackingLabel, TrackingOption, TrackingOptions } from '../fleet/tracking-options';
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
  imports: [FormsModule, LocalDateTimePicker, PageHeader, DatePipe, DecimalPipe, FilterPanel, TableEmpty, TableFrame, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatIconModule, MatPaginatorModule, MatTableModule],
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
  private readonly scope = signal({ operatorId: '', routeId: '', directionId: '' });
  private readonly historyQuery = signal<EventQuery>({
    ...eventRange(localDateTime(new Date(Date.now() - 86400000)), localDateTime(new Date(Date.now() + 60_000)))!,
    operatorId: '', routeId: '', directionId: '', jeepneyId: '', offset: 0,
  });
  protected readonly liveState = signal<State>('loading');
  protected readonly eventState = signal<State>('loading');
  protected readonly events = signal<ComplianceEvent[]>([]);
  protected readonly nextOffset = signal<number | null>(null);
  protected readonly offset = computed(() => this.historyQuery().offset);
  protected readonly error = signal('');
  protected readonly operator = signal('');
  protected readonly route = signal('');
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
  private readonly lookup = inject(TrackingOptions);
  private readonly namedOperators = signal<TrackingOption[]>([]);
  private readonly namedRoutes = signal<TrackingOption[]>([]);
  private readonly namedDirections = signal<TrackingOption[]>([]);
  private readonly namedJeepneys = signal<TrackingOption[]>([]);
  protected readonly operators = computed(() => mergeOptions(this.namedOperators(), [...this.rows().map(row => row.operatorId), this.operator()]));
  protected readonly routes = computed(() => mergeOptions(this.namedRoutes(), [...this.rows().map(row => row.routeId), ...this.events().map(event => event.routeId), this.route()]));
  protected readonly directions = computed(() => mergeOptions(this.namedDirections(), [...this.rows().map(row => row.directionId), this.direction()]));
  protected readonly jeepneys = computed(() => mergeOptions([...this.namedJeepneys(), ...this.rows().map(row => ({
    id: row.jeepneyId, label: row.plateNo,
  }))], [this.jeepney()]));
  protected readonly label = trackingLabel;
  protected readonly currentColumns = ['plate', 'route', 'direction', 'distance', 'fix'];
  protected readonly historyColumns = ['time', 'vehicle', 'route', 'direction', 'event', 'distance', 'corridor'];
  protected readonly pageSize = signal(25);
  private readonly currentPage = signal(0);
  protected readonly currentPageIndex = computed(() => Math.min(this.currentPage(), Math.max(0, Math.ceil(this.currentRows().length / this.pageSize()) - 1)));
  protected readonly currentPageRows = computed(() => this.currentRows().slice(this.currentPageIndex() * this.pageSize(), (this.currentPageIndex() + 1) * this.pageSize()));
  protected readonly activeFilters = computed(() => [
    this.operator() && 'Operator: ' + trackingLabel(this.operators(), this.operator()),
    this.route() && 'Route: ' + trackingLabel(this.routes(), this.route()),
    this.direction() && 'Direction: ' + trackingLabel(this.directions(), this.direction()),
    this.jeepney() && 'Vehicle: ' + trackingLabel(this.jeepneys(), this.jeepney()),
  ].filter(Boolean));
  protected readonly currentFiltered = computed(() => !!(this.scope().operatorId || this.scope().routeId || this.scope().directionId || this.plate().trim()));
  protected currentPageChange(event: PageEvent) { this.pageSize.set(event.pageSize); this.currentPage.set(event.pageIndex); }
  protected search(value: string) { this.plate.set(value); this.currentPage.set(0); }
  protected resetFilters() { this.operator.set(''); this.route.set(''); this.direction.set(''); this.jeepney.set(''); this.apply(); }
  private readonly filteredRows = computed(() => this.rows().filter(row => row.plateNo.toLowerCase().includes(this.plate().trim().toLowerCase())));
  private readonly refreshHistory = signal(0);
  private readonly denied = signal(false);

  constructor() {
    effect(onCleanup => {
      const token = this.auth.token();
      this.namedOperators.set([]); this.namedRoutes.set([]); this.namedDirections.set([]); this.namedJeepneys.set([]);
      if (!token) return;
      const operator = this.lookup.operators().subscribe(options => this.namedOperators.set(options));
      const network = this.lookup.network().subscribe(options => { this.namedRoutes.set(options.routes); this.namedDirections.set(options.directions); });
      const jeepney = this.lookup.jeepneys().subscribe(options => this.namedJeepneys.set(options));
      onCleanup(() => { operator.unsubscribe(); network.unsubscribe(); jeepney.unsubscribe(); });
    });
    const realtime = new TrackingRealtime({
      apiBase: this.api, pageUrl: window.location.href, token: () => this.auth.token(),
      reconcile: async (_reason, abort) => {
        const token = this.auth.token();
        const scope = this.scope();
        if (!token || abort.aborted || this.denied()) return;
        try {
          const result = await firstValueFrom(this.service.vehicles(scope.operatorId, scope.routeId, scope.directionId)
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
    const operatorId = this.operator().trim(), routeId = this.route().trim(), directionId = this.direction().trim(), jeepneyId = this.jeepney().trim();
    if (!range || ![operatorId, routeId, directionId, jeepneyId].every(validId)) {
      this.error.set('Enter valid optional UUIDs and an ordered date range of at most 30 days.');
      return;
    }
    this.error.set('');
    this.scope.set({ operatorId, routeId, directionId });
    this.historyQuery.set({ ...range, operatorId, routeId, directionId, jeepneyId, offset: 0 });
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
