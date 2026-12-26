import { FormsModule } from '@angular/forms';
import { LocalDateTimePicker } from '../../shared/ui/local-date-time-picker';
import { DatePipe, DecimalPipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { TableFrame, TableEmpty } from '../../shared/ui/table-frame';
import { Subscription, timeout } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { CsvExportService } from '../../shared/reports/csv-export';
import { PageHeader } from '../../shared/ui/page-header';
import { FleetService } from '../fleet/fleet.service';
import { ComplianceEvent, localDateTime } from '../deviations/deviation.model';
import { ComponentHealth, ComponentStatus, PositionRow, ReportQuery, reportQuery, REPORT_PAGE_SIZE, TrackingReportsService } from './tracking-reports.service';

type State = 'idle' | 'loading' | 'ready' | 'denied' | 'unavailable';
@Component({
  selector: 'app-tracking-reports-page',
  imports: [FormsModule, LocalDateTimePicker, PageHeader, DatePipe, DecimalPipe, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatIconModule, MatTableModule, TableFrame, TableEmpty],
  templateUrl: './tracking-reports.page.html',
  styleUrl: './tracking-reports.page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TrackingReportsPage {
  private readonly auth = inject(AuthService);
  private readonly service = inject(TrackingReportsService);
  private readonly fleet = inject(FleetService);
  private readonly csv = inject(CsvExportService);
  private readonly destroy = inject(DestroyRef);
  private healthRequest?: Subscription;
  private reportRequest?: Subscription;
  private fleetRequest?: Subscription;
  private activeToken: string | null = null;
  private blocked = false;
  protected readonly health = signal<ComponentHealth | null>(null);
  protected readonly healthState = signal<State>('idle');
  protected readonly reportState = signal<State>('idle');
  protected readonly fleetState = signal<State>('idle');
  protected readonly vehicles = signal<{ id: string; plateNo: string }[]>([]);
  protected readonly positions = signal<PositionRow[]>([]);
  protected readonly events = signal<ComplianceEvent[]>([]);
  protected readonly query = signal<ReportQuery | null>(null);
  protected readonly nextOffset = signal<number | null>(null);
  protected readonly kind = signal<ReportQuery['kind']>('positions');
  protected readonly jeepney = signal('');
  protected readonly from = signal(localDateTime(new Date(Date.now() - 3600000)));
  protected readonly to = signal(localDateTime(new Date(Date.now() + 60000)));
  protected readonly inputError = signal('');
  protected readonly positionColumns = ['time', 'latitude', 'longitude', 'speed', 'heading'];
  protected readonly eventColumns = ['time', 'vehicle', 'route', 'direction', 'event', 'distance', 'corridor'];
  protected plate(id: string) { return this.vehicles().find(vehicle => vehicle.id === id)?.plateNo ?? id; }

  constructor() {
    effect(() => {
      this.activeToken = this.auth.token();
      this.blocked = !this.activeToken;
      this.clear();
      if (this.blocked) { this.healthState.set('denied'); this.reportState.set('denied'); this.fleetState.set('denied'); }
      else { this.reloadHealth(); this.loadFleet(); }
    });
    this.destroy.onDestroy(() => this.clear());
  }
  private clear() {
    this.healthRequest?.unsubscribe(); this.reportRequest?.unsubscribe(); this.fleetRequest?.unsubscribe();
    this.health.set(null); this.positions.set([]); this.events.set([]); this.vehicles.set([]);
    this.query.set(null); this.nextOffset.set(null); this.jeepney.set('');
    this.healthState.set('idle'); this.reportState.set('idle'); this.fleetState.set('idle');
  }
  private authorized(token: string | null) { return !this.blocked && !!token && token === this.auth.token(); }
  private failure(err: unknown): State {
    if (err instanceof HttpErrorResponse && (err.status === 401 || err.status === 403)) {
      this.blocked = true; this.clear();
      this.healthState.set('denied'); this.reportState.set('denied'); this.fleetState.set('denied');
      return 'denied';
    }
    return 'unavailable';
  }
  protected reloadHealth() {
    const token = this.activeToken;
    if (!this.authorized(token)) return;
    this.healthRequest?.unsubscribe(); this.health.set(null); this.healthState.set('loading');
    this.healthRequest = this.service.health().subscribe({
      next: value => { if (this.authorized(token)) { this.health.set(value); this.healthState.set('ready'); } },
      error: err => { if (this.authorized(token)) this.healthState.set(this.failure(err)); },
    });
  }
  protected loadFleet() {
    const token = this.activeToken;
    if (!this.authorized(token)) return;
    this.fleetRequest?.unsubscribe(); this.fleetState.set('loading'); this.vehicles.set([]);
    this.fleetRequest = this.fleet.listJeepneys().pipe(timeout(12000)).subscribe({
      next: rows => { if (this.authorized(token)) { this.vehicles.set(rows.map(({ id, plateNo }) => ({ id, plateNo }))); this.fleetState.set('ready'); } },
      error: err => { if (this.authorized(token)) this.fleetState.set(this.failure(err)); },
    });
  }
  protected submit() {
    const q = reportQuery(this.kind(), this.jeepney(), this.from(), this.to());
    if (!q) { this.inputError.set('Select a vehicle for GPS history and an ordered date range: GPS at most 24 hours, compliance at most 30 days.'); return; }
    this.inputError.set(''); this.read(q);
  }
  protected page(offset: number) {
    const q = this.query();
    if (q && offset >= 0 && offset <= (q.kind === 'positions' ? 12000 : 10000)) this.read({ ...q, offset });
  }
  protected previous() { const q = this.query(); if (q) this.page(q.offset - REPORT_PAGE_SIZE); }
  private read(q: ReportQuery) {
    const token = this.activeToken;
    if (!this.authorized(token)) return;
    this.reportRequest?.unsubscribe(); this.positions.set([]); this.events.set([]); this.nextOffset.set(null);
    this.query.set(q); this.reportState.set('loading');
    const fail = (err: unknown) => { if (this.authorized(token)) this.reportState.set(this.failure(err)); };
    const ready = (offset: number | null) => { this.nextOffset.set(offset); this.reportState.set('ready'); };
    this.reportRequest = q.kind === 'positions' ? this.service.positions(q).subscribe({
      next: value => { if (this.authorized(token)) { this.positions.set(value.positions); ready(value.nextOffset); } }, error: fail,
    }) : this.service.events(q).subscribe({
      next: value => { if (this.authorized(token)) { this.events.set(value.events); ready(value.nextOffset); } }, error: fail,
    });
  }
  protected status(value: ComponentStatus) {
    return ({ READY: 'Ready', NOT_READY: 'Not ready', NOT_CONFIGURED: 'Not configured', UNKNOWN: 'Unknown' })[value];
  }
  protected exportCsv() {
    const q = this.query();
    if (!q || this.reportState() !== 'ready' || !this.authorized(this.activeToken)) return;
    if (q.kind === 'positions') this.csv.download('valryde-gps-history-page.csv', this.positions(), [
      { heading: 'Jeepney ID', value: r => r.jeepneyId }, { heading: 'Fix time (UTC)', value: r => r.fixTime },
      { heading: 'Latitude', value: r => r.latitude }, { heading: 'Longitude', value: r => r.longitude },
      { heading: 'Speed km/h', value: r => r.speedKph }, { heading: 'Heading', value: r => r.heading },
    ]);
    else this.csv.download('valryde-compliance-history-page.csv', this.events(), [
      { heading: 'Jeepney ID', value: r => r.jeepneyId }, { heading: 'Route ID', value: r => r.routeId }, { heading: 'Recorded direction ID', value: r => r.directionId },
      { heading: 'Fix time (UTC)', value: r => r.fixTime }, { heading: 'Event', value: r => r.type },
      { heading: 'Distance metres', value: r => r.distanceM }, { heading: 'Corridor metres', value: r => r.corridorM },
    ]);
  }
  protected print() { if (this.reportState() === 'ready' && this.authorized(this.activeToken)) window.print(); }
}
