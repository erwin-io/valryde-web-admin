import { DecimalPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, InjectionToken, OnDestroy, ViewChild, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBar } from '@angular/material/snack-bar';
import { Router } from '@angular/router';
import * as maplibregl from 'maplibre-gl';
import { GeoJSONSource, LngLatBounds, Map, MapMouseEvent, Marker, StyleSpecification } from 'maplibre-gl';
import { Subscription, filter, finalize, forkJoin, switchMap, timer } from 'rxjs';

import { API_BASE_URL } from '../../core/api/api-config';
import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { HasUnsavedChanges } from '../../shared/forms/unsaved-changes.guard';
import { FeedbackAlert } from '../../shared/ui/feedback-alert';
import { openSaveError } from '../../shared/ui/save-error-dialog';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import {
  MAX_GEOJSON_BYTES,
  MAX_POSITIONS,
  Position,
  appendPosition,
  asLineString,
  clonePositions,
  movePosition,
  insertPosition,
  nearestSegment,
  parseLineStringGeoJson,
  removePosition,
  samePositions,
  validatePositions,
} from './geometry-editor.utils';
import { AdminTransitRoute } from './transit.models';
import { OperatingPlan, PlanDirection } from './operating-plan.models';
import { OperatingPlanService } from './operating-plan.service';
import { TransitService } from './transit.service';
import { MapPlace, MapPlaceSearch, placeCamera } from './map-place-search';
import { PlaceLabelField } from './place-label-field';
import { RoadNetworkService, RoadNetworkSession } from './road-network.service';
import { cloneShape, insertionAnchorIndex, manualShape, savedRoadDraft, roadEditSpan, mergeRoadEdit, type RoadShape, type RouteDraft } from './road-route-draft';

type Endpoint = 'originName' | 'destinationName';
interface EndpointLookup { point: string | null; generated: string; request?: Subscription }
function emptyEndpoint(): EndpointLookup { return { point: null, generated: '' }; }

type LoadState = 'loading' | 'ready' | 'not-found' | 'error' | 'denied';

const EMPTY_MAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#eef2f2' } }],
};

/** Test seam; production always enables the interactive MapLibre surface. */
export const GEOMETRY_MAP_ENABLED = new InjectionToken<boolean>('GEOMETRY_MAP_ENABLED', {
  factory: () => true,
});

