import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, inject, input, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MapPlaceLookup } from './map-place-lookup';
import { PlacePickerDialog, PlacePickerData } from './place-picker-dialog';

@Component({
  selector: 'app-place-label-field',
  imports: [ReactiveFormsModule, MatAutocompleteModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule],
  providers: [MapPlaceLookup],
  templateUrl: './place-label-field.html',
  styleUrl: './place-label-field.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PlaceLabelField implements OnInit {
  readonly control = input.required<FormControl<string>>();
  readonly controlName = input.required<string>();
  readonly label = input.required<string>();
  readonly center = input<[number, number] | undefined>();
  protected readonly lookup = inject(MapPlaceLookup);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly detector = inject(ChangeDetectorRef);

  ngOnInit(): void {
    this.control().events.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.control().disabled) this.lookup.reset();
      this.detector.markForCheck();
    });
  }

  protected search(value: string): void {
    this.lookup.search(this.control().disabled ? '' : value);
  }

  protected select(value: string): void {
    this.lookup.reset();
    this.apply(value);
  }

  protected openMap(): void {
    if (this.control().disabled) return;
    this.lookup.reset();
    const original = this.control().value;
    const data: PlacePickerData = { title: this.label(), label: original, center: this.center() };
    this.dialog.open<PlacePickerDialog, PlacePickerData, string>(PlacePickerDialog, {
      data, width: '700px', maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 32px)',
    }).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(value => {
      if (typeof value === 'string' && value.trim() && this.control().value === original) this.apply(value);
    });
  }

  private apply(value: string): void {
    if (this.control().disabled) return;
    this.control().setValue(value);
    this.control().markAsDirty();
    this.control().markAsTouched();
  }
}
