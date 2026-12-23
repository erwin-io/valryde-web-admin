import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { Subject } from 'rxjs';
import { PlaceLabelField } from './place-label-field';

describe('PlaceLabelField', () => {
  let fixture: ComponentFixture<PlaceLabelField>;
  let control: FormControl<string>;
  let http: HttpTestingController;
  let close: Subject<string | undefined>;
  const open = vi.fn();
  beforeEach(async () => {
    close = new Subject<string | undefined>();
    open.mockReset().mockReturnValue({afterClosed: () => close.asObservable()});
    control = new FormControl('Original endpoint', {nonNullable: true, validators: [Validators.required]});
    TestBed.configureTestingModule({imports: [PlaceLabelField], providers: [
      provideHttpClient(), provideHttpClientTesting(), {provide: MatDialog, useValue: {open}},
    ]});
    fixture = TestBed.createComponent(PlaceLabelField);
    fixture.componentRef.setInput('control', control);
    fixture.componentRef.setInput('controlName', 'originName');
    fixture.componentRef.setInput('label', 'Origin');
    fixture.detectChanges();
    http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
  });
  afterEach(() => http.verify({ignoreCancelled:true}));

  function type(text: string) {
    const el = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    el.focus(); el.value = text; el.dispatchEvent(new Event('input', {bubbles:true})); fixture.detectChanges();
  }

  it('preserves manual text without requiring a search result, and allows selection', async () => {
    expect(control.value).toBe('Original endpoint');
    type('Parkmall');
    expect(control.value).toBe('Parkmall');
    expect(control.valid).toBe(true);
    await new Promise(resolve => setTimeout(resolve, 650));
    http.expectOne(r => r.url === '/api/places/search' && r.params.get('q') === 'Parkmall').flush({
      places:[{id:'parkmall',name:'Parkmall',label:'Parkmall, Mandaue City',lat:10.3,lng:123.9}],attribution:'',
    });
    fixture.detectChanges();
    await fixture.whenStable(); fixture.detectChanges();
    const option = [...document.querySelectorAll('mat-option')].find(x=>x.textContent?.includes('Parkmall, Mandaue City'));
    expect(option).toBeTruthy();
    (option as HTMLElement).click(); fixture.detectChanges();
    expect(control.value).toBe('Parkmall, Mandaue City');
    expect(control.dirty).toBe(true);
  });

  it('passes current label and preserves it on cancel; applies only explicitly confirmed picker label', () => {
    const button = fixture.nativeElement.querySelector('button[aria-label="Pick origin on map"]') as HTMLButtonElement;
    button.click(); fixture.detectChanges();
    expect(open).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({data:expect.objectContaining({label:'Original endpoint'})}));
    close.next(undefined);
    close.next('');
    expect(control.value).toBe('Original endpoint');
    close = new Subject<string | undefined>();
    open.mockReturnValue({afterClosed: () => close.asObservable()});
    button.click();
    close.next('Selected place');
    expect(control.value).toBe('Selected place');
    expect(control.dirty).toBe(true);
  });
});
