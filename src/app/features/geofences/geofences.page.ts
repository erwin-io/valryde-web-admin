import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { Draft, Geofence, Shape, makeDraft, outline, parseDraft } from './geofence.model';

interface Result { geofences: Geofence[]; hasMore: boolean }

@Component({
  selector: 'app-geofences-page',
  imports: [FormsModule, PageHeader],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-page-header title="Geofences" description="Manage audited circle and polygon boundaries. This does not change route corridors or deviation rules." />
    @if (error()) { <p role="alert">{{ error() }}</p> }
    <p role="status">{{ busy() ? 'Working…' : notice() }}</p>
    <fieldset [disabled]="busy()">
      <legend>Saved geofences</legend>
      <button type="button" (click)="open()">New geofence</button>
      <button type="button" (click)="load()">Refresh list</button>
      <label><input type="checkbox" [ngModel]="includeArchived" (ngModelChange)="changeScope($event)"> Include archived</label>
      @if (listed() && !rows().length) { <p>No geofences on this page.</p> }
      <ul>
        @for (row of rows(); track row.id) {
          <li>
            <strong>{{ row.name }}</strong> · {{ row.shape.type }} · {{ row.archivedAt ? 'Archived' : 'Active' }}
            <button type="button" (click)="view(row.id)" [attr.aria-label]="'View ' + row.name">View</button>
            @if (!row.archivedAt) {
              <button type="button" (click)="open(row)" [attr.aria-label]="'Edit ' + row.name">Edit</button>
              <button type="button" (click)="requestArchive(row)" [attr.aria-label]="'Archive ' + row.name">Archive</button>
            }
          </li>
        }
      </ul>
      <button type="button" [disabled]="offset === 0" (click)="changePage(-1)">Previous page</button>
      <button type="button" [disabled]="!hasMore() || offset >= 100000" (click)="changePage(1)">Next page</button>
    </fieldset>
    @if (archiveTarget(); as target) {
      <fieldset [disabled]="busy()">
        <legend>Archive {{ target.name }}?</legend>
        <p>This retires it and keeps its history. It cannot be restored here.</p>
        <button type="button" (click)="archive(target)">Confirm archive</button>
        <button type="button" (click)="archiveTarget.set(null)">Cancel</button>
      </fieldset>
    }
    @if (selected(); as row) {
      <section aria-label="Geofence details">
        <h2>{{ row.name }}</h2>
        @if (row.shape.type === 'Circle') {
          <p>Center (longitude, latitude): {{ row.shape.center.join(', ') }} · {{ row.shape.radiusMeters }} meters</p>
        } @else {
          <p>{{ row.shape.coordinates[0].length - 1 }} vertices</p>
        }
        <button type="button" (click)="selected.set(null)">Close details</button>
      </section>
    }
    @if (draft; as d) {
      <form (ngSubmit)="save(d)" novalidate>
        <fieldset [disabled]="busy()">
          <legend>{{ editId ? 'Edit geofence' : 'New geofence' }}</legend>
          <label for="gf-name">Name</label><input id="gf-name" name="name" maxlength="120" [(ngModel)]="d.name">
          <label for="gf-kind">Shape</label>
          <select id="gf-kind" name="kind" [(ngModel)]="d.type"><option>Circle</option><option>Polygon</option></select>
          @if (d.type === 'Circle') {
            <label for="gf-longitude">Longitude</label><input id="gf-longitude" name="longitude" [(ngModel)]="d.longitude" inputmode="decimal" maxlength="32">
            <label for="gf-latitude">Latitude</label><input id="gf-latitude" name="latitude" [(ngModel)]="d.latitude" inputmode="decimal" maxlength="32">
            <label for="gf-radius">Radius (meters)</label><input id="gf-radius" name="radius" [(ngModel)]="d.radius" inputmode="numeric" maxlength="6">
          } @else {
            <label for="gf-ring">Polygon vertices (longitude, latitude)</label>
            <p id="gf-hint">Enter one comma-separated pair per line in boundary order. The closing edge is added automatically. Holes are not supported.</p>
            <textarea id="gf-ring" name="ring" rows="7" maxlength="32000" aria-describedby="gf-hint" [(ngModel)]="d.ring"></textarea>
          }
          <button type="button" (click)="previewDraft(d)">Preview outline</button>
          <button type="submit">Save geofence</button>
          <button type="button" (click)="dismiss()">Cancel editing</button>
        </fieldset>
      </form>
    }
    @if (preview(); as shape) {
      <figure>
        <svg viewBox="0 0 108 108" role="img" aria-label="Schematic geofence outline, not to scale">
          @if (shape.type === 'Circle') { <circle cx="54" cy="54" r="45"/> }
          @else { <polygon [attr.points]="polygonOutline(shape)"/> }
        </svg>
        <figcaption>Outline preview only. No base map; not to scale.</figcaption>
      </figure>
    }
  `,
  styles: `fieldset, section, figure { padding: 1rem; margin: 0 0 1rem; }
    li { margin-block: .5rem; } input:not([type=checkbox]), select, textarea { display: block; margin: 0 0 .75rem; max-width: 100%; }
    textarea { width: min(28rem,100%); } button { margin: .25rem .35rem; min-height: 2rem; }
    svg { width: 10rem; max-width: 100%; fill: color-mix(in srgb, currentColor 18%, transparent); stroke: currentColor; }`,
})
export class GeofencesPage {
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  private readonly endpoint = `${inject(API_BASE_URL)}/admin/geofences`;
  private readonly limit = 25;
  protected readonly rows = signal<Geofence[]>([]);
  protected readonly hasMore = signal(false);
  protected readonly listed = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly selected = signal<Geofence | null>(null);
  protected readonly archiveTarget = signal<Geofence | null>(null);
  protected readonly preview = signal<Shape | null>(null);
  protected readonly polygonOutline = outline;
  protected includeArchived = false;
  protected offset = 0;
  protected draft?: Draft;
  protected editId?: string;

  constructor() { this.load(); }

  private run<T>(request: Observable<T>, next: (value: T) => void): void {
    if (this.busy()) return;
    this.error.set('');
    this.busy.set(true);
    request.pipe(takeUntilDestroyed(this.destroy)).subscribe({
      next: (value) => { this.busy.set(false); next(value); },
      error: (failure: unknown) => { this.busy.set(false); this.error.set(toApiProblem(failure).message); },
    });
  }
  protected load(): void {
    this.run(this.http.get<Result>(this.endpoint, { params: { scope: this.includeArchived ? 'all' : 'active', limit: this.limit, offset: this.offset } }), (data) => {
      this.rows.set(data.geofences); this.hasMore.set(data.hasMore); this.listed.set(true);
    });
  }
  protected changePage(direction: number): void {
    this.offset = Math.max(0, Math.min(this.offset + direction * this.limit, 100000));
    this.rows.set([]); this.hasMore.set(false); this.listed.set(false); this.load();
  }
  protected changeScope(include: boolean): void {
    this.includeArchived = include; this.offset = 0; this.changePage(0);
  }
  protected view(id: string): void {
    this.run(this.http.get<{geofence: Geofence}>(this.url(id)), ({geofence}) => this.selected.set(geofence));
  }
  protected open(row?: Geofence): void {
    this.error.set(''); this.preview.set(null);
    this.editId = row?.id; this.draft = makeDraft(row);
  }
  protected dismiss(): void { this.draft = undefined; this.editId = undefined; this.preview.set(null); }
  private parse(draft: Draft) {
    this.error.set('');
    try { return parseDraft(draft); } catch (err: unknown) {
      this.error.set(err instanceof Error ? err.message : 'Check the geofence data.');
      return null;
    }
  }
  protected previewDraft(draft: Draft): void { this.preview.set(this.parse(draft)?.shape ?? null); }
  protected save(draft: Draft): void {
    if (this.busy()) return;
    const input = this.parse(draft);
    if (!input) return;
    const request = this.editId ? this.http.patch(this.url(this.editId), input) : this.http.post(this.endpoint, input);
    this.run(request, () => { this.dismiss(); this.selected.set(null); this.notice.set('Geofence saved.'); this.changeScope(this.includeArchived); });
  }
  protected requestArchive(row: Geofence): void { this.archiveTarget.set(row); }
  protected archive(row: Geofence): void {
    this.run(this.http.delete(this.url(row.id)), () => {
      this.archiveTarget.set(null); this.selected.set(null);
      if (this.editId === row.id) this.dismiss();
      this.notice.set('Geofence archived.'); this.changeScope(this.includeArchived);
    });
  }
  private url(id: string): string { return `${this.endpoint}/${encodeURIComponent(id)}`; }
}
