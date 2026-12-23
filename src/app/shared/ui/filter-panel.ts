import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';

/** Optional controls are always mounted to retain their form/filter state while hidden. */
@Component({
  selector: 'app-filter-panel',
  imports: [MatButtonModule, MatChipsModule, MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="filter-panel">
      <div class="toolbar">
        <button mat-stroked-button type="button" [attr.aria-expanded]="expanded()"
          (click)="expanded.set(!expanded())">
          <mat-icon>filter_list</mat-icon> Filters
          @if (activeFilters().length) { ({{ activeFilters().length }}) }
          <mat-icon>{{ expanded() ? 'expand_less' : 'expand_more' }}</mat-icon>
        </button>
        @if (activeFilters().length) {
          <button mat-button type="button" (click)="clear.emit()">Clear all</button>
          <mat-chip-set aria-label="Active filters">
            @for (filter of activeFilters(); track $index) { <mat-chip>{{ filter }}</mat-chip> }
          </mat-chip-set>
        }
      </div>
      <div class="controls" [hidden]="!expanded()"><ng-content /></div>
    </section>
  `,
  styles: `
    :host { display: block; box-sizing: border-box; min-inline-size: 0; max-inline-size: 100%; margin-bottom: 16px; }
    .filter-panel { border: 1px solid var(--vr-border); border-radius: 12px; padding: 16px; min-inline-size: 0; background: var(--vr-surface); }
    :host-context(.panel) .filter-panel { border: 0; border-radius: 0; padding: 0; background: transparent; }
    .toolbar { display: flex; align-items: center; flex-wrap: wrap; gap: 16px; }
    .controls { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 16px; min-inline-size: 0; padding-top: 16px; }
    .controls[hidden] { display: none; }
    mat-chip-set { max-width: 100%; }
    @media (max-width: 600px) {
      .filter-panel { padding: 12px; }
      .toolbar, .controls { gap: 12px; }
      .controls { padding-top: 12px; }
      :host ::ng-deep .controls > mat-form-field { width: 100%; min-width: 0; }
    }
  `,
})
export class FilterPanel {
  readonly activeFilters = input<readonly string[]>([]);
  readonly clear = output();
  protected readonly expanded = signal(false);
}
