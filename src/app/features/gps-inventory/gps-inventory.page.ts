import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatPaginatorModule } from '@angular/material/paginator';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { MatButtonModule } from '@angular/material/button';
import { MatTableModule } from '@angular/material/table';
import { FilterPanel } from '../../shared/ui/filter-panel';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { DeviceMapping, GpsSetupRequest, SETUP_STATUS, VERIFICATION_STATUS } from '../applications/applications.models';
import { ApplicationsService } from '../applications/applications.service';

interface Tracker {
  jeepneyId: string;
  plateNo: string;
  trackerStatus: 'ONLINE' | 'OFFLINE' | 'UNKNOWN';
}
interface TrackingSnapshot {
  snapshotAt: string;
  complete: true;
  schemaVersion: 1;
  vehicles: Tracker[];
}

type MappingView =
  | { kind: 'loading' }
  | { kind: 'unmapped' }
  | { kind: 'error'; message: string }
  | { kind: 'mapped'; entry: DeviceMapping };

@Component({
  selector: 'app-gps-inventory-page',
  imports: [FilterPanel, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatPaginatorModule, MatTableModule, TableEmpty, TableFrame, PageHeader, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header title="GPS device inventory" description="VALRYDE installation records, saved device mappings and separate vehicle tracker status." />
    <p>This is not a Traccar device directory. It cannot show unregistered provider devices, carrier or hardware diagnostics, or verify a physical GPS fix.</p>
    <button mat-stroked-button type="button" (click)="reload()" [disabled]="loadingRequests() || loadingTracking()">Refresh inventory</button>
    <p role="status">
      @if (loadingRequests()) { Loading installations… }
      @if (loadingTracking()) { Loading vehicle tracker status… }
    </p>
    @if (requestError()) { <p role="alert">Installations unavailable: {{ requestError() }}</p> }
    @if (trackingError()) { <p role="alert">Vehicle tracker status unavailable: {{ trackingError() }}</p> }
    @if (tracking(); as snapshot) { <p>Vehicle status snapshot: <time [attr.datetime]="snapshot.snapshotAt">{{ snapshot.snapshotAt }}</time></p> }
    <p>Device mapping is checked when you open a record. Tracker status belongs to the vehicle snapshot, not to the device serial number.</p>
    <mat-form-field appearance="outline" subscriptSizing="dynamic" class="inventory-search">
      <mat-label>Search vehicle or request</mat-label>
      <input matInput type="search" [value]="query()" (input)="setQuery($any($event.target).value)" />
    </mat-form-field>
    <app-filter-panel [activeFilters]="activeFilters()" (clear)="clearFilters()">
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Installation status</mat-label>
        <mat-select [value]="installation()" (selectionChange)="setInstallation($event.value)">
          <mat-option value="">All statuses</mat-option>
          @for (status of installOptions; track status) { <mat-option [value]="status">{{ setupStatus[status].label }}</mat-option> }
        </mat-select>
      </mat-form-field>
    </app-filter-panel>
    <app-table-frame>
      <div class="inventory-scroll" role="region" aria-label="GPS installations" tabindex="0">
        <table mat-table [dataSource]="visibleRows()" aria-label="VALRYDE GPS installations">
          <ng-container matColumnDef="vehicle">
            <th mat-header-cell *matHeaderCellDef>Vehicle</th>
            <td mat-cell *matCellDef="let row">{{ label(row.jeepneyId) }}</td>
          </ng-container>
          <ng-container matColumnDef="installation">
            <th mat-header-cell *matHeaderCellDef>Installation</th>
            <td mat-cell *matCellDef="let row">{{ setupLabel(row) }}</td>
          </ng-container>
          <ng-container matColumnDef="verification">
            <th mat-header-cell *matHeaderCellDef>Verification</th>
            <td mat-cell *matCellDef="let row">{{ verificationLabel(row) }}</td>
          </ng-container>
          <ng-container matColumnDef="tracker">
            <th mat-header-cell *matHeaderCellDef>Vehicle tracker</th>
            <td mat-cell *matCellDef="let row">{{ trackerLabel(row.jeepneyId) }}</td>
          </ng-container>
          <ng-container matColumnDef="record">
            <th mat-header-cell *matHeaderCellDef>Record</th>
            <td mat-cell *matCellDef="let row">
              <button mat-button type="button" (click)="inspect(row)" [attr.aria-label]="'View mapping for ' + label(row.jeepneyId)">View mapping</button>
            </td>
          </ng-container>
          <tr mat-header-row *matHeaderRowDef="columns; sticky: true"></tr>
          <tr mat-row *matRowDef="let row; columns: columns"></tr>
          <tr *matNoDataRow>
            <td [attr.colspan]="columns.length">
              @if (!loadingRequests() && !requestError()) {
                <app-table-empty [filtered]="!!query().trim() || !!installation()"
                  [message]="requests().length ? 'No installations match these filters.' : 'No GPS installations found.'" />
              }
            </td>
          </tr>
        </table>
      </div>
      <mat-paginator [length]="filteredRows().length" [pageIndex]="currentPage()" [pageSize]="pageSize"
        [hidePageSize]="true" (page)="setPage($event.pageIndex)" aria-label="Select page of GPS inventory" />
    </app-table-frame>
    @if (selected(); as row) {
      <section aria-labelledby="mapping-title">
        <h2 id="mapping-title">Mapping for {{ label(row.jeepneyId) }}</h2>
        <p>Request ID: {{ row.id }}</p>
        @if (mapping(); as state) {
          @switch (state.kind) {
            @case ('loading') { <p role="status">Loading saved mapping…</p> }
            @case ('unmapped') { <p>No device has been mapped for this request.</p> }
            @case ('error') { <p role="alert">Saved mapping unavailable: {{ state.message }}</p><button mat-stroked-button type="button" (click)="inspect(row)">Retry mapping</button> }
            @case ('mapped') {
              <dl>
                <dt>VALRYDE device ID</dt><dd>{{ state.entry.gpsDeviceId }}</dd>
                <dt>Serial number</dt><dd>{{ state.entry.serialNumber }}</dd>
                <dt>IMEI</dt><dd>{{ state.entry.imei ?? 'Not provided' }}</dd>
                <dt>Configured Traccar unique ID</dt><dd>{{ state.entry.traccarUniqueId }}</dd>
                <dt>Mapped at</dt><dd><time [attr.datetime]="state.entry.mappedAt">{{ state.entry.mappedAt }}</time></dd>
              </dl>
              <p>Saved mapping only. This does not confirm the device exists or is online in Traccar.</p>
            }
          }
        }
        <div class="mapping-actions"><a [routerLink]="['/applications/gps', row.id]">Open installation and mapping workflow</a>
        <button mat-stroked-button type="button" (click)="close()">Close mapping</button></div>
      </section>
    }
  `,
  styles: `.inventory-scroll { overflow: auto; max-height: 60vh; border: 1px solid var(--vr-border); border-radius: 12px; } .inventory-scroll th { position: sticky; top: 0; z-index: 2; background: var(--vr-surface-muted); } .controls { display: flex; flex-wrap: wrap; gap: 1rem; } label { display: grid; gap: .35rem; } table { border-collapse: collapse; width: 100%; text-align: start; }
    caption { text-align: start; font-weight: 600; padding: .5rem; }
    th, td { padding: .6rem; border-bottom: 1px solid var(--vr-border); text-align: start; overflow-wrap: anywhere; }
    section { border: 1px solid var(--vr-border); padding: 1rem; margin-top: 1rem; }
    dd { overflow-wrap: anywhere; } .inventory-search { width:min(100%,360px); margin-bottom:16px; } .mapping-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin-top:16px; } :host > button { margin-block:12px; } button { min-height: 2rem; }`,
})
export class GpsInventoryPage {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly destroy = inject(DestroyRef);
  private readonly app = inject(ApplicationsService);
  private mappingRequest?: Subscription;
  protected readonly pageSize = 25;

  protected readonly setupStatus = SETUP_STATUS;
  protected readonly verificationStatus = VERIFICATION_STATUS;
  protected readonly requests = signal<GpsSetupRequest[]>([]);
  protected readonly tracking = signal<TrackingSnapshot | null>(null);
  protected readonly requestError = signal('');
  protected readonly trackingError = signal('');
  protected readonly loadingRequests = signal(false);
  protected readonly loadingTracking = signal(false);
  protected readonly selected = signal<GpsSetupRequest | null>(null);
  protected readonly mapping = signal<MappingView | null>(null);
  protected readonly currentPage = signal(0);
  protected readonly query = signal('');
  protected readonly installation = signal<GpsSetupRequest['status'] | ''>('');
  protected readonly installOptions = Object.keys(SETUP_STATUS) as GpsSetupRequest['status'][];
  protected readonly columns = ['vehicle','installation','verification','tracker','record'];
  protected readonly activeFilters = computed(() => [
    ...(this.query().trim() ? ['Search: ' + this.query().trim()] : []),
    ...(this.installation() ? ['Installation: ' + SETUP_STATUS[this.installation() as GpsSetupRequest['status']].label] : []),
  ]);
  protected readonly filteredRows = computed(() => {
    const query = this.query().trim().toLowerCase();
    const status = this.installation();
    return this.requests().filter(row => (!status || row.status === status) &&
      (!query || [this.label(row.jeepneyId), row.jeepneyId, row.id].some(value => value.toLowerCase().includes(query))));
  });
  protected setQuery(query: string) { this.query.set(query); this.resetFilterPage(); }
  protected setInstallation(status: GpsSetupRequest['status'] | '') { this.installation.set(status); this.resetFilterPage(); }
  protected clearFilters() { this.query.set(''); this.installation.set(''); this.resetFilterPage(); }
  protected setupLabel(row: GpsSetupRequest) { return this.setupStatus[row.status].label; }
  protected verificationLabel(row: GpsSetupRequest) { return this.verificationStatus[row.verificationStatus].label; }
  private resetFilterPage() { this.close(); this.currentPage.set(0); }
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.filteredRows().length / this.pageSize)));
  protected readonly visibleRows = computed(() => this.filteredRows().slice(this.currentPage() * this.pageSize, (this.currentPage() + 1) * this.pageSize));
  private readonly trackers = computed(() => new Map(this.tracking()?.vehicles.map(v => [v.jeepneyId, v])));

  constructor() { this.reload(); }

  protected reload(): void {
    if (this.loadingRequests() || this.loadingTracking()) return;
    this.close();
    this.requests.set([]); this.tracking.set(null);
    this.requestError.set(''); this.trackingError.set('');
    this.currentPage.set(0);
    this.loadingRequests.set(true); this.loadingTracking.set(true);
    this.app.listGpsRequests().pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: rows => { this.requests.set(rows); this.loadingRequests.set(false); },
      error: (error: unknown) => { this.requestError.set(toApiProblem(error).message); this.loadingRequests.set(false); },
    });
    this.http.get<TrackingSnapshot>(this.api + '/admin/tracking/vehicles').pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: snapshot => { this.tracking.set(snapshot); this.loadingTracking.set(false); },
      error: (error: unknown) => { this.trackingError.set(toApiProblem(error).message); this.loadingTracking.set(false); },
    });
  }

  protected label(id: string): string { return this.trackers().get(id)?.plateNo || id; }

  protected trackerLabel(id: string): string {
    if (this.loadingTracking()) return 'Loading';
    if (!this.tracking()) return 'Unavailable';
    const tracker = this.trackers().get(id);
    if (!tracker) return 'Not in snapshot';
    if (tracker.trackerStatus === 'ONLINE') return 'Online';
    if (tracker.trackerStatus === 'OFFLINE') return 'Offline';
    return 'Unknown';
  }

  protected setPage(pageIndex: number): void {
    this.close();
    this.currentPage.set(Math.min(this.pageCount() - 1, Math.max(0, pageIndex)));
  }

  protected inspect(row: GpsSetupRequest): void {
    this.mappingRequest?.unsubscribe();
    this.selected.set(row);
    this.mapping.set({ kind: 'loading' });
    this.mappingRequest = this.app.getDeviceMapping(row.id).pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: entry => this.mapping.set(entry ? { kind: 'mapped', entry } : { kind: 'unmapped' }),
      error: (error: unknown) => this.mapping.set({ kind: 'error', message: toApiProblem(error).message }),
    });
  }

  protected close(): void {
    this.mappingRequest?.unsubscribe();
    this.selected.set(null); this.mapping.set(null);
  }
}
