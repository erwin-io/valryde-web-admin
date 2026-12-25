import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type FeedbackTone = 'error' | 'warning';

/** Small semantic SVG avoids relying on a remotely loaded icon font for errors. */
@Component({
  selector: 'app-feedback-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"
      [attr.data-tone]="tone()" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      @if (tone() === 'error') {
        <circle cx="12" cy="12" r="10" />
      } @else {
        <path d="M12 3 22 21H2Z" />
      }
      <path d="M12 8v5m0 3h.01" />
    </svg>
  `,
  styles: ':host { display: inline-flex; flex: 0 0 24px; width: 24px; height: 24px; }',
})
export class FeedbackIcon {
  readonly tone = input<FeedbackTone>('error');
}

/** Accessible, non-modal feedback for a recoverable issue on a page. */
@Component({
  selector: 'app-feedback-alert',
  imports: [FeedbackIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'alert', '[class.tone-error]': "tone() === 'error'", '[class.tone-warning]': "tone() === 'warning'" },
  template: `
    <app-feedback-icon [tone]="tone()" />
    <div class="body">
      @if (heading()) { <strong>{{ heading() }}</strong> }
      <div><ng-content /></div>
    </div>
  `,
  styles: `
    :host { display: flex; align-items: flex-start; gap: 10px; box-sizing: border-box;
      min-width: 0; margin-block: 12px; padding: 12px;
      border: 1px solid currentColor; border-radius: 8px;
      font: var(--mat-sys-body-medium); }
    :host(.tone-error) { color: var(--vr-error); background: var(--vr-error-bg); }
    :host(.tone-warning) { color: var(--vr-warning); background: var(--vr-warning-bg); }
    .body { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    strong { display: block; margin-bottom: 4px; font: var(--mat-sys-title-small); }
  `,
})
export class FeedbackAlert {
  readonly tone = input<FeedbackTone>('error');
  readonly heading = input('');
}
