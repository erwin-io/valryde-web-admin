import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Subject, firstValueFrom } from 'rxjs';

import { FeedbackAlert } from './feedback-alert';
import { FilterPanel } from './filter-panel';
import { ModalForm } from './modal-form';
import { MutationProgress, MutationProgressDialog } from './mutation-progress';
import { TableEmpty } from './table-frame';

@Component({
  imports: [FilterPanel],
  template: `<app-filter-panel [activeFilters]="['Status: Active']" (clear)="cleared = cleared + 1"><input aria-label="Search" /></app-filter-panel>`,
})
class FilterHost { cleared = 0; }

describe('shared UI primitives', () => {
  it('hides optional filters initially, preserves projected field and shows active count/clear', async () => {
    await TestBed.configureTestingModule({ imports: [FilterHost] }).compileComponents();
    const fixture = TestBed.createComponent(FilterHost);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const toggle = host.querySelector<HTMLButtonElement>('button')!;
    const controls = host.querySelector<HTMLElement>('.controls')!;
    const field = controls.querySelector<HTMLInputElement>('input')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(controls.hidden).toBe(true);
    expect(host.textContent).toContain('Status: Active');
    toggle.click(); fixture.detectChanges();
    field.value = 'Cebu';
    toggle.click(); fixture.detectChanges();
    expect(controls.hidden).toBe(true);
    toggle.click(); fixture.detectChanges();
    expect(controls.querySelector('input')).toBe(field);
    expect(field.value).toBe('Cebu');
    host.querySelectorAll<HTMLButtonElement>('button')[1]!.click();
    expect(fixture.componentInstance.cleared).toBe(1);
  });

  it('renders semantic error and warning alert boxes with the appropriate icons', async () => {
    await TestBed.configureTestingModule({ imports: [FeedbackAlert] }).compileComponents();
    const fixture=TestBed.createComponent(FeedbackAlert);
    fixture.componentRef.setInput('heading','Save failed');
    fixture.detectChanges();
    const host=fixture.nativeElement as HTMLElement;
    expect(host.getAttribute('role')).toBe('alert');
    expect(host.classList.contains('tone-error')).toBe(true);
    expect(host.querySelector('svg[data-tone="error"]')).not.toBeNull();
    expect(host.textContent).toContain('Save failed');
    fixture.componentRef.setInput('tone','warning');
    fixture.componentRef.setInput('heading','Road correction unavailable');
    fixture.detectChanges();
    expect(host.classList.contains('tone-warning')).toBe(true);
    expect(host.querySelector('svg[data-tone="warning"]')).not.toBeNull();
    expect(host.textContent).toContain('Road correction unavailable');
  });

  it('renders distinct filtered and unfiltered table empty states', async () => {
    await TestBed.configureTestingModule({ imports: [TableEmpty] }).compileComponents();
    const fixture = TestBed.createComponent(TableEmpty);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    expect(host.textContent).toContain('No records yet');
    fixture.componentRef.setInput('filtered', true);
    fixture.detectChanges();
    expect(host.textContent).toContain('No records match these filters');
  });

  it('blocks modal submission and cancellation during a pending save and shows the failure', async () => {
    await TestBed.configureTestingModule({ imports: [ModalForm] }).compileComponents();
    const fixture = TestBed.createComponent(ModalForm);
    const save = vi.fn(), cancel = vi.fn();
    fixture.componentRef.setInput('title', 'Edit vehicle');
    fixture.componentInstance.save.subscribe(save);
    fixture.componentInstance.cancelled.subscribe(cancel);
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const form = host.querySelector('form')!;
    expect(form.noValidate).toBe(true);
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(save).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('saving', true);
    fixture.detectChanges();
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(save).toHaveBeenCalledTimes(1);
    const buttons = host.querySelectorAll<HTMLButtonElement>('button');
    expect(buttons[0]!.disabled && buttons[1]!.disabled).toBe(true);
    buttons[0]!.click();
    expect(cancel).not.toHaveBeenCalled();
    expect(host.querySelector('fieldset')!.disabled).toBe(true);
    fixture.componentRef.setInput('saving', false);
    fixture.componentRef.setInput('error', 'Please try again');
    fixture.detectChanges();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Please try again');
    expect(host.querySelector('mat-dialog-content')?.firstElementChild?.getAttribute('role')).toBe('alert');
    expect(buttons[1]!.disabled).toBe(false);
  });

  function progress() {
    const close = vi.fn();
    const open = vi.fn(() => ({ close }));
    TestBed.configureTestingModule({ providers: [{ provide: MatDialog, useValue: { open } }] });
    return { progress: TestBed.inject(MutationProgress), open, close };
  }

  it('dispatches a mutation once, shows a non-dismissible spinner, and closes on success', async () => {
    const { progress: service, open, close } = progress();
    const request = new Subject<number>();
    const action = vi.fn(() => request);
    const pending = service.run(action);
    expect(action).not.toHaveBeenCalled();
    const first = firstValueFrom(pending);
    const second = firstValueFrom(pending);
    expect(open).toHaveBeenCalledWith(MutationProgressDialog, expect.objectContaining({ disableClose: true, closeOnNavigation: false }));
    expect(action).toHaveBeenCalledTimes(1);
    request.next(42);
    request.complete();
    expect(await first).toBe(42);
    expect(await second).toBe(42);
    expect(close).toHaveBeenCalledTimes(1);
    expect(await firstValueFrom(pending)).toBe(42);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('closes on failure, propagates the error and cannot retry the same action implicitly', async () => {
    const { progress: service, close } = progress();
    const request = new Subject<void>();
    const action = vi.fn(() => request);
    const pending = service.run(action);
    const result = firstValueFrom(pending);
    request.error(new Error('Failed'));
    await expect(result).rejects.toThrow('Failed');
    expect(close).toHaveBeenCalledTimes(1);
    await expect(firstValueFrom(pending)).rejects.toThrow('Failed');
    expect(action).toHaveBeenCalledTimes(1);
  });
});
