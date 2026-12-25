import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { SaveErrorDialog } from '../../shared/ui/save-error-dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { provideRouter } from '@angular/router';
import { Observable, Subject, of } from 'rxjs';

import { apiError, direction, transitRoute } from '../../../testing/fixtures';
import { Position } from './geometry-editor.utils';
import { GEOMETRY_MAP_ENABLED, GeometryEditorPage } from './geometry-editor.page';
import { PLAN_ID, PLAN_ROUTE_ID, PLAN_URL, planDirection, planResponse } from './operating-plan.fixtures';
import { MapPlace } from './map-place-search';

const LIST = '/api/admin/transit-routes';
const PATCH = `${PLAN_URL}/${PLAN_ID}/directions/${planDirection().id}`;

describe('GeometryEditorPage', () => {
  let fixture: ComponentFixture<GeometryEditorPage>;
  let http: HttpTestingController;
  let confirm: boolean;
  let dialogResult: () => Observable<boolean>;

  beforeEach(async () => {
    confirm = true;
    dialogResult = () => of(confirm);
    TestBed.configureTestingModule({
      imports: [GeometryEditorPage],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: GEOMETRY_MAP_ENABLED, useValue: false },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => dialogResult() }) } },
        { provide: MutationProgress, useValue: { run: (action: () => unknown) => action() } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(GeometryEditorPage);
    fixture.componentRef.setInput('routeId', PLAN_ROUTE_ID);
    fixture.componentRef.setInput('planId', PLAN_ID);
    fixture.componentRef.setInput('directionId', planDirection().id);
    await fixture.whenStable();
    http.expectOne(LIST).flush({ routes: [transitRoute()] });
    http.expectOne(`${PLAN_URL}/${PLAN_ID}`).flush(planResponse());
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  it('uses the exact plan revision, never canonical assignment or geometry paths, and retains draft on conflict', async () => {
    page().selectedIndex.set(1);
    changeSelected(0.001, 0);
    page().save();
    const req = http.expectOne(PATCH);
    expect(req.request.body.expectedRevision).toBe(1);
    http.expectNone(r => r.url.includes('/admin/route-directions/'));
    req.flush(apiError('PLAN_REVISION_CONFLICT', 'Draft changed', 'req-revision'), { status:409, statusText:'Conflict' });
    await fixture.whenStable();
    expect(page().dirty()).toBe(true);
    expect(page().saving()).toBe(false);
    expect(page().saveProblem()?.message).toContain('Draft changed');
  });

  it('keeps a geometry edit unsaved and displays a duplicate error only after saving', async () => {
    const open = vi.spyOn(TestBed.inject(MatDialog), 'open');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Cannot save this direction');
    page().selectedIndex.set(1);
    changeSelected(.001,0);
    page().save();
    http.expectOne(PATCH).flush(apiError('VALIDATION_ERROR','Cannot save this direction: existing direction “To Urgello” overlaps it.','req-overlap'),{status:400,statusText:'Invalid'});
    await fixture.whenStable();
    expect(page().dirty()).toBe(true);
    expect(page().saving()).toBe(false);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cannot save this direction');
    expect(open).toHaveBeenCalledWith(SaveErrorDialog, expect.objectContaining({ role:'alertdialog', data:expect.objectContaining({title:'Route line not saved',requestId:'req-overlap'}) }));
    expect((fixture.nativeElement as HTMLElement).querySelector('app-feedback-alert.tone-error')).not.toBeNull();
  });

  const page = () => fixture.componentInstance as unknown as {
    positions: () => Position[];
    dirty: () => boolean;
    validation: () => { valid: boolean };
    selectedIndex: { (): number; set(value: number): void };
    removeSelected(): void;
    undo(): void;
    redo(): void;
    save(): void;
    saveProblem: () => { message: string } | null;
    saving: () => boolean;
    reset(): void;
    updateSelected(longitude: string, latitude: string): void;
    importFile(event: Event): Promise<void>;
    importProblem: () => string | null;
    direction: () => { geometry: { coordinates: Position[] } } | null;
  };
  function changeSelected(dx: number, dy: number) {
    const point = page().positions()[page().selectedIndex()];
    page().updateSelected(String(point[0] + dx), String(point[1] + dy));
  }
  const positionsSignal = () =>
    (fixture.componentInstance as unknown as { positions: { set(v: Position[]): void } }).positions;
  const fileEvent = (text: string) =>
    ({ target: { files: [new File([text], 'line.geojson', { type: 'application/geo+json' })], value: 'x' } }) as unknown as Event;
  const lineGeoJson = JSON.stringify({ type: 'LineString', coordinates: [[123.8, 10.2], [123.81, 10.21]] });

  /** Every user-reachable edit path: coordinates, remove, undo, redo, reset. */
  function attemptAllEdits() {
    page().selectedIndex.set(0);
    changeSelected(0.01, 0.01);
    page().updateSelected('120', '14');
    page().removeSelected();
    page().undo();
    page().redo();
    page().reset();
  }

  it('focuses the whole selected place without editing or clearing the route draft', () => {
    const editor = fixture.componentInstance as unknown as {
      map: {fitBounds: ReturnType<typeof vi.fn>; flyTo: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn>; getCanvas: () => HTMLCanvasElement};
      mapReady: boolean; focusPlace(place: MapPlace): void;
    };
    editor.map = {fitBounds: vi.fn(), flyTo: vi.fn(), remove: vi.fn(), getCanvas: () => document.createElement("canvas")};
    editor.mapReady = true;
    const original = page().positions();
    editor.focusPlace({id:'osm:R:1', name:'Cebu City', label:'Cebu City', lat:10.3, lng:123.9,
      viewport:{kind:'city',bounds:[123.8,10.2,124,10.4]}});
    expect(editor.map.fitBounds).toHaveBeenCalledWith([[123.8,10.2],[124,10.4]], expect.objectContaining({padding:40}));
    expect(page().positions()).toEqual(original);
    expect(page().dirty()).toBe(false);
    editor.focusPlace({id:'osm:N:1', name:'Parkmall', label:'Parkmall', lat:10.3, lng:123.9});
    expect(editor.map.flyTo).toHaveBeenCalledWith(expect.objectContaining({center:[123.9,10.3],zoom:16}));
    expect(page().positions()).toEqual(original);
    http.expectNone(PATCH);
  });

  it('inserts a map click into the selected segment, keeps endpoints, and undoes it', () => {
    const editor = fixture.componentInstance as unknown as {
      map: { project: (p: Position) => {x:number;y:number}; unproject: (p: number[]) => {wrap(): {lng:number;lat:number}}; getCanvas: () => HTMLCanvasElement; remove(): void };
      mapReady: boolean; editAtMapPoint(event: unknown):void; renderMap():void;
    };
    const origin = page().positions()[0];
    editor.map = {
      project: p => ({x:(p[0]-origin[0])*1000,y:(p[1]-origin[1])*1000}),
      unproject: p => ({wrap:()=>({lng:origin[0]+p[0]/1000,lat:origin[1]+p[1]/1000})}),
      getCanvas:()=>document.createElement('canvas'), remove:()=>undefined,
    };
    editor.mapReady = true;
    vi.spyOn(editor,'renderMap').mockImplementation(()=>undefined);
    const original = page().positions();
    const [a,b] = original;
    const x = (b[0]-a[0])*500, y = (b[1]-a[1])*500;
    editor.editAtMapPoint({point:{x,y},lngLat:{wrap:()=>({lng:0,lat:0})}});
    expect(page().positions()).toHaveLength(original.length+1);
    expect(page().positions()[0]).toEqual(a);
    expect(page().positions()[1][0]).toBeCloseTo((a[0]+b[0])/2);
    expect(page().positions()[1][1]).toBeCloseTo((a[1]+b[1])/2);
    expect(page().positions().slice(2)).toEqual(original.slice(1));
    page().undo();
    expect(page().positions()).toEqual(original);
  });

  it('prepends a new origin in a single action without changing the existing route order', () => {
    const editor = fixture.componentInstance as unknown as {
      originExtension: {set(value: 'armed'):void; ():string}; editAtMapPoint(event: unknown):void;
    };
    const original = page().positions();
    editor.originExtension.set('armed');
    editor.editAtMapPoint({lngLat:{wrap:()=>({lng:123.85,lat:10.25})}});
    expect(page().positions()).toEqual([[123.85,10.25],...original]);
    expect(editor.originExtension()).toBe('hidden');
    expect(page().selectedIndex()).toBe(0);
    page().undo();
    expect(page().positions()).toEqual(original);
    page().redo();
    expect(page().positions()).toEqual([[123.85,10.25],...original]);
  });

  it('cancels origin placement without changing the route', () => {
    const editor = fixture.componentInstance as unknown as {
      originExtension: {set(value:'armed'):void;():string}; cancelOriginExtension():void;
    };
    const original = page().positions();
    editor.originExtension.set('armed');
    editor.cancelOriginExtension();
    expect(page().positions()).toEqual(original);
    expect(editor.originExtension()).toBe('hidden');
  });

  it('keeps snapped anchors separate from curved geometry and saves the road curve', async () => {
    const editor=fixture.componentInstance as unknown as {
      roadSession: {route: (points:Position[])=>Promise<{covered:boolean; route:{waypoints:Position[];geometry:Position[];legs:Position[][]}}>;close():void};
      addWaypoint(p:Position):void;
      canonicalPositions():Position[];
      routing():boolean;
    };
    const original=page().positions();
    const end:Position=[123.91,10.31],mid:Position=[123.903,10.309];
    const anchors=[...original,end],geometry=[...original,mid,end];
    const local=[original.at(-1)!,end];
    editor.roadSession={route:async points=>{expect(points).toEqual(local);return {covered:true,route:{waypoints:local,geometry:[local[0],mid,end],legs:[[local[0],mid,end]]}};},close:()=>undefined};
    editor.addWaypoint(end);
    expect(editor.routing()).toBe(true);
    await fixture.whenStable();
    expect(page().positions()).toEqual(anchors);
    expect(editor.canonicalPositions()).toEqual(geometry);
    page().undo();
    expect(editor.canonicalPositions()).toEqual(original);
    page().redo();
    expect(editor.canonicalPositions()).toEqual(geometry);
    page().save();
    const request=http.expectOne(PATCH);
    expect(request.request.body.geometry.coordinates).toEqual(geometry);
    request.flush(planResponse({ revision:2, directions:[planDirection(direction({geometry:request.request.body.geometry}))] }));
    expect(page().positions()).toEqual(anchors);
    expect(page().dirty()).toBe(false);
  });

  it('retains new map points and allows subsequent moves when the road matcher rejects a segment', async () => {
    const editor=fixture.componentInstance as unknown as {
      roadSession: {route:(points:Position[])=>Promise<{covered:boolean;route:null}>;close():void};
      addWaypoint(p:Position):void;mutate(next:Position[],shouldSnap:boolean,selection:number):void;
      snapProblem():string|null;routing():boolean;
    };
    const original=page().positions();
    const end:Position=[123.91,10.31],changed:Position=[123.912,10.312];
    const calls:Position[][]=[];
    editor.roadSession={route:async points=>{calls.push(points);return {covered:true,route:null};},close:()=>undefined};
    editor.addWaypoint(end);
    await fixture.whenStable();
    expect(page().positions()).toEqual([...original,end]);
    expect(editor.snapProblem()).toContain('retained as placed');
    expect(editor.routing()).toBe(false);
    editor.mutate([...original,changed],true,original.length);
    await fixture.whenStable();
    expect(page().positions()).toEqual([...original,changed]);
    expect(calls).toEqual([[original.at(-1),end],[original.at(-1),changed]]);
    page().undo();
    expect(page().positions()).toEqual([...original,end]);
  });

  it('keeps the edit even when the road worker fails', async () => {
    const editor=fixture.componentInstance as unknown as {
      roadSession: {route:(points:Position[])=>Promise<never>;close():void}|null;
      addWaypoint(p:Position):void;snapProblem():string|null;routing():boolean;
    };
    const original=page().positions(),end:Position=[123.91,10.31];
    editor.roadSession={route:async()=>{throw new Error('timeout');},close:()=>undefined};
    editor.addWaypoint(end);
    await fixture.whenStable();
    expect(page().positions()).toEqual([...original,end]);
    expect(editor.routing()).toBe(false);
    expect(editor.roadSession).toBeNull();
    expect(editor.snapProblem()).toContain('retained as placed');
  });

  it('tracks deterministic draft edits with undo and redo', () => {
    const original = page().positions();
    page().selectedIndex.set(1);
    changeSelected(0.001, 0);
    expect(page().positions()[1][0]).toBeCloseTo(original[1][0] + 0.001);
    expect(page().dirty()).toBe(true);
    page().undo();
    expect(page().positions()).toEqual(original);
    page().redo();
    expect(page().dirty()).toBe(true);
  });

  it('uses labelled Material coordinate inputs and preserves longitude-first editing with a labelled file chooser', async () => {
    page().selectedIndex.set(1);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const coordinates = Array.from(root.querySelectorAll<HTMLInputElement>('fieldset mat-form-field input[matinput][type="number"]'));
    expect(coordinates).toHaveLength(2);
    expect(coordinates[0].closest('mat-form-field')?.textContent).toContain('Longitude');
    expect(coordinates[1].closest('mat-form-field')?.textContent).toContain('Latitude');
    coordinates[0].value = '123.8'; coordinates[1].value = '10.2';
    Array.from(root.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.includes('Apply coordinates'))!.click();
    expect(page().positions()[1]).toEqual([123.8, 10.2]);
    expect(page().dirty()).toBe(true);
    expect(root.querySelector('label[for="geometry-import"]')?.textContent).toContain('Import GeoJSON LineString');
    expect(root.querySelector('input[type="file"]')?.getAttribute('aria-describedby')).toBe('geometry-import-help');
  });

  it('disables validity after removing below two points and can undo the removal', () => {
    page().selectedIndex.set(2);
    page().removeSelected();
    page().removeSelected();
    expect(page().validation().valid).toBe(false);
    page().undo();
    expect(page().validation().valid).toBe(true);
  });

  it('PATCHes only geometry and revision, adopts the server result, and clears the draft', async () => {
    page().selectedIndex.set(1);
    changeSelected(0.001, 0);
    page().save();
    const request = http.expectOne(PATCH);
    expect(request.request.method).toBe('PATCH');
    expect(request.request.body).toEqual({ geometry: expect.any(Object), expectedRevision: 1 });
    const saved = direction({ geometry: request.request.body.geometry });
    request.flush(planResponse({ revision:2, directions: [planDirection(saved)] }));
    await fixture.whenStable();
    expect(page().dirty()).toBe(false);
  });

  it('keeps an unsaved valid draft and surfaces a server or network failure', async () => {
    page().selectedIndex.set(1);
    changeSelected(0.001, 0);
    page().save();
    http.expectOne(PATCH).flush(apiError('CONFLICT', 'Canonical geometry changed', 'req-geo'), {
      status: 409,
      statusText: 'Conflict',
    });
    await fixture.whenStable();
    expect(page().dirty()).toBe(true);
    expect(page().saveProblem()?.message).toBe('Canonical geometry changed');
  });

  describe('E8-01 save concurrency', () => {
    function editAndCapture() {
      page().selectedIndex.set(1);
      changeSelected(0.001, 0);
      return page().positions();
    }

    it('rejects a duplicate Save while one is in flight', () => {
      editAndCapture();
      page().save();
      page().save();
      page().save();
      const request = http.expectOne(PATCH);
      expect(page().saving()).toBe(true);
      request.flush(planResponse({ revision:2, directions:[planDirection(direction({ geometry: request.request.body.geometry }))] }));
      expect(page().saving()).toBe(false);
    });

    it('locks every edit path while the save is pending and submits the captured geometry', async () => {
      const submitted = editAndCapture();
      page().save();
      const request = http.expectOne(PATCH);
      expect(request.request.body.geometry.coordinates).toEqual(submitted);

      attemptAllEdits();
      await page().importFile(fileEvent(lineGeoJson));
      expect(page().positions()).toEqual(submitted);

      request.flush(planResponse({ revision:2, directions:[planDirection(direction({ geometry: request.request.body.geometry }))] }));
      await fixture.whenStable();
      expect(page().positions()).toEqual(submitted);
      expect(page().dirty()).toBe(false);
    });

    it('locks edits while the confirmation dialog is open, and unlocks if it is cancelled', () => {
      const closed = new Subject<boolean>();
      dialogResult = () => closed;
      const submitted = editAndCapture();
      page().save();
      expect(page().saving()).toBe(true);
      attemptAllEdits();
      page().save();
      expect(page().positions()).toEqual(submitted);
      closed.next(false);
      closed.complete();
      http.expectNone(PATCH);
      expect(page().saving()).toBe(false);
      changeSelected(0.001, 0);
      expect(page().positions()).not.toEqual(submitted);
    });

    it('keeps the draft and re-enables editing after a failed save', async () => {
      const submitted = editAndCapture();
      page().save();
      http.expectOne(PATCH).flush(apiError('INTERNAL_ERROR', 'Boom', 'req-x'), { status: 500, statusText: 'Error' });
      await fixture.whenStable();
      expect(page().saving()).toBe(false);
      expect(page().positions()).toEqual(submitted);
      expect(page().dirty()).toBe(true);
      expect((fixture.componentInstance as unknown as { hasUnsavedChanges(): boolean }).hasUnsavedChanges()).toBe(true);
      changeSelected(0.001, 0);
      expect(page().positions()).not.toEqual(submitted);
    });

    it('never discards newer edits when a late success arrives for a superseded draft', async () => {
      const submitted = editAndCapture();
      page().save();
      const request = http.expectOne(PATCH);
      // Simulate a newer draft that bypassed the UI lock (defence in depth).
      const newer: Position[] = submitted.map(([lng, lat]) => [lng + 0.01, lat]);
      positionsSignal().set(newer);
      request.flush(planResponse({ revision:2, directions:[planDirection(direction({ geometry: { type: 'LineString', coordinates: submitted } }))] }));
      await fixture.whenStable();
      expect(page().positions()).toEqual(newer);
      expect(page().direction()?.geometry.coordinates).toEqual(submitted);
      expect(page().dirty()).toBe(true);
    });

    it('does not apply an import that finishes reading after a save started', async () => {
      editAndCapture();
      const importing = page().importFile(fileEvent(lineGeoJson));
      page().save();
      await importing;
      expect(page().importProblem()).toContain('a save started');
      http.expectOne(PATCH).flush(planResponse({revision:2}));
    });

    it('cancels the request and applies nothing when destroyed during a save', () => {
      editAndCapture();
      page().save();
      const request = http.expectOne(PATCH);
      fixture.destroy();
      expect(request.cancelled).toBe(true);
    });
  });

  describe('E8-02 canvas clarity', () => {
    it('labels manual waypoint behavior accurately rather than claiming road snapping', () => {
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('#canvas-notice-title')?.textContent).toContain('not automatically road-snapped');
      expect(el.querySelector('.map')?.getAttribute('aria-label')).toContain('append ordered waypoints');
      expect(el.textContent).not.toContain('Explore map');
      expect(el.textContent).not.toContain('Add waypoints');
      expect(el.querySelector('[aria-label="Move vertex north"]')).toBeNull();
      expect(el.querySelector('input[type="file"]')).not.toBeNull();
      expect(el.querySelectorAll('fieldset input[type="number"]').length).toBe(2);
    });
  });
});
