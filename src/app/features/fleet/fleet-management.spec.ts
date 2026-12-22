import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { FleetManagement } from './fleet-management';
import { FleetGroup, Jeepney } from './fleet.models';

const id = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
const jeepney: Jeepney = { id, operatorId: other, plateNo: 'ABC 1234', colorHex:'#006644',
  description:null,status:'ACTIVE',approvedAt:null,createdAt:'',updatedAt:'' };
const group: FleetGroup = { id, operatorId:other, name:'Group A',description:null,status:'ACTIVE',createdAt:'',updatedAt:'' };

describe('Admin fleet management contracts', () => {
  let http: HttpTestingController;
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
    TestBed.configureTestingModule({imports:[FleetManagement],providers:[provideRouter([]),provideHttpClient(),provideHttpClientTesting()]});
    http=TestBed.inject(HttpTestingController);
  });
  afterEach(()=>http.verify());
  it('creates a jeepney with only permitted fields and handles conflict, then refetches after success',()=>{
    const c=render('create-jeepney');const saved=vi.fn();c.saved.subscribe(saved);
    c['plateNo']=' ';c['submit']();http.expectNone('/api/jeepneys');
    c['plateNo']=' ABC 1234 ';c['operatorId']=other;c['submit']();
    let req=http.expectOne('/api/jeepneys');expect(req.request.method).toBe('POST');
    expect(req.request.body).toEqual({plateNo:'ABC 1234',colorHex:'#006644',operatorId:other});
    req.flush({error:{code:'CONFLICT',message:'Duplicate plate'}},{status:409,statusText:'Conflict'});
    expect(c['problem']()).toContain('Duplicate plate');expect(saved).not.toHaveBeenCalled();
    c['submit']();req=http.expectOne('/api/jeepneys');req.flush({jeepney});expect(saved).toHaveBeenCalledOnce();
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
    c['open']();c['operation']='remove';c['submit']();const remove=http.expectOne(path);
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
