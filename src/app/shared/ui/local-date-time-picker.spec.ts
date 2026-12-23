import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { LocalDateTimePicker } from './local-date-time-picker';
import { boundaryTime, localDatePart, localTimePart, parseLocalDateTime } from './local-date-time';

@Component({
  imports: [ReactiveFormsModule, LocalDateTimePicker],
  template: '<app-local-date-time-picker label="Test" [formControl]="control" />',
})
class Host {
  readonly control = new FormControl('2026-12-22T09:35', { nonNullable: true });
}

describe('Material local date/time picker', () => {
  let fixture: ComponentFixture<Host>;
  beforeEach(async () => {
    fixture = TestBed.createComponent(Host);
    await fixture.whenStable();
  });
  const inputs = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input'));
  async function type(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('blur'));
    await fixture.whenStable();
  }

  it('shows both Material picker toggles and retains the browser-local minute', () => {
    expect(inputs().map(input => input.value)).toEqual(['2026-12-22', '09:35']);
    expect(fixture.nativeElement.querySelector('mat-datepicker-toggle button')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('mat-timepicker-toggle button')).not.toBeNull();
    expect(fixture.componentInstance.control.value).toBe('2026-12-22T09:35');
    const parsed = parseLocalDateTime('2026-12-22T09:35')!;
    expect(parsed.toISOString()).toBe(new Date(2026, 11, 22, 9, 35).toISOString());
    expect(localDatePart(parsed)).toBe('2026-12-22');
    expect(localTimePart(parsed)).toBe('09:35');
    expect(boundaryTime('2026-12-22T09:35')).toBe(parsed.getTime());
  });

  it('accepts keyboard date/time edits independently and rejects rollover or invalid time', async () => {
    await type(inputs()[0], '2026-12-23');
    expect(fixture.componentInstance.control.value).toBe('2026-12-23T09:35');
    await type(inputs()[1], '17:42');
    expect(fixture.componentInstance.control.value).toBe('2026-12-23T17:42');
    await type(inputs()[0], '2026-02-30');
    expect(fixture.componentInstance.control.value).toBe('');
    await type(inputs()[0], '2028-02-29');
    expect(fixture.componentInstance.control.value).toBe('2028-02-29T17:42');
    await type(inputs()[1], '25:00');
    expect(fixture.componentInstance.control.value).toBe('');
    await type(inputs()[1], '00:15');
    expect(fixture.componentInstance.control.value).toBe('2028-02-29T00:15');
    await type(inputs()[0], '');
    expect(fixture.componentInstance.control.value).toBe('');
  });

  it('supports real calendar and clock overlays and respects parent disabled state', async () => {
    fixture.nativeElement.querySelector('mat-datepicker-toggle button').click();
    await fixture.whenStable();
    expect(document.querySelector('mat-calendar')).not.toBeNull();
    const day = Array.from(document.querySelectorAll<HTMLButtonElement>('mat-calendar button')).find(button => button.textContent?.trim() === '23');
    expect(day).toBeDefined();
    day!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.control.value).toBe('2026-12-23T09:35');
    fixture.nativeElement.querySelector('mat-timepicker-toggle button').click();
    await fixture.whenStable();
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
    const selectedTime = options.find(option => option.textContent?.trim() === '10:15');
    expect(selectedTime).toBeDefined();
    selectedTime!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.control.value).toBe('2026-12-23T10:15');
    fixture.componentInstance.control.disable();
    await fixture.whenStable();
    expect(inputs().every(input => input.disabled)).toBe(true);
  });
});
