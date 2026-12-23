import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MapPlace, MapPlaceLookup, placeCamera } from './map-place-lookup';
export type { MapPlace } from './map-place-lookup';
export { placeCamera } from './map-place-lookup';

@Component({
  selector: 'app-map-place-search',
  imports: [ReactiveFormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
  providers: [MapPlaceLookup],
  templateUrl: './map-place-search.html',
  styleUrl: './map-place-search.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapPlaceSearch {
  protected readonly lookup = inject(MapPlaceLookup);
  readonly locked = input(false);
  readonly placeSelected = output<MapPlace>();
  protected readonly query = new FormControl<string | MapPlace>('', { nonNullable: true });
  protected readonly display = (value: string | MapPlace): string => typeof value === 'string' ? value : value.label;

  constructor() {
    this.query.valueChanges.pipe(takeUntilDestroyed()).subscribe(value =>
      this.lookup.search(typeof value === 'string' && !this.locked() ? value : ''));
  }

  protected select(place: MapPlace): void {
    if (!this.locked() && placeCamera(place)) this.placeSelected.emit(place);
  }

  protected clear(): void { this.query.setValue(''); }
}
