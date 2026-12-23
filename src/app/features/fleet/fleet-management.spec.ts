import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Subject, of } from 'rxjs';
import { ConfirmDialog } from '../../shared/ui/confirm-dialog';
import { MutationProgressDialog } from '../../shared/ui/mutation-progress';
import { FleetManagement } from './fleet-management';
import { FleetGroup, Jeepney } from './fleet.models';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const jeepney: Jeepney = { id, operatorId: other, plateNo: 'ABC 1234', colorHex:'#006644',
  description:null,status:'ACTIVE',approvedAt:null,createdAt:'',updatedAt:'' };
const group: FleetGroup = { id, operatorId:other, name:'Group A',description:null,status:'ACTIVE',createdAt:'',updatedAt:'' };

describe('Admin fleet management contracts', () => {
  let http: HttpTestingController;
  let confirmed: boolean;
  const dialogs = vi.fn((component: unknown) => {
    const closed = new Subject<boolean>();
    return { close: vi.fn(() => { closed.next(true); closed.complete(); }),
      afterClosed: () => component === ConfirmDialog ? of(confirmed) : closed.asObservable() };
  });
  function render(mode: string, vehicle?: Jeepney, fleetGroup?: FleetGroup) {
    const f=TestBed.createComponent(FleetManagement);
    f.componentRef.setInput('mode',mode);
    if(vehicle) f.componentRef.setInput('jeepney',vehicle);
    if(fleetGroup) f.componentRef.setInput('group',fleetGroup);
    f.detectChanges();
    const c=f.componentInstance;
    c['open']();
    return c;
  }
  beforeEach(() => {
    confirmed = true; dialogs.mockClear();
    TestBed.configureTestingModule({imports:[FleetManagement],providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting()]});
    TestBed.overrideProvider(MatDialog, { useValue: { open: dialogs } });
    http=TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  it('creates a jeepney with only permitted fields and handles conflict, then refetches after success',()=>{
    const c=render('create-jeepney');const saved=vi.fn();c.saved.subscribe(saved);
    c['plateNo']=' ';c['submit']();http.expectNone('/api/jeepneys');
    c['plateNo']=' ABC 1234 ';c['operatorId']=other;c['submit']();c['submit']();
    let req=http.expectOne('/api/jeepneys');expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({plateNo:'ABC 1234',colorHex:'#006644',operatorId:other});
    req.flush({error:{code:'CONFLICT',message:'Duplicate plate'}},{status:409,statusText:'Conflict'});
    expect(c['problem']()).toContain('Duplicate plate');expect(saved).not.toHaveBeenCalled();expect(c['opened']()).toBe(true);expect(c['plateNo']).toBe(' ABC 1234 ');
    c['submit']();req=http.expectOne('/api/jeepneys');req.flush({jeepney});expect(saved).toHaveBeenCalledOnce();expect(dialogs.mock.calls.filter(([component])=>component===MutationProgressDialog)).toHaveLength(2);
  });
  it('patches changed jeepney fields only and does not resend status unnecessarily',()=>{
    const c=render('edit-jeepney',jeepney);
    c['submit']();http.expectNone('/api/jeepneys/'+id);
    c['description']='New note';c['submit']();
    const req=http.expectOne('/api/jeepneys/'+id);expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({description:'New note'});req.flush({jeepney});
  });
  it('requires operator for group creation and supports group status PATCH',()=>{
    let c=render('create-group');c['name']='Group A';c['submit']();http.expectNone('/api/fleet-groups');
    c['operatorId']=other;c['submit']();const create=http.expectOne('/api/fleet-groups');
    expect(create.request.body).toEqual({operatorId:other,name:'Group A'});create.flush({group});
    c=render('edit-group',undefined,group);c['status']='INACTIVE';c['submit']();
    const edit=http.expectOne('/api/fleet-groups/'+id);expect(edit.request.method).toBe('PATCH');
    expect(edit.request.body).toEqual({status:'INACTIVE'});edit.flush({group});
  });
  it('assigns and unassigns a driver on an operator-owned jeepney only',()=>{
    let c=render('assign-driver',{...jeepney,operatorId:null});c['memberId']=other;c['submit']();
    const path='/api/jeepneys/'+id+'/driver-assignment';http.expectNone(path);
    c=render('assign-driver',jeepney);c['memberId']=other;c['submit']();
    const assign=http.expectOne(path);expect(assign.request.method).toBe('POST');
    expect(assign.request.body).toEqual({driverId:other});assign.flush({});
    c['open']();c['operation']='remove';confirmed=false;c['submit']();http.expectNone(path);expect(c['opened']()).toBe(true);confirmed=true;c['submit']();const remove=http.expectOne(path);
    expect(remove.request.method).toBe('DELETE');remove.flush({});
  });
  it.each(['drivers','jeepneys'])('adds and removes group %s with authoritative paths',type=>{
    const c=render('group-members',undefined,group);c['memberId']=other;c['memberType']=type;c['submit']();
    const path='/api/fleet-groups/'+id+'/'+type;const add=http.expectOne(path);
    expect(add.request.method).toBe('POST');expect(add.request.body).toEqual(type==='drivers'?{driverId:other}:{jeepneyId:other});add.flush({});
    c['open']();c['memberId']=other;c['memberType']=type;c['operation']='remove';c['submit']();
    const remove=http.expectOne(path+'/'+other);expect(remove.request.method).toBe('DELETE');remove.flush(null,{status:204,statusText:'No Content'});
  });
});

describe('Admin fleet Material editor rendering', () => {
  it('opens the actual form dialog and keeps the form fields out of the page until requested', async () => {
    TestBed.configureTestingModule({ imports: [FleetManagement], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(FleetManagement);
    fixture.componentRef.setInput('mode', 'create-jeepney');
    await fixture.whenStable();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('input')).toBeNull();
    host.querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    const editor = document.querySelector('mat-dialog-container app-modal-form');
    expect(editor?.textContent).toContain('Create jeepney');
    expect(editor?.querySelector('input[name="plateNo"]')).not.toBeNull();
    const cancel = Array.from(editor!.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent?.trim() === 'Cancel');
    cancel!.click();
    await fixture.whenStable();
    TestBed.inject(HttpTestingController).expectNone('/api/jeepneys');
  });
  it('submits through real Material editor, shows spinner, and preserves entered values after failure', async () => {
    TestBed.configureTestingModule({ imports: [FleetManagement], providers: [provideRouter([]), provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(FleetManagement);
    fixture.componentRef.setInput('mode', 'create-jeepney');
    await fixture.whenStable();
    (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('button')!.click();
    await fixture.whenStable();
    const editor = document.querySelector<HTMLElement>('mat-dialog-container app-modal-form')!;
    const plate = editor.querySelector<HTMLInputElement>('input[name="plateNo"]')!;
    const submit = editor.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    submit.click();
    await fixture.whenStable();
    expect(plate.closest('mat-form-field')?.querySelector('mat-error')?.textContent).toContain('Enter a plate number');
    TestBed.inject(HttpTestingController).expectNone('/api/jeepneys');
    plate.value = 'ABC 1234';
    plate.dispatchEvent(new Event('input', { bubbles: true }));
    await fixture.whenStable();
    expect(submit.disabled).toBe(false);
    submit.click();
    const controller = TestBed.inject(HttpTestingController);
    const pending = controller.expectOne('/api/jeepneys');
    expect(pending.request.body).toEqual({ plateNo: 'ABC 1234', colorHex: '#006644' });
    await fixture.whenStable();
    expect(document.querySelector('app-mutation-progress-dialog mat-progress-spinner')).not.toBeNull();
    expect(submit.disabled).toBe(true);
    submit.click();
    controller.expectNone('/api/jeepneys');
    pending.flush({ error: { code:'CONFLICT', message:'Duplicate plate' } }, { status:409, statusText:'Conflict' });
    await fixture.whenStable();
    expect(editor.querySelector('[role="alert"]')?.textContent).toContain('Duplicate plate');
    expect(plate.closest('mat-form-field')?.querySelector('mat-error')?.textContent).toContain('already in use');
    expect(plate.value).toBe('ABC 1234');
    expect(submit.disabled).toBe(false);
    await vi.waitFor(() => expect(document.querySelector('app-mutation-progress-dialog')).toBeNull(), { timeout: 3000 });
    controller.verify();
  });
});
