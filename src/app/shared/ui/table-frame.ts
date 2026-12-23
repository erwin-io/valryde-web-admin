import { ChangeDetectionStrategy, Component, ViewEncapsulation, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

/** Standard responsive table surface. Project a MatTable and optional paginator. */
@Component({
  selector: 'app-table-frame',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  template: `<div class="vr-table-scroll" tabindex="0" role="region" aria-label="Table content; scroll horizontally when needed"><ng-content /></div>`,
  styles: `
    app-table-frame { display: block; border: 1px solid var(--vr-border); border-radius: 12px; background: var(--vr-surface); overflow: hidden; min-inline-size: 0; max-inline-size: 100%; }
    app-table-frame .vr-table-scroll { overflow-x: auto; max-inline-size: 100%; }
    app-table-frame .vr-table-scroll:focus-visible { outline-offset: -2px; }
    @media (max-width: 600px) {
      app-table-frame .mat-mdc-table:has(.mat-mdc-header-cell:nth-child(4)) { min-width: 520px; }
    }
    app-table-frame .mat-mdc-cell, app-table-frame .mat-mdc-header-cell { overflow-wrap: anywhere; }
    app-table-frame .mat-mdc-table { width: 100%; }
    app-table-frame .mat-mdc-header-row { background: var(--vr-surface-muted); color: var(--vr-text); }
    app-table-frame .mat-mdc-header-cell { font-weight: 600; border-bottom-color: var(--vr-border); }
    app-table-frame .mat-mdc-cell { border-bottom-color: var(--vr-border); }
  `,
})
export class TableFrame {}

/** Inside a colspan cell in MatNoDataRow; never a fabricated data record. */
@Component({
  selector: 'app-table-empty',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="empty" role="status">
      <mat-icon aria-hidden="true">{{ filtered() ? 'filter_alt_off' : 'inbox' }}</mat-icon>
      <strong>{{ message() || (filtered() ? 'No records match these filters' : 'No records yet') }}</strong>
    </div>
  `,
  styles: `
    .empty { display: grid; justify-items: center; gap: 8px; padding: 32px 16px; text-align: center; color: var(--vr-text-secondary); }
    mat-icon { width: 32px; height: 32px; font-size: 32px; }
    strong { font-weight: 500; }
  `,
})
export class TableEmpty {
  readonly filtered = input(false);
  readonly message = input('');
}
