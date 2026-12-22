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
  imports: [PageHeader, RouterLink],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header title="GPS device inventory" description="VALRYDE installation records, saved device mappings and separate vehicle tracker status." />
    <p>This is not a Traccar device directory. It cannot show unregistered provider devices, carrier or hardware diagnostics, or verify a physical GPS fix.</p>
    <button type="button" (click)="reload()" [disabled]="loadingRequests() || loadingTracking()">Refresh inventory</button>
    <p role="status">
      @if (loadingRequests()) { Loading installations… }
      @if (loadingTracking()) { Loading vehicle tracker status… }
    </p>
    @if (requestError()) { <p role="alert">Installations unavailable: {{ requestError() }}</p> }
    @if (trackingError()) { <p role="alert">Vehicle tracker status unavailable: {{ trackingError() }}</p> }
    @if (tracking(); as snapshot) { <p>Vehicle status snapshot: <time [attr.datetime]="snapshot.snapshotAt">{{ snapshot.snapshotAt }}</time></p> }
    <p>Device mapping is checked when you open a record. Tracker status belongs to the vehicle snapshot, not to the device serial number.</p>
    @if (!loadingRequests() && !requestError() && !requests().length) { <p>No GPS installations found.</p> }
    @if (visibleRows().length) {
      <table>
        <caption>VALRYDE GPS installations</caption>
        <thead><tr><th scope="col">Vehicle</th><th scope="col">Installation</th><th scope="col">Verification</th><th scope="col">Vehicle tracker</th><th scope="col">Record</th></tr></thead>
        <tbody>
          @for (row of visibleRows(); track row.id) {
            <tr>
              <th scope="row">{{ label(row.jeepneyId) }}</th>
              <td>{{ setupStatus[row.status].label }}</td>
              <td>{{ verificationStatus[row.verificationStatus].label }}</td>
              <td>{{ trackerLabel(row.jeepneyId) }}</td>
              <td><button type="button" (click)="inspect(row)" [attr.aria-label]="'View mapping for ' + label(row.jeepneyId)">View mapping</button></td>
            </tr>
          }
        </tbody>
      </table>
      <p>Page {{ currentPage() + 1 }} of {{ pageCount() }}</p>
      <button type="button" [disabled]="currentPage() === 0" (click)="page(-1)">Previous page</button>
      <button type="button" [disabled]="currentPage() + 1 >= pageCount()" (click)="page(1)">Next page</button>
    }
    @if (selected(); as row) {
      <section aria-labelledby="mapping-title">
        <h2 id="mapping-title">Mapping for {{ label(row.jeepneyId) }}</h2>
        <p>Request ID: {{ row.id }}</p>
        @if (mapping(); as state) {
          @switch (state.kind) {
            @case ('loading') { <p role="status">Loading saved mapping…</p> }
            @case ('unmapped') { <p>No device has been mapped for this request.</p> }
            @case ('error') { <p role="alert">Saved mapping unavailable: {{ state.message }}</p><button type="button" (click)="inspect(row)">Retry mapping</button> }
            @case ('mapped') {
              <dl>
                <dt>VALRYDE device ID</dt><dd>{{ state.entry.gpsDeviceId }}</dd>
                <dt>Serial number</dt><dd>{{ state.entry.serialNumber }}</dd>
                <dt>IMEI</dt><dd>{{ state.entry.imei }}</dd>
                <dt>Configured Traccar unique ID</dt><dd>{{ state.entry.traccarUniqueId }}</dd>
                <dt>Mapped at</dt><dd><time [attr.datetime]="state.entry.mappedAt">{{ state.entry.mappedAt }}</time></dd>
              </dl>
              <p>Saved mapping only. This does not confirm the device exists or is online in Traccar.</p>
            }
          }
        }
        <a [routerLink]="['/applications/gps', row.id]">Open installation and mapping workflow</a>
        <button type="button" (click)="close()">Close mapping</button>
      </section>
    }
  `,
  styles: `table { border-collapse: collapse; width: 100%; text-align: start; }
    caption { text-align: start; font-weight: 600; padding: .5rem; }
    th, td { padding: .6rem; border-bottom: 1px solid var(--vr-border); text-align: start; overflow-wrap: anywhere; }
    section { border: 1px solid var(--vr-border); padding: 1rem; margin-top: 1rem; }
    dd { overflow-wrap: anywhere; } button { margin: .35rem; min-height: 2rem; }`,
})
export class GpsInventoryPage {
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly destroy = inject(DestroyRef);
  private readonly app = inject(ApplicationsService);
  private mappingRequest?: Subscription;
  private readonly pageSize = 25;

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
  protected readonly pageCount = computed(() => Math.max(1, Math.ceil(this.requests().length / this.pageSize)));
  protected readonly visibleRows = computed(() => this.requests().slice(this.currentPage() * this.pageSize, (this.currentPage() + 1) * this.pageSize));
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

  protected page(direction: number): void {
    this.close();
    this.currentPage.update(index => Math.min(this.pageCount() - 1, Math.max(0, index + direction)));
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
