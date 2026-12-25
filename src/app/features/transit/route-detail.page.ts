import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
  untracked,
} from '@angular/core';
import { Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { OperatingPlanCard } from './operating-plan-card';
import { OperatingPlanPreviewDialog, OperatingPlanPreviewData } from './operating-plan-preview-dialog';
import { OperatingPlanWorkspace } from './operating-plan.workspace';
import { samePositions } from './geometry-editor.utils';
import { PlanDirection } from './operating-plan.models';
import { MatDialog } from '@angular/material/dialog';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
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
import { RouteFormPage } from './route-form.page';
import { DirectionFormPage } from './direction-form.page';
import { useDialog } from './transit-dialog';
import { AdminTransitRoute, RECORD_STATUS } from './transit.models';
import { TransitService } from './transit.service';

type LoadState = 'loading' | 'ready' | 'not-found' | 'error' | 'denied';

/** ROUTE-02: route metadata and its directions, composed from the Admin route list (no detail GET). */
@Component({
  selector: 'app-route-detail-page',
  imports: [DatePipe, MatButtonModule, MatIconModule, MatTableModule, PageHeader, PageState, RouterLink, StatusBadge, FormsModule, MatInputModule, MatFormFieldModule, MatSortModule, MatPaginatorModule, TableFrame, TableEmpty, OperatingPlanCard],
  providers: [OperatingPlanWorkspace],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './route-detail.page.html',
  styleUrls: ['../identity/identity.scss', './transit.scss', './route-detail.page.scss'],
})
export class RouteDetailPage {
  private readonly service = inject(TransitService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private routeRequest?: Subscription;

  readonly routeId = input.required<string>();
  readonly planId = input('');
  protected readonly plans = inject(OperatingPlanWorkspace);

  protected readonly statusOf = (s: { status: keyof typeof RECORD_STATUS }) => RECORD_STATUS[s.status];
  protected readonly directionColumns = ['directionLabel', 'endpoints', 'points', 'actions'];
  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly route = signal<AdminTransitRoute | null>(null);
  protected readonly breadcrumbs = computed(() => [
    { label: 'Transit Network' },
    { label: 'Routes & directions', link: '/transit/routes' },
    { label: this.route()?.routeCode ?? 'Route' },
  ]);
  protected readonly configuredCount = computed(() => this.plans.selected()?.directions.filter(d => d.status === 'ACTIVE').length ?? 0);
  protected readonly pointCount = (d: PlanDirection) => d.geometry?.coordinates?.length ?? 0;
  protected readonly search = signal('');
  protected readonly hasFilters = computed(() => !!this.search().trim());
  protected readonly directionData = new MatTableDataSource<PlanDirection>([]);
  private readonly sort = viewChild(MatSort);
  private readonly paginator = viewChild(MatPaginator);

  constructor() {
    this.directionData.sortingDataAccessor = (d, column) => column === 'points' ? this.pointCount(d)
      : column === 'endpoints' ? `${d.originName} ${d.destinationName}`.toLowerCase()
      : String(d[column as keyof PlanDirection] ?? '').toLowerCase();
    effect(() => {
      this.directionData.data = this.plans.selected()?.directions ?? [];
      this.directionData.filter = this.search().trim().toLowerCase();
      this.directionData.paginator?.firstPage();
    });
    this.directionData.filterPredicate = (d, term) => `${d.directionLabel} ${d.originName} ${d.destinationName}`.toLowerCase().includes(term);
    effect(() => {
      const routeId = this.routeId(), preferred = this.planId();
      untracked(() => this.load(false, routeId, preferred));
    });
    effect(() => { this.directionData.sort = this.sort() ?? null; this.directionData.paginator = this.paginator() ?? null; });
  }

  protected editRoute(event: MouseEvent): void {
    if (!useDialog(event)) return;
    this.dialog.open(RouteFormPage, { data: { routeId: this.routeId() }, width: '680px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => { if (saved === true) this.load(true); });
  }

  protected editDirection(event: MouseEvent, directionId: string): void {
    const plan = this.plans.selected();
    if (!this.plans.editable() || !plan) { event.preventDefault(); return; }
    if (!useDialog(event)) return;
    this.dialog.open(DirectionFormPage, { data: { routeId: this.routeId(), planId: plan.id, directionId }, width: '680px', maxWidth: '96vw', disableClose: true, closeOnNavigation: false })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => { if (saved === true) this.plans.load(this.routeId(), plan.id); });
  }

  protected preview(): void {
    const route = this.route(), plan = this.plans.selected();
    if (!route || !plan || !plan.directions.length) return;
    this.dialog.open<OperatingPlanPreviewDialog, OperatingPlanPreviewData>(OperatingPlanPreviewDialog, {
      data: { name: plan.name, routeColorHex: route.routeColorHex, directions: plan.directions },
      width: '940px', maxWidth: '96vw',
    });
  }

  protected removeDirection(direction: PlanDirection): void {
    const plan = this.plans.selected();
    if (!plan || !this.plans.editable()) return;
    this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
      data: { title: 'Remove draft direction?', message: `Remove ${direction.directionLabel} from ${plan.name}. The live direction set is not changed.`, confirmLabel: 'Remove direction', destructive: true },
    }).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(ok => {
      const current = this.plans.selected();
      if (ok === true && current?.id === plan.id && current.revision === plan.revision) this.plans.removeDirection(direction);
    });
  }

  protected geometryComparison(direction: PlanDirection): string {
    if (this.plans.isLive()) return 'Live line';
    if (!this.plans.catalogue().livePlanId) return 'Draft line';
    const currentLive = this.plans.liveSnapshot();
    if (!currentLive) return 'Plan line';
    const canonical = currentLive.directions.find(d => d.directionId === direction.directionId);
    if (!canonical) return 'New line';
    return samePositions(direction.geometry.coordinates, canonical.geometry.coordinates) ? 'Unchanged' : 'Modified';
  }

  protected load(refresh = false, routeId = this.routeId(), preferred = this.planId()): void {
    this.routeRequest?.unsubscribe();
    if (!refresh || this.state() !== 'ready') this.state.set('loading');
    this.problem.set(null);
    this.routeRequest = this.service
      .listRoutes()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (routes) => {
          const route = routes.find((r) => r.id === routeId) ?? null;
          this.route.set(route);
          this.state.set(route ? 'ready' : 'not-found');
          if (route) this.plans.load(route.id, (refresh ? this.plans.selectedId() : preferred) || undefined);
        },
        error: (err: unknown) => {
          const problem = toApiProblem(err);
          this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : 'error');
        },
      });
  }
}
