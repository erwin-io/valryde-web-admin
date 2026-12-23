import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatSelectModule } from '@angular/material/select';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatTableDataSource } from '@angular/material/table';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { RouterLink } from '@angular/router';

import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { StatusBadge } from '../../shared/ui/status-badge';
import { TableEmpty, TableFrame } from '../../shared/ui/table-frame';
import { FilterPanel } from '../../shared/ui/filter-panel';
import { RouteFormPage } from './route-form.page';
import { DirectionCreatePage } from './direction-create.page';
import { DirectionFormPage } from './direction-form.page';
import { useDialog } from './transit-dialog';
import { AdminTransitRoute, RECORD_STATUS, RECORD_STATUSES, RecordStatus, RouteDirection } from './transit.models';
import { TransitService } from './transit.service';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error' | 'denied';

/** ROUTE-02: route metadata and its directions, composed from the Admin route list (no detail GET). */
@Component({
  selector: 'app-route-detail-page',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatTableModule, PageHeader, PageState, RouterLink, StatusBadge, FormsModule, MatInputModule, MatFormFieldModule, MatSortModule, MatPaginatorModule, MatSelectModule, TableFrame, TableEmpty, FilterPanel],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './route-detail.page.html',
  styleUrls: ['../identity/identity.scss', './transit.scss'],
})
export class RouteDetailPage implements OnInit {
  private readonly service = inject(TransitService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);

  readonly routeId = input.required<string>();

  protected readonly statusOf = (s: { status: keyof typeof RECORD_STATUS }) => RECORD_STATUS[s.status];
  protected readonly directionColumns = ['directionLabel', 'endpoints', 'points', 'status', 'actions'];
  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly route = signal<AdminTransitRoute | null>(null);
  protected readonly breadcrumbs = computed(() => [
    { label: 'Transit Network' },
    { label: 'Routes & directions', link: '/transit/routes' },
    { label: this.route()?.routeCode ?? 'Route' },
  ]);
  protected readonly pointCount = (d: RouteDirection) => d.geometry?.coordinates?.length ?? 0;
  protected readonly search = signal('');
  protected readonly status = signal<RecordStatus | ''>('');
  protected readonly statuses = RECORD_STATUSES;
  protected readonly statusMeta = RECORD_STATUS;
  protected readonly activeStatus = computed(() => { const status = this.status(); return status ? [`Status: ${this.statusMeta[status].label}`] : []; });
  protected readonly hasFilters = computed(() => !!(this.search().trim() || this.status()));
  protected readonly directionData = new MatTableDataSource<RouteDirection>([]);
  private readonly sort = viewChild(MatSort);
  private readonly paginator = viewChild(MatPaginator);

  constructor() {
    this.directionData.sortingDataAccessor = (d, column) => column === 'points' ? this.pointCount(d)
      : column === 'endpoints' ? `${d.originName} ${d.destinationName}`.toLowerCase()
      : String(d[column as keyof RouteDirection] ?? '').toLowerCase();
    effect(() => {
      this.directionData.data = (this.route()?.directions ?? []).filter(d => !this.status() || d.status === this.status());
      this.directionData.filter = this.search().trim().toLowerCase();
      this.directionData.paginator?.firstPage();
    });
    this.directionData.filterPredicate = (d, term) => `${d.directionLabel} ${d.originName} ${d.destinationName} ${d.status}`.toLowerCase().includes(term);
    effect(() => { this.directionData.sort = this.sort() ?? null; this.directionData.paginator = this.paginator() ?? null; });
  }

  protected editRoute(event: MouseEvent): void {
    if (!useDialog(event)) return;
    this.dialog.open(RouteFormPage, { data: { routeId: this.routeId() }, width: '680px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => { if (saved === true) this.load(true); });
  }

  protected newDirection(event: MouseEvent): void {
    if (!useDialog(event)) return;
    this.dialog.open(DirectionCreatePage, { data: { routeId: this.routeId() }, width: '720px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => { if (saved === true) this.load(true); });
  }

  protected editDirection(event: MouseEvent, directionId: string): void {
    if (!useDialog(event)) return;
    this.dialog.open(DirectionFormPage, { data: { directionId }, width: '680px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => { if (saved === true) this.load(true); });
  }

  ngOnInit(): void {
    this.load();
  }

  protected load(refresh = false): void {
    if (!refresh || this.state() !== 'ready') this.state.set('loading');
    this.problem.set(null);
    this.service
      .listRoutes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (routes) => {
          const route = routes.find((r) => r.id === this.routeId()) ?? null;
          this.route.set(route);
          this.state.set(route ? 'ready' : 'not-found');
        },
        error: (err: unknown) => {
          const problem = toApiProblem(err);
          this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : 'error');
        },
      });
  }
}
