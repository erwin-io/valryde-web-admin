import { DatePipe } from '@angular/common';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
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
import { StatusBadge } from '../../shared/ui/status-badge';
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
  imports: [DatePipe, MatCardModule, MatIconModule, MatProgressSpinnerModule, StatusBadge, FilterPanel, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatPaginatorModule, MatTableModule, TableEmpty, TableFrame, PageHeader, RouterLink],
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
      <section class="mapping-panel" aria-labelledby="mapping-title">
        <mat-card class="mapping-card" appearance="outlined">
          <div class="mapping-header">
            <span class="mapping-icon" aria-hidden="true"><mat-icon>gps_fixed</mat-icon></span>
            <div class="mapping-heading">
              <h2 id="mapping-title">Mapping for {{ label(row.jeepneyId) }}</h2>
              <p>VALRYDE GPS device record</p>
            </div>
            @if (mapping()?.kind === 'mapped') {
              <app-status-badge label="Saved mapping" icon="link" tone="info" />
            }
          </div>

          <mat-card-content class="mapping-content">
            <div class="mapping-request">
              <span>Installation request ID</span>
              <code>{{ row.id }}</code>
            </div>
            @if (mapping(); as state) {
              @switch (state.kind) {
                @case ('loading') {
                  <div class="mapping-state" role="status">
                    <mat-progress-spinner mode="indeterminate" diameter="24" aria-label="Loading mapping" />
                    <p>Loading saved mapping…</p>
                  </div>
                }
                @case ('unmapped') {
                  <div class="mapping-state">
                    <mat-icon aria-hidden="true">link_off</mat-icon>
                    <div><h3>Not mapped</h3><p>No device has been mapped for this request.</p></div>
                  </div>
                }
                @case ('error') {
                  <div class="mapping-state mapping-error" role="alert">
                    <mat-icon aria-hidden="true">error_outline</mat-icon>
                    <div><h3>Saved mapping unavailable</h3><p>{{ state.message }}</p>
                      <button mat-stroked-button type="button" (click)="inspect(row)">Retry mapping</button></div>
                  </div>
                }
                @case ('mapped') {
                  <h3 class="mapping-subtitle">Device identifiers</h3>
                  <dl class="mapping-facts">
                    <div class="mapping-fact"><dt>Serial number</dt><dd><code>{{ state.entry.serialNumber }}</code></dd></div>
                    <div class="mapping-fact"><dt>Configured Traccar unique ID</dt><dd><code>{{ state.entry.traccarUniqueId }}</code></dd></div>
                    <div class="mapping-fact"><dt>IMEI</dt><dd>
                      @if (state.entry.imei) { <code>{{ state.entry.imei }}</code> }
                      @else { <span class="mapping-missing">Not provided</span> }
                    </dd></div>
                    <div class="mapping-fact"><dt>VALRYDE device ID</dt><dd><code>{{ state.entry.gpsDeviceId }}</code></dd></div>
                    <div class="mapping-fact"><dt>Mapped at</dt><dd><time [attr.datetime]="state.entry.mappedAt" [title]="state.entry.mappedAt">{{ state.entry.mappedAt | date: 'medium' }}</time></dd></div>
                  </dl>
                  <div class="mapping-note">
                    <mat-icon aria-hidden="true">info_outline</mat-icon>
                    <p>Saved mapping only. This does not confirm the device exists or is online in Traccar.</p>
                  </div>
                }
              }
            }
          </mat-card-content>

          <mat-card-actions align="end" class="mapping-actions">
            <button mat-stroked-button type="button" (click)="close()">Close mapping</button>
            <a mat-flat-button [routerLink]="['/applications/gps', row.id]">Open installation and mapping workflow</a>
          </mat-card-actions>
        </mat-card>
      </section>
    }
  `,
  styles: `.inventory-scroll { overflow: auto; max-height: 60vh; border: 1px solid var(--vr-border); border-radius: 12px; } .inventory-scroll th { position: sticky; top: 0; z-index: 2; background: var(--vr-surface-muted); } .controls { display: flex; flex-wrap: wrap; gap: 1rem; } label { display: grid; gap: .35rem; } table { border-collapse: collapse; width: 100%; text-align: start; }
    caption { text-align: start; font-weight: 600; padding: .5rem; }
    th, td { padding: .6rem; border-bottom: 1px solid var(--vr-border); text-align: start; overflow-wrap: anywhere; }
    .inventory-search { width:min(100%,360px); margin-bottom:16px; } :host > button { margin-block:12px; } button { min-height: 2rem; }

    .mapping-panel { margin-top: 24px; min-width: 0; }
    .mapping-card { background: var(--vr-surface); border-color: var(--vr-border); border-radius: 12px; overflow: hidden; }
    .mapping-header { display:flex; align-items:center; flex-wrap:wrap; gap:12px; padding:20px 24px; border-bottom:1px solid var(--vr-border); }
    .mapping-icon { display:grid; place-items:center; width:44px; height:44px; flex:0 0 44px; border-radius:10px; background:var(--vr-info-bg); color:var(--mat-sys-primary); }
    .mapping-heading { flex:1 1 180px; min-width:0; }
    .mapping-heading h2 { margin:0; font:var(--mat-sys-title-large); overflow-wrap:anywhere; }
    .mapping-heading p { margin:4px 0 0; color:var(--vr-text-secondary); }
    .mapping-content { padding:24px; }
    .mapping-request { display:flex; flex-direction:column; gap:4px; margin:0 0 24px; min-width:0; }
    .mapping-request span, .mapping-fact dt { color:var(--vr-text-secondary); font:var(--mat-sys-body-small); font-weight:500; }
    .mapping-subtitle { margin:0 0 12px; font:var(--mat-sys-title-medium); }
    .mapping-facts { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1px; margin:0; padding:1px; background:var(--vr-border); border-radius:8px; overflow:hidden; }
    .mapping-fact { display:grid; align-content:start; gap:8px; min-width:0; background:var(--vr-surface-muted); padding:16px; }
    .mapping-fact:last-child { grid-column:1/-1; }
    .mapping-fact dd { margin:0; font:var(--mat-sys-body-medium); font-weight:500; overflow-wrap:anywhere; }
    .mapping-fact code, .mapping-request code { display:block; font-family:ui-monospace, SFMono-Regular, Consolas, monospace; font-size:13px; overflow-wrap:anywhere; }
    .mapping-missing { color:var(--vr-text-secondary); font-weight:400; }
    .mapping-note, .mapping-state { display:flex; align-items:flex-start; gap:12px; border-radius:8px; padding:16px; }
    .mapping-note { margin-top:20px; background:var(--vr-info-bg); color:var(--vr-text); }
    .mapping-note mat-icon { color:var(--mat-sys-primary); }
    .mapping-note p, .mapping-state p { margin:0; overflow-wrap:anywhere; }
    .mapping-note mat-icon, .mapping-state mat-icon { flex:0 0 24px; }
    .mapping-state { background:var(--vr-surface-muted); color:var(--vr-text-secondary); }
    .mapping-state h3 { margin:0 0 4px; font:var(--mat-sys-title-small); color:var(--vr-text); }
    .mapping-state > div { min-width:0; }
    .mapping-state mat-progress-spinner { flex-shrink:0; }
    .mapping-error { color:var(--vr-error); background:var(--vr-error-bg); }
    .mapping-error button { margin-top:12px; }
    .mapping-actions { display:flex; flex-wrap:wrap; align-items:center; gap:12px; padding:16px 24px; border-top:1px solid var(--vr-border); }
    .mapping-actions a, .mapping-actions button { white-space:normal; min-height:36px; height:auto; text-align:center; }
    @media(max-width:599.98px) {
      .mapping-header, .mapping-content, .mapping-actions { padding:16px; }
      .mapping-facts { grid-template-columns:minmax(0,1fr); }
      .mapping-actions a, .mapping-actions button { flex:1 1 100%; padding-block:8px; }
      .mapping-header app-status-badge { margin-left:0; }
    }`,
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