@Component({
  selector: 'app-geometry-editor-page',
  imports: [ReactiveFormsModule, DecimalPipe, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, PageHeader, PageState, MapPlaceSearch, PlaceLabelField, FeedbackAlert],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './geometry-editor.page.html',
  styleUrl: './geometry-editor.page.scss',
  host: { '(document:keydown.escape)': 'cancelOriginExtension()' },
})
export class GeometryEditorPage implements OnDestroy, HasUnsavedChanges {
  private readonly service = inject(TransitService);
  private readonly http = inject(HttpClient);
  private readonly api = inject(API_BASE_URL);
  private readonly endpointLookups: Record<Endpoint, EndpointLookup> = {
    originName: emptyEndpoint(), destinationName: emptyEndpoint(),
  };
  private readonly endpointCache = new globalThis.Map<string, string>();
  private generatedDirection = '';
  protected readonly endpointNotices = signal<Record<Endpoint, string>>({ originName: '', destinationName: '' });
  private readonly planService = inject(OperatingPlanService);
  private readonly dialog = inject(MatDialog);
  private readonly progress = inject(MutationProgress);
  private readonly snackBar = inject(MatSnackBar);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);
  private readonly mapEnabled = inject(GEOMETRY_MAP_ENABLED);
  private readonly networks = inject(RoadNetworkService);
  private roadSession: RoadNetworkSession | null = null;
  private destroyed = false;
  private draftEpoch = 0;

  readonly directionId = input('');
  readonly routeId = input('');
  readonly planId = input('');
  protected readonly creating = computed(() => !!this.routeId() && !this.directionId());
  protected readonly form = inject(NonNullableFormBuilder).group({
    directionLabel: ['', [Validators.required, Validators.maxLength(120), Validators.pattern(/\S/)]],
    originName: ['', [Validators.required, Validators.maxLength(160), Validators.pattern(/\S/)]],
    destinationName: ['', [Validators.required, Validators.maxLength(160), Validators.pattern(/\S/)]],
    corridorM: [100, [Validators.required, Validators.min(1), Validators.max(5000), Validators.pattern(/^\d+$/)]],
  });
  protected readonly originExtension = signal<'hidden' | 'ready' | 'armed'>('hidden');
  protected readonly coordinateProblem = signal<string | null>(null);
  private request?: Subscription;
  private created = false;
  private mapFallbackTimer?: ReturnType<typeof setTimeout>;

  protected readonly state = signal<LoadState>('loading');
  protected readonly problem = signal<ApiProblem | null>(null);
  protected readonly saveProblem = signal<ApiProblem | null>(null);
  protected readonly importProblem = signal<string | null>(null);
  protected readonly mapProblem = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly routing = signal(false);
  protected readonly roadSourceDate = signal<string | null>(null);
  protected readonly snapProblem = signal<string | null>(null);
  protected readonly editingLocked = computed(() => this.saving() || this.routing());
  protected readonly route = signal<AdminTransitRoute | null>(null);
  protected readonly direction = signal<PlanDirection | null>(null);
  protected readonly plan = signal<OperatingPlan | null>(null);
  protected readonly positions = signal<Position[]>([]);
  protected readonly selectedIndex = signal<number | null>(null);
  private readonly roadShape = signal<RoadShape | null>(null);
  protected readonly canonicalPositions = computed(() => this.roadShape()?.geometry ?? this.positions());
  protected readonly undoStack = signal<RouteDraft[]>([]);
  protected readonly redoStack = signal<RouteDraft[]>([]);
  protected readonly validation = computed(() => validatePositions(this.canonicalPositions()));
  protected readonly dirty = computed(() => {
    const original = this.direction()?.geometry.coordinates ?? [];
    return !samePositions(this.canonicalPositions(), original);
  });
  protected readonly selectedPosition = computed(() => {
    const index = this.selectedIndex();
    return index === null ? null : (this.positions()[index] ?? null);
  });
  protected readonly breadcrumbs = computed(() => {
    const route = this.route();
    const direction = this.direction();
    return [
      { label: 'Transit Network' },
      { label: 'Routes & directions', link: '/transit/routes' },
      { label: route?.routeCode ?? 'Route', link: route ? `/transit/routes/${route.id}` : undefined },
      { label: this.plan()?.name ?? 'Operating plan' },
      { label: this.creating() ? 'New direction' : `${direction?.directionLabel ?? 'Direction'} geometry` },
    ];
  });
  protected readonly maxPositions = MAX_POSITIONS;

  private map: Map | null = null;
  private mapReady = false;
  private pendingPlace: MapPlace | null = null;
  private markers: Marker[] = [];
  private insertionMarker: Marker | null = null;
  private originActionMarker: Marker | null = null;
  private projectedPositions: { x: number; y: number }[] | null = null;

  @ViewChild('mapHost')
  set mapHost(host: ElementRef<HTMLDivElement> | undefined) {
    if (!host) { this.disposeMap(); return; }
    if (!this.map && this.mapEnabled) this.initializeMap(host.nativeElement);
  }

  constructor() {
    this.form.controls.destinationName.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(value => {
      if (!this.creating() || this.saving() || this.state() !== 'ready') return;
      const control = this.form.controls.directionLabel;
      if (control.value.trim() && control.value !== this.generatedDirection) return;
      this.generatedDirection = value.trim() ? `To ${value.trim()}`.slice(0, 120) : '';
      control.setValue(this.generatedDirection);
    });
    effect(() => {
      const routeId = this.routeId(), directionId = this.directionId(), planId = this.planId();
      untracked(() => {
        this.created = false;
        this.draftEpoch++; this.routing.set(false); this.roadShape.set(null); this.snapProblem.set(null);
        this.resetEndpointLookups();
        this.form.reset({ directionLabel: '', originName: '', destinationName: '', corridorM: 100 });
        this.positions.set([]); this.selectedIndex.set(null);
        this.undoStack.set([]); this.redoStack.set([]);
        this.load(routeId, directionId, planId);
      });
    });
    if (this.mapEnabled) void this.loadRoadNetwork();
  }

  private async loadRoadNetwork(): Promise<void> {
    const session = await this.networks.open();
    if (this.destroyed) { session?.close(); return; }
    this.roadSession = session;
    this.roadSourceDate.set(session?.active.sourceDate ?? null);
    if (session && this.state() === 'ready' && !this.dirty() && !this.undoStack().length && !this.redoStack().length) {
      this.installSaved(this.direction()?.geometry.coordinates ?? []);
      this.renderMap();
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true; this.draftEpoch++; this.roadSession?.close();
    this.resetEndpointLookups();
    this.disposeMap();
  }

  private disposeMap(): void {
    clearTimeout(this.mapFallbackTimer);
    this.cancelOriginExtension();
    this.hideInsertion();
    this.projectedPositions = null;
    this.markers.forEach((marker) => marker.remove());
    this.markers = [];
    this.map?.remove();
    this.map = null; this.mapReady = false; this.pendingPlace = null;
  }

  hasUnsavedChanges(): boolean {
    return !this.created && (this.dirty() || this.routing() || (this.creating() && this.form.dirty));
  }

  protected load(routeId = this.routeId(), directionId = this.directionId(), planId = this.planId()): void {
    this.request?.unsubscribe();
    this.draftEpoch++; this.routing.set(false); this.snapProblem.set(null);
    this.route.set(null); this.direction.set(null); this.plan.set(null);
    this.state.set('loading'); this.problem.set(null);
    if (!routeId || !planId) { this.state.set('not-found'); return; }
    this.request = forkJoin({ routes: this.service.listRoutes(), response: this.planService.get(routeId, planId) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ routes, response }) => {
          const route = routes.find(candidate => candidate.id === routeId) ?? null;
          const plan = response.plan;
          const direction = plan.directions.find(candidate => candidate.id === directionId) ?? null;
          if (!route || plan.routeId !== routeId || plan.id !== planId || (!this.creating() && !direction)) {
            this.state.set('not-found');
            return;
          }
          this.route.set(route); this.plan.set(plan);
          if (plan.status !== 'DRAFT' || response.livePlanId === plan.id) {
            this.state.set('denied');
            return;
          }
          this.direction.set(direction);
          this.installSaved(direction?.geometry.coordinates ?? []);
          this.selectedIndex.set(direction?.geometry.coordinates.length ? 0 : null);
          this.undoStack.set([]); this.redoStack.set([]);
          this.state.set('ready');
          queueMicrotask(() => this.renderMap(true));
        },
        error: (error: unknown) => {
          const problem = toApiProblem(error);
          this.problem.set(problem);
          this.state.set(problem.status === 403 ? 'denied' : problem.status === 404 ? 'not-found' : 'error');
        },
      });
  }

  protected select(index: number): void {
    this.cancelOriginExtension();
    if (index < 0 || index >= this.positions().length) return;
    this.selectedIndex.set(index);
    this.renderMarkers();
  }

  protected selectPrevious(): void {
    const index = this.selectedIndex() ?? 0;
    this.select(Math.max(0, index - 1));
  }

  protected selectNext(): void {
    const index = this.selectedIndex() ?? -1;
    this.select(Math.min(this.positions().length - 1, index + 1));
  }

  protected updateSelected(longitudeValue: string, latitudeValue: string): void {
    const index = this.selectedIndex();
    if (index === null) return;
    const position = this.parseCoordinate(longitudeValue, latitudeValue);
    if (position) this.mutate(movePosition(this.positions(), index, position));
  }

  protected appendCoordinate(longitude: string, latitude: string): void {
    const point = this.parseCoordinate(longitude, latitude);
    if (point) this.addWaypoint(point);
  }

  private parseCoordinate(longitude: string, latitude: string): Position | null {
    const lng = Number(longitude), lat = Number(latitude);
    const valid = longitude.trim() && latitude.trim() && Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90;
    this.coordinateProblem.set(valid ? null : 'Enter valid longitude (-180 to 180) and latitude (-90 to 90).');
    return valid ? [lng, lat] : null;
  }

  protected addWaypoint(point: Position): void {
    if (this.editingLocked() || this.positions().length >= MAX_POSITIONS) return;
    this.mutate(appendPosition(this.positions(), point), true, this.positions().length);
  }

  protected clear(): void {
    if (this.editingLocked()) return;
    this.mutate([], false, null, true);
  }

  protected fit(): void { this.renderMap(true); }

  protected focusPlace(place: MapPlace): void {
    if (this.saving() || !placeCamera(place)) return;
    this.hideInsertion();
    if (!this.mapReady) { this.pendingPlace = place; return; }
    const map = this.map;
    if (!map) return;
    const camera = placeCamera(place)!;
    if ('bounds' in camera) map.fitBounds(camera.bounds, { padding: 40, maxZoom: 17, duration: 700 });
    else map.flyTo({ ...camera, speed: 1.4 });
  }

  private onMapReady(): void {
    const place = this.pendingPlace;
    this.pendingPlace = null;
    this.mapReady = true;
    this.renderMap(!place);
    if (place) this.focusPlace(place);
  }

  protected removeSelected(): void {
    const index = this.selectedIndex();
    if (index === null) return;
    const next = removePosition(this.positions(), index);
    this.mutate(next, true, next.length ? Math.min(index,next.length-1) : null);
  }

  protected undo(): void {
    this.cancelOriginExtension();
    const previous = this.undoStack().at(-1);
    if (!previous || this.editingLocked()) return;
    this.redoStack.update(stack => [...stack,this.snapshot()]);
    this.undoStack.update(stack => stack.slice(0,-1));
    this.restore(previous);
  }

  protected redo(): void {
    this.cancelOriginExtension();
    const next = this.redoStack().at(-1);
    if (!next || this.editingLocked()) return;
    this.undoStack.update(stack => [...stack,this.snapshot()]);
    this.redoStack.update(stack => stack.slice(0,-1));
    this.restore(next);
  }

  protected reset(): void {
    if (this.editingLocked()) return;
    const original=clonePositions(this.direction()?.geometry.coordinates??[]);
    if (samePositions(original,this.canonicalPositions())) return;
    const restored=this.roadSession?savedRoadDraft(original):{anchors:original,shape:null};
    this.applyDraft(restored.anchors,restored.shape,restored.anchors.length?0:null);
    this.renderMap(true);
  }

  protected async importFile(event: Event): Promise<void> {
    this.importProblem.set(null);
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file || this.editingLocked()) return;
    if (file.size > MAX_GEOJSON_BYTES) {
      this.importProblem.set('The GeoJSON file exceeds the 1 MiB import limit.');
      return;
    }
    try {
      const parsed = parseLineStringGeoJson(JSON.parse(await file.text()) as unknown);
      // A Save may have started while the file was being read; mutate() refuses edits during Save.
      if (this.editingLocked()) {
        this.importProblem.set('The import was not applied because a save started. Import again after it finishes.');
        return;
      }
      const draft=this.roadSession?savedRoadDraft(parsed):{anchors:parsed,shape:null};
      this.applyDraft(draft.anchors,draft.shape,0);
      this.renderMap(true);
    } catch (error) {
      this.importProblem.set(error instanceof Error ? error.message : 'The GeoJSON file could not be read.');
    }
  }

  /**
   * E8-01: the draft is locked from the moment Save starts (including the confirmation dialog) until
   * the request settles, so a late response cannot overwrite newer edits. The submitted geometry is
   * captured once; a response only replaces the draft if the draft still equals that snapshot.
   */
  protected save(): void {
    if (this.creating()) { this.create(); return; }
    const direction = this.direction();
    const route = this.route();
    const plan = this.plan();
    if (this.editingLocked() || this.state() !== 'ready' || !direction || !route || !plan || plan.status !== 'DRAFT' || !this.dirty() || !this.validation().valid) return;

    const submitted = clonePositions(this.canonicalPositions());
    this.saveProblem.set(null);
    this.setSaving(true);
    this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, { data: {
      title: 'Save draft route line?',
      message: `Save the edited line for ${direction.directionLabel} in ${plan.name}. It does not change live service.`,
      confirmLabel: 'Save draft line',
    } }).afterClosed().pipe(
        filter((confirmed) => confirmed === true),
        switchMap(() => this.progress.run(() => this.planService.updateDirection(route.id, plan.id, direction.id, plan.revision, { geometry: asLineString(submitted) }))),
        // Runs on success, failure, cancelled confirmation, and destroy (takeUntilDestroyed unsubscribes).
        finalize(() => this.setSaving(false)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: (response) => {
          const saved = response.plan.directions.find(item => item.id === direction.id);
          if (!saved || response.plan.id !== plan.id || response.plan.routeId !== route.id) {
            this.reportSaveProblem({status:0,code:'CLIENT_ERROR',message:'Saved plan direction did not match the editor. Reload the draft.'});
            return;
          }
          this.plan.set(response.plan);
          this.direction.set(saved);
          if (samePositions(this.canonicalPositions(), submitted)) {
            if (!this.roadShape() || !samePositions(saved.geometry.coordinates, submitted)) this.installSaved(saved.geometry.coordinates);
            this.undoStack.set([]);
            this.redoStack.set([]);
            this.snackBar.open('Draft route line saved.', 'Dismiss', { duration: 5000 });
          } else {
            // Defensive: never discard a newer draft; the saved line becomes the new baseline only.
            this.snackBar.open('Route line saved. Newer unsaved edits were kept.', 'Dismiss', { duration: 5000 });
          }
          this.renderMap(true);
        },
        error: (error: unknown) => this.reportSaveProblem(toApiProblem(error)),
      });
  }

  private create(): void {
    const route = this.route();
    const plan = this.plan();
    if (this.editingLocked() || this.created || this.state() !== 'ready' || !route || !plan || plan.status !== 'DRAFT' || route.id !== this.routeId()) return;
    this.saveProblem.set(null);
    this.form.markAllAsTouched();
    if (this.form.invalid || !this.validation().valid) return;
    const value = this.form.getRawValue();
    if (plan.directions.some(d => d.directionLabel === value.directionLabel.trim())) {
      this.form.controls.directionLabel.setErrors({ duplicate: true });
      return;
    }
    const input = { directionLabel: value.directionLabel.trim(), originName: value.originName.trim(),
      destinationName: value.destinationName.trim(), corridorM: value.corridorM, geometry: asLineString(this.canonicalPositions()) };
    this.setSaving(true);
    this.form.disable();
    this.progress.run(() => this.planService.createDirection(route.id, plan.id, plan.revision, input)).pipe(
      finalize(() => { if (this.form.disabled) this.form.enable(); this.setSaving(false); }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.created = true;
        this.snackBar.open('Draft direction created.', 'Dismiss', { duration: 5000 });
        void this.router.navigate(['/transit/routes', route.id], { queryParams: { planId: plan.id } });
      },
      error: (error: unknown) => {
        this.form.enable();
        this.reportSaveProblem(toApiProblem(error));
      },
    });
  }

  private reportSaveProblem(problem: ApiProblem): void {
    this.saveProblem.set(problem);
    const epoch = this.draftEpoch;
    openSaveError(this.dialog, this.destroyRef, problem,
      this.creating() ? 'Direction not created' : 'Route line not saved',
      () => epoch === this.draftEpoch && this.saveProblem() === problem);
  }

  protected close(): void {
    const route = this.route();
    void this.router.navigate(route ? ['/transit/routes', route.id] : ['/transit/routes'], route && this.planId() ? { queryParams: { planId: this.planId() } } : {});
  }

  private setSaving(saving: boolean): void {
    this.saving.set(saving);
    if (saving) { this.cancelOriginExtension(); this.hideInsertion(); }
    this.markers.forEach((marker) => marker.setDraggable(!saving));
  }

  private resetEndpointLookups(): void {
    for (const field of ['originName', 'destinationName'] as const) {
      this.endpointLookups[field].request?.unsubscribe();
      this.endpointLookups[field] = emptyEndpoint();
    }
    this.endpointCache.clear();
    this.generatedDirection = '';
    this.endpointNotices.set({ originName: '', destinationName: '' });
  }

  private syncEndpointLabels(): void {
    // Existing direction geometry edits keep their saved labels; the creation
    // form alone owns direction metadata. Use the committed (possibly snapped) anchors.
    if (!this.creating() || this.state() !== 'ready') return;
    const anchors = this.positions();
    this.lookupEndpoint('originName', anchors[0]);
    this.lookupEndpoint('destinationName', anchors.length > 1 ? anchors.at(-1) : undefined);
  }

  private lookupEndpoint(field: Endpoint, position?: Position): void {
    const state = this.endpointLookups[field];
    const key = position ? position.map(value => value.toFixed(6)).join(',') : null;
    if (key === state.point) return;
    state.request?.unsubscribe();
    state.point = key;
    this.endpointNotices.update(notices => ({ ...notices, [field]: '' }));
    const control = this.form.controls[field];
    // Non-empty custom values (typing, autocomplete or the picker) are never overwritten.
    if (control.value.trim() && control.value !== state.generated) return;
    state.generated = '';
    control.setValue('');
    if (!position || !key) return;
    const [lng, lat] = position;
    const write = (name: string) => {
      if (this.destroyed || this.saving() || state.point !== key || control.value.trim()) return;
      state.generated = name.trim().slice(0, 160);
      control.setValue(state.generated);
    };
    const cached = this.endpointCache.get(key);
    if (cached) { write(cached); return; }
    const notice = (value: string) => this.endpointNotices.update(notices => ({ ...notices, [field]: value }));
    if (lat < 4 || lat > 21.5 || lng < 116 || lng > 127) {
      notice('Enter the endpoint name manually.');
      return;
    }
    notice('Finding nearby place…');
    // A route is commonly drawn by appending many points. Only resolve
    // endpoints after a quiet interval; rapid drops cancel the pending lookup.
    state.request = timer(900).pipe(switchMap(() => this.http.get<{ place: MapPlace | null }>(
      `${this.api}/places/reverse`, { params: { lat: lat.toFixed(6), lng: lng.toFixed(6) } },
    )), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ place }) => {
        const name = typeof place?.name === 'string' ? place.name.trim() : '';
        if (name) {
          if (this.endpointCache.size >= 32) this.endpointCache.delete(this.endpointCache.keys().next().value!);
          this.endpointCache.set(key, name);
          write(name);
        }
        notice(name ? '' : 'No nearby place found. Enter the name manually.');
      },
      error: () => notice('Place lookup unavailable. Enter the name manually.'),
    });
  }

  private snapshot(): RouteDraft { return {anchors:clonePositions(this.positions()),shape:cloneShape(this.roadShape())}; }
  private restore(draft:RouteDraft):void {
    this.positions.set(clonePositions(draft.anchors));this.roadShape.set(cloneShape(draft.shape));
    this.snapProblem.set(null);this.clampSelection();this.syncEndpointLabels();this.renderMap();
  }
  private installSaved(geometry:Position[]):void {
    const draft=this.roadSession?savedRoadDraft(geometry):{anchors:clonePositions(geometry),shape:null};
    this.positions.set(draft.anchors);this.roadShape.set(draft.shape);this.clampSelection();
  }
  private applyDraft(next:Position[],shape:RoadShape|null,selection:number|null=this.selectedIndex()):void {
    const nextGeometry=shape?.geometry??next;
    if (samePositions(next,this.positions())&&samePositions(nextGeometry,this.canonicalPositions())) {this.renderMap();return;}
    if(nextGeometry.length>MAX_POSITIONS) {this.snapProblem.set('The route exceeds the geometry point limit.');this.renderMap();return;}
    this.undoStack.update(stack=>[...stack.slice(-99),this.snapshot()]);
    this.redoStack.set([]);
    this.positions.set(clonePositions(next));this.roadShape.set(cloneShape(shape));
    this.selectedIndex.set(selection);this.clampSelection();this.syncEndpointLabels();this.renderMap();
  }

  /** Drop/drag release routes in the worker; manual coordinates/import preserve explicit geometry. */
  private mutate(next: Position[], shouldSnap=false,selection:number|null=this.selectedIndex(),replaceShape=false): void {
    if (this.editingLocked()) { this.renderMarkers(); return; }
    this.cancelOriginExtension();this.snapProblem.set(null);
    if (samePositions(next,this.positions())) {this.renderMap();return;}
    const manual=replaceShape?null:manualShape(this.positions(),this.roadShape(),next);
    const session=this.roadSession;
    if(!shouldSnap||!session||!next.length){this.applyDraft(next,manual,selection);return;}
    const previous=clonePositions(this.positions()),previousShape=cloneShape(this.roadShape());
    const span=roadEditSpan(previous,next);
    if(!span){this.applyDraft(next,manual,selection);return;}
    const local=next.slice(span.start,span.end);
    if(local.length>150){this.applyDraft(next,manual,selection);return;}
    const epoch=this.draftEpoch;
    this.routing.set(true);
    this.renderMap();
    const retainManual=(notice:string|null)=>{
      this.routing.set(false);
      this.applyDraft(next,manual,selection);
      if(notice)this.snapProblem.set(notice);
    };
    void session.route(clonePositions(local)).then(match=>{
      if(this.destroyed||epoch!==this.draftEpoch)return;
      if(!match.covered){retainManual(null);return;}
      const merged=match.route?mergeRoadEdit(previous,previousShape,next,span,match.route,MAX_POSITIONS):null;
      if(!merged){
        retainManual('Waypoint retained as placed. No safe connected road match for this edit.');
        return;
      }
      this.routing.set(false);
      this.applyDraft(merged.draft.anchors,merged.draft.shape,selection);
      if(merged.manualConnector)this.snapProblem.set('Road correction applied. Existing waypoints were kept; short connections to them remain manual.');
    }).catch(()=>{
      if(this.destroyed||epoch!==this.draftEpoch)return;
      retainManual('Waypoint retained as placed. Road correction did not complete.');
      this.roadSession?.close();this.roadSession=null;this.roadSourceDate.set(null);this.renderMap();
    });
  }

  private clampSelection(): void {
    const index = this.selectedIndex();
    const lastIndex = this.positions().length - 1;
    if (lastIndex < 0) this.selectedIndex.set(null);
    else if (index === null || index > lastIndex) this.selectedIndex.set(lastIndex);
  }

  private initializeMap(container: HTMLDivElement): void {
    try {
      // Keep the worker same-origin and CSP-compatible in Angular/Vite production and development builds.
      maplibregl.setWorkerUrl('/assets/maplibre/maplibre-gl-worker.mjs');
      const map = new maplibregl.Map({
        container,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: [123.885, 10.3],
        zoom: 11,
        attributionControl: false,
        transformRequest: (url) => new URL(url, window.location.href).origin === 'https://tiles.openfreemap.org'
          ? { url, referrerPolicy: 'no-referrer', credentials: 'same-origin' } : { url },
      });
      this.map = map;
      map.addControl(new maplibregl.NavigationControl(), 'top-right');
      map.addControl(new maplibregl.AttributionControl({ compact: true }));
      map.on('error', () => {
        if (this.map === map) this.mapProblem.set('Basemap or map resources unavailable. Verify street alignment before saving; precise coordinates and GeoJSON import remain available.');
      });
      map.on('style.load', () => this.onMapReady());
      map.on('load', () => { clearTimeout(this.mapFallbackTimer); if (!this.mapReady) this.onMapReady(); });
      this.mapFallbackTimer = setTimeout(() => {
        if (this.map !== map || map.isStyleLoaded()) return;
        this.mapProblem.set('Basemap unavailable. The blank geometry canvas remains usable; use surveyed coordinates or import and verify street alignment before saving.');
        this.mapReady = false; map.setStyle(EMPTY_MAP_STYLE);
      }, 12000);
      map.on('movestart', () => { this.projectedPositions = null; this.hideInsertion(); });
      map.on('move', () => { this.projectedPositions = null; });
      map.on('mouseout', () => this.hideInsertion());
      map.on('mousemove', (event: MapMouseEvent) => this.originExtension() === 'armed' ? this.previewOrigin(event) : this.previewInsertion(event));
      map.on('click', (event: MapMouseEvent) => this.editAtMapPoint(event));
    } catch {
      this.mapProblem.set('The interactive map could not start. Coordinate controls and GeoJSON import remain available.');
    }
  }

  protected cancelOriginExtension(): void {
    if (this.originExtension() === 'hidden' && !this.originActionMarker) return;
    this.originExtension.set('hidden');
    this.originActionMarker?.remove();
    this.originActionMarker = null;
    this.hideInsertion();
  }

  private showOriginExtension(): void {
    if (this.editingLocked() || !this.positions().length || this.positions().length >= MAX_POSITIONS) return;
    this.originExtension.set('ready');
    this.renderOriginAction();
  }

  private renderOriginAction(): void {
    this.originActionMarker?.remove();
    this.originActionMarker = null;
    const origin = this.positions()[0];
    if (!this.map || !this.mapReady || !origin || this.editingLocked() || this.originExtension() === 'hidden') return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'geometry-origin-action';
    const armed = this.originExtension() === 'armed';
    button.textContent = armed ? 'Cancel' : '+ Add new origin';
    button.title = armed ? 'Cancel adding a new origin' : 'Add new origin';
    button.setAttribute('aria-label', button.title);
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (this.editingLocked()) return;
      if (this.originExtension() === 'armed') { this.cancelOriginExtension(); return; }
      this.hideInsertion();
      this.originExtension.set('armed');
      this.renderOriginAction();
    });
    this.originActionMarker = new maplibregl.Marker({element: button, anchor: 'left', offset: [22,-22]})
      .setLngLat(origin).addTo(this.map);
  }

  private previewOrigin(event: MapMouseEvent): void {
    const map = this.map;
    if (!map || map.isMoving() || this.editingLocked()) { this.hideInsertion(); return; }
    const point = event.lngLat.wrap();
    if (!Number.isFinite(point.lng) || !Number.isFinite(point.lat)) { this.hideInsertion(); return; }
    if (!this.insertionMarker) {
      const marker = document.createElement('div');
      marker.className = 'geometry-origin-preview';
      marker.textContent = '+';
      marker.setAttribute('aria-hidden', 'true');
      this.insertionMarker = new maplibregl.Marker({element: marker}).setLngLat(point).addTo(map);
    } else this.insertionMarker.setLngLat(point);
    map.getCanvas().style.cursor = 'copy';
  }

  private insertionAt(event: MapMouseEvent) {
    const map = this.map;
    if (!map || !this.mapReady || this.editingLocked() || this.positions().length >= MAX_POSITIONS) return null;
    this.projectedPositions ??= this.canonicalPositions().map(point => map.project(point));
    return nearestSegment(this.projectedPositions, event.point, 12);
  }

  private hideInsertion(): void {
    this.insertionMarker?.remove();
    this.insertionMarker = null;
    if (this.map) this.map.getCanvas().style.cursor = '';
  }

  private previewInsertion(event: MapMouseEvent): void {
    const map = this.map;
    if (!map || map.isMoving()) { this.hideInsertion(); return; }
    const hit = this.insertionAt(event);
    if (!hit) { this.hideInsertion(); return; }
    const point = map.unproject([hit.x, hit.y]).wrap();
    if (!this.insertionMarker) {
      const element = document.createElement('div');
      element.className = 'geometry-insertion';
      element.textContent = '+';
      element.setAttribute('aria-hidden', 'true');
      this.insertionMarker = new maplibregl.Marker({ element }).setLngLat(point).addTo(map);
    } else this.insertionMarker.setLngLat(point);
    map.getCanvas().style.cursor = 'copy';
  }

  private editAtMapPoint(event: MapMouseEvent): void {
    if (this.editingLocked() || this.positions().length >= MAX_POSITIONS) return;
    if (this.originExtension() === 'armed') {
      const point = event.lngLat.wrap();
      const position: Position = [point.lng, point.lat];
      if (!position.every(Number.isFinite) || Math.abs(position[0]) > 180 || Math.abs(position[1]) > 90) return;
      if (samePositions([position], [this.positions()[0]])) return;
      this.mutate(insertPosition(this.positions(), 0, position), true, 0);
      return;
    }
    const hit = this.insertionAt(event);
    const point = hit && this.map ? this.map.unproject([hit.x, hit.y]).wrap() : event.lngLat.wrap();
    const { lng, lat } = point;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) return;
    this.hideInsertion();
    if (hit) {
      const index=insertionAnchorIndex(this.roadShape(),hit.index);
      this.mutate(insertPosition(this.positions(), index, [lng, lat]), true,index);
    } else this.addWaypoint([lng, lat]);
  }

  private renderMap(fit = false): void {
    const map = this.map;
    if (!map || !this.mapReady) return;
    this.projectedPositions = null;
    this.hideInsertion();
    const official = asLineString(this.direction()?.geometry.coordinates ?? []);
    const draft = asLineString(this.canonicalPositions());
    this.setLine('official-line', official, '#59636d', 6, 0.45);
    this.setLine('draft-line', draft, this.route()?.routeColorHex ?? '#0054e9', 4, 0.95);
    this.renderMarkers();
    if (fit && this.positions().length) {
      const bounds = new LngLatBounds();
      this.canonicalPositions().forEach((position) => bounds.extend(position));
      if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 64, maxZoom: 16, duration: 0 });
    }
  }

  private setLine(id: string, geometry: ReturnType<typeof asLineString>, color: string, width: number, opacity: number): void {
    const map = this.map!;
    const data = geometry.coordinates.length >= 2
      ? { type: 'Feature' as const, properties: {}, geometry }
      : { type: 'FeatureCollection' as const, features: [] };
    const source = map.getSource(id) as GeoJSONSource | undefined;
    if (source) source.setData(data);
    else {
      map.addSource(id, { type: 'geojson', data });
      map.addLayer({ id, type: 'line', source: id, paint: { 'line-color': color, 'line-width': width, 'line-opacity': opacity } });
    }
  }

  private renderMarkers(): void {
    if (!this.map || !this.mapReady) return;
    this.markers.forEach((marker) => marker.remove());
    this.markers = this.positions().map((position, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `geometry-vertex${index === this.selectedIndex() ? ' selected' : ''}${index === 0 ? ' origin' : ''}${this.positions().length > 1 && index === this.positions().length - 1 ? ' destination' : ''}`;
      const endpoint = index === 0 ? ` Origin: ${this.direction()?.originName ?? this.form.controls.originName.value}.` : index === this.positions().length - 1 ? ` Destination: ${this.direction()?.destinationName ?? this.form.controls.destinationName.value}.` : '';
      button.setAttribute('aria-label', `Waypoint ${index + 1}.${endpoint}`);
      button.title = `Waypoint ${index + 1}${endpoint}`;
      if (index === 0 || index === this.positions().length - 1 || this.positions().length <= 99) {
        button.textContent = index === 0 ? 'A' : index === this.positions().length - 1 ? 'B' : String(index + 1);
        button.style.fontSize = '9px';
        button.style.fontWeight = '600';
        button.style.lineHeight = '1';
      }
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        const closeOriginAction = index === 0 && this.originExtension() !== 'hidden';
        this.select(index);
        if (index === 0 && !closeOriginAction) this.showOriginExtension();
      });
      button.addEventListener('keydown', (event) => {
        if (event.key !== 'Delete' && event.key !== 'Backspace') return;
        event.preventDefault();
        event.stopPropagation();
        if (!this.editingLocked()) { this.selectedIndex.set(index); this.removeSelected(); }
      });
      const endpointPin = index === 0 || index === this.positions().length - 1;
      const marker = new maplibregl.Marker({ element: button, draggable: !this.editingLocked(),
        ...(endpointPin ? { anchor: 'bottom' as const, offset: [0, -7] as [number, number] } : {}) }).setLngLat(position).addTo(this.map!);
      marker.on('dragstart', () => { this.cancelOriginExtension(); this.hideInsertion(); });
      marker.on('drag', () => {
        if (this.editingLocked()) return;
        const point = marker.getLngLat().wrap();
        const next=movePosition(this.positions(), index, [point.lng, point.lat]);
        const draft = asLineString(manualShape(this.positions(),this.roadShape(),next)?.geometry??next);
        this.setLine('draft-line', draft, this.route()?.routeColorHex ?? '#0054e9', 4, 0.95);
      });
      marker.on('dragend', () => {
        const point = marker.getLngLat().wrap();
        this.mutate(movePosition(this.positions(), index, [point.lng, point.lat]),true,index);
      });
      return marker;
    });
    this.renderOriginAction();
  }
}
