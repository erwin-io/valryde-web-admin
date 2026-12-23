import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MapPlace, MapPlaceSearch, placeCamera } from './map-place-search';

const CITY: MapPlace = {
  id: 'osm:R:1', name: 'Cebu City', label: 'Cebu City, Central Visayas', lng: 123.9, lat: 10.3,
  viewport: { kind: 'city', bounds: [123.8, 10.2, 124, 10.4] },
};

describe('MapPlaceSearch', () => {
  let fixture: ComponentFixture<MapPlaceSearch>;
  let http: HttpTestingController;
  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [MapPlaceSearch], providers: [provideHttpClient(), provideHttpClientTesting()] });
    fixture = TestBed.createComponent(MapPlaceSearch);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
  });
  afterEach(() => http.verify({ ignoreCancelled: true }));

  function enter(value: string) {
    const input = fixture.nativeElement.querySelector('input') as HTMLInputElement;
    input.focus();
    input.value = value;
    input.dispatchEvent(new Event('input', {bubbles: true}));
    fixture.detectChanges();
  }
  async function request(query: string) {
    await new Promise(resolve => setTimeout(resolve, 650));
    return http.expectOne(req => req.url === '/api/places/search' && req.params.get('q') === query &&
      req.params.get('includeViewport') === 'true');
  }

  it('debounces queries and lets an option selection produce the original place object', async () => {
    const selected = vi.fn();
    fixture.componentInstance.placeSelected.subscribe(selected);
    enter('Ce');
    http.expectNone(r => r.url === '/api/places/search');
    enter('Cebu');
    const req = await request('Cebu');
    req.flush({ places: [CITY], attribution: '© OpenStreetMap contributors' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const option = Array.from(document.querySelectorAll('mat-option')).find(element => element.textContent?.includes(CITY.label));
    expect(option).toBeTruthy();
    (option as HTMLElement).click();
    fixture.detectChanges();
    expect(selected).toHaveBeenCalledWith(CITY);
    expect(fixture.nativeElement.querySelector('input').value).toEqual(CITY.label);
    await new Promise(resolve => setTimeout(resolve, 650));
    http.expectNone(r => r.url === '/api/places/search');
  });

  it('cancels stale requests immediately, handles empty and provider errors, clears without searching', async () => {
    enter('Cebu');
    const stale = await request('Cebu');
    enter('Parkmall');
    expect(stale.cancelled).toBe(true);
    (await request('Parkmall')).flush({places: [], attribution: ''});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No matching locations');
    enter('Urgello');
    (await request('Urgello')).flush({}, {status: 503, statusText: 'Unavailable'});
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Location search is unavailable');
    enter('');
    await new Promise(resolve => setTimeout(resolve, 650));
    http.expectNone(r => r.url === '/api/places/search');
  });

  it('fits trustworthy bounds and falls back safely to place-type zoom', () => {
    expect(placeCamera(CITY)).toEqual({bounds: [[123.8, 10.2], [124, 10.4]]});
    expect(placeCamera({...CITY, viewport: {kind:'city',bounds:[0,0,1,1]}})).toEqual({center:[123.9,10.3],zoom:12});
    expect(placeCamera({...CITY, viewport: {kind:'address'}})).toEqual({center:[123.9,10.3],zoom:17});
    expect(placeCamera({...CITY, lat: 90})).toBeNull();
  });
});
