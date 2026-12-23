import { ChangeDetectionStrategy, Component, DestroyRef, forwardRef, inject, input, Injectable } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AbstractControl, ControlValueAccessor, FormControl, NG_VALIDATORS, NG_VALUE_ACCESSOR, ReactiveFormsModule, ValidationErrors, Validator } from '@angular/forms';
import { DateAdapter, MAT_DATE_FORMATS, MAT_NATIVE_DATE_FORMATS, NativeDateAdapter } from '@angular/material/core';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatTimepickerModule } from '@angular/material/timepicker';
import { localDatePart, localTimePart, parseLocalDateTime } from './local-date-time';

const DATE_FORMAT = { year: 'numeric', month: '2-digit', day: '2-digit' };
const TIME_FORMAT = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
@Injectable()
class LocalDateTimeAdapter extends NativeDateAdapter {
  override parse(value: unknown, format?: unknown): Date | null {
    if (typeof value !== 'string') return super.parse(value, format);
    if (!value.trim()) return null;
    // Date-only ISO text must stay on the calendar day, including west of UTC.
    return parseLocalDateTime(value.trim() + 'T12:00') ?? this.invalid();
  }
  override format(date: Date, format: object): string {
    if (format === DATE_FORMAT) return localDatePart(date);
    if (format === TIME_FORMAT) return localTimePart(date);
    return super.format(date, format);
  }
  override parseTime(value: unknown, format?: unknown): Date | null {
    if (typeof value !== 'string') return super.parseTime(value, format);
    if (!value.trim()) return null;
    return parseLocalDateTime('2000-01-01T' + value.trim()) ?? this.invalid();
  }
}

/** Material controls expose the original local-minute string to the parent form.
 * Date and time stay independently editable; neither a blank nor malformed component can submit.
 */
@Component({
  selector: 'app-local-date-time-picker',
  imports: [ReactiveFormsModule, MatDatepickerModule, MatTimepickerModule, MatFormFieldModule, MatInputModule],
  providers: [
    { provide: DateAdapter, useClass: LocalDateTimeAdapter },
    { provide: MAT_DATE_FORMATS, useValue: { ...MAT_NATIVE_DATE_FORMATS, display: {
      ...MAT_NATIVE_DATE_FORMATS.display, dateInput: DATE_FORMAT, timeInput: TIME_FORMAT, timeOptionLabel: TIME_FORMAT,
    } } },
    { provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => LocalDateTimePicker), multi: true },
    { provide: NG_VALIDATORS, useExisting: forwardRef(() => LocalDateTimePicker), multi: true },
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker-label">{{ label() }}</div>
    <div class="date-time" role="group" [attr.aria-label]="label()">
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Date</mat-label>
        <input matInput [matDatepicker]="calendar" [formControl]="date" required placeholder="YYYY-MM-DD" (blur)="onTouched()" autocomplete="off" />
        <mat-datepicker-toggle matIconSuffix [for]="calendar" />
        <mat-datepicker #calendar />
        @if (date.hasError('matDatepickerParse')) { <mat-error>Enter a valid date (YYYY-MM-DD).</mat-error> } @else if (date.hasError('required')) { <mat-error>Choose a date.</mat-error> }
      </mat-form-field>
      <mat-form-field appearance="outline" subscriptSizing="dynamic">
        <mat-label>Time (local)</mat-label>
        <input matInput [matTimepicker]="clock" [matTimepickerOpenOnClick]="false" [formControl]="time" required placeholder="HH:mm" (blur)="onTouched()" autocomplete="off" />
        <mat-timepicker-toggle matIconSuffix [for]="clock" />
        <mat-timepicker #clock interval="15m" />
        @if (time.hasError('matTimepickerParse')) { <mat-error>Enter a valid 24-hour time (HH:mm).</mat-error> } @else if (time.hasError('required')) { <mat-error>Choose a time.</mat-error> }
      </mat-form-field>
    </div>
    @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
  `,
  styles: `
    :host { display:block; min-width:0; }
    .picker-label { font-size:14px; font-weight:500; margin:0 0 8px; }
    .date-time { display:grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 160px),1fr)); align-items:start; gap:16px; }
    mat-form-field { width:100%; min-width:0; }
    .error { color:var(--vr-error); margin:0 0 8px; font-size:13px; }
    @media (max-width:600px) { .date-time { grid-template-columns:1fr; gap:12px; } }
  `,
})
export class LocalDateTimePicker implements ControlValueAccessor, Validator {
  readonly label = input.required<string>();
  readonly error = input('');
  protected readonly date = new FormControl<Date | null>(null);
  protected readonly time = new FormControl<Date | null>(null);
  private readonly destroy = inject(DestroyRef);
  private onChange: (value: string) => void = () => undefined;
  protected onTouched: () => void = () => undefined;

  constructor() {
    this.date.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(() => this.changed());
    this.time.valueChanges.pipe(takeUntilDestroyed(this.destroy)).subscribe(() => this.changed());
  }
  writeValue(value: string | null): void {
    const parsed = value ? parseLocalDateTime(value) : null;
    this.date.setValue(parsed, { emitEvent: false });
    this.time.setValue(parsed ? parseLocalDateTime('2000-01-01T' + localTimePart(parsed)) : null, { emitEvent: false });
  }
  registerOnChange(fn: (value: string) => void): void { this.onChange = fn; }
  registerOnTouched(fn: () => void): void { this.onTouched = fn; }
  setDisabledState(disabled: boolean): void {
    if (disabled) { this.date.disable({ emitEvent: false }); this.time.disable({ emitEvent: false }); }
    else { this.date.enable({ emitEvent: false }); this.time.enable({ emitEvent: false }); }
  }
  validate(control: AbstractControl): ValidationErrors | null {
    return !control.value ? { required: true } : !parseLocalDateTime(control.value) ? { localDateTime: true } : null;
  }
  private changed(): void {
    const date = this.date.value, time = this.time.value;
    if (!date || !time || !Number.isFinite(date.getTime()) || !Number.isFinite(time.getTime())) {
      this.onChange(''); return;
    }
    const candidate = localDatePart(date) + 'T' + localTimePart(time);
    this.onChange(parseLocalDateTime(candidate) ? candidate : '');
  }
}
