import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, signal, TemplateRef, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatSortModule, Sort } from '@angular/material/sort';
import { MatTableModule } from '@angular/material/table';
import { ModalForm } from '../../shared/ui/modal-form';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { FilterPanel } from '../../shared/ui/filter-panel';
import { Observable } from 'rxjs';
import { API_BASE_URL } from '../../core/api/api-config';
import { toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { Draft, Geofence, Shape, makeDraft, outline, parseDraft } from './geofence.model';

interface Result { geofences: Geofence[]; hasMore: boolean }

@Component({
  selector: 'app-geofences-page',
  imports: [FormsModule, PageHeader, MatButtonModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatCheckboxModule, MatIconModule, MatTableModule, MatSortModule, ModalForm, TableEmpty, TableFrame, FilterPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './geofences.page.html',
  styles: `section { padding: 12px; margin: 0 0 12px; } .actions { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
    .search { width:min(100%, 360px); } .form-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(200px,100%),1fr)); gap:12px; }
    .wide { grid-column:1/-1; } nav { display:flex; justify-content:flex-end; align-items:center; gap:8px; padding:8px; }
    mat-form-field { width:100%; } .search { width:min(100%, 360px); } table { min-width:560px; }
    figure { margin:12px 0; } svg { width:10rem; max-width:100%; fill:color-mix(in srgb,currentColor 18%,transparent); stroke:currentColor; }`,
})
export class GeofencesPage {
  private readonly http = inject(HttpClient);
  private readonly destroy = inject(DestroyRef);
  private readonly endpoint = `${inject(API_BASE_URL)}/admin/geofences`;
  private readonly limit = 25;
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private readonly editorTemplate = viewChild.required<TemplateRef<unknown>>('editor');
  private readonly archiveTemplate = viewChild.required<TemplateRef<unknown>>('archiveDialog');
  private editorRef?: MatDialogRef<unknown>;
  private archiveRef?: MatDialogRef<unknown>;
  protected readonly search = signal('');
  protected readonly columns = ['name', 'shape', 'status', 'actions'];
  protected readonly sort = signal<Sort>({ active: '', direction: '' });
  protected readonly visibleRows = computed(() => {
    const rows = this.rows().filter(row => [row.name, row.shape.type, row.archivedAt ? 'Archived' : 'Active']
      .some(value => value.toLowerCase().includes(this.search().trim().toLowerCase())));
    const sort = this.sort();
    const key = (row: Geofence) => sort.active === 'shape' ? row.shape.type : sort.active === 'status' ? (row.archivedAt ? 'Archived' : 'Active') : row.name;
    return sort.direction ? rows.sort((a, b) => (sort.direction === 'asc' ? 1 : -1) * key(a).localeCompare(key(b))) : rows;
  });
  protected readonly archiveFilter = signal(false);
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
    this.includeArchived = include; this.archiveFilter.set(include); this.offset = 0; this.changePage(0);
  }
  protected view(id: string): void {
    this.run(this.http.get<{geofence: Geofence}>(this.url(id)), ({geofence}) => this.selected.set(geofence));
  }
  protected open(row?: Geofence): void {
    this.error.set(''); this.preview.set(null);
    if (this.busy() || this.editorRef) return;
    this.editId = row?.id; this.draft = makeDraft(row);
    this.editorRef = this.dialog.open(this.editorTemplate(), { width: '640px', maxWidth: '95vw', disableClose: true });
  }
  protected dismiss(): void {
    this.editorRef?.close(); this.editorRef = undefined;
    this.draft = undefined; this.editId = undefined; this.preview.set(null);
  }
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
    this.run(this.progress.run(() => request, 'Saving geofence.'), () => { this.dismiss(); this.selected.set(null); this.notice.set('Geofence saved.'); this.changeScope(this.includeArchived); });
  }
  protected requestArchive(row: Geofence): void {
    if (this.busy() || this.archiveRef) return;
    this.error.set(''); this.archiveTarget.set(row);
    this.archiveRef = this.dialog.open(this.archiveTemplate(), { width: '440px', maxWidth: '95vw', disableClose: true });
  }
  protected cancelArchive(): void {
    this.archiveRef?.close(); this.archiveRef = undefined;
    this.archiveTarget.set(null);
  }
  protected archive(row: Geofence): void {
    if (this.archiveTarget()?.id !== row.id || this.busy()) return;
    this.run(this.progress.run(() => this.http.delete(this.url(row.id)), 'Archiving geofence.'), () => {
      this.cancelArchive(); this.selected.set(null);
      if (this.editId === row.id) this.dismiss();
      this.notice.set('Geofence archived.'); this.changeScope(this.includeArchived);
    });
  }
  private url(id: string): string { return `${this.endpoint}/${encodeURIComponent(id)}`; }
}
