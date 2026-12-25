import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, finalize, switchMap, of } from 'rxjs';
import { ApiProblem, toApiProblem } from '../../core/api/api-problem';
import { OperatingPlan, OperatingPlanList, OperatingPlanResponse, PlanAction, PlanActionInput, PlanDirection } from './operating-plan.models';
import { OperatingPlanService } from './operating-plan.service';
import { MutationProgress } from '../../shared/ui/mutation-progress';

type PlanLoad = 'loading' | 'ready' | 'empty' | 'error' | 'denied';

/** Route-detail scoped single source for selection, actual server pointers, and concurrent revision results. */
@Injectable()
export class OperatingPlanWorkspace {
  private readonly service = inject(OperatingPlanService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly progress = inject(MutationProgress);
  private request?: Subscription;
  private routeId = '';
  private generation = 0;

  readonly state = signal<PlanLoad>('loading');
  readonly problem = signal<ApiProblem | null>(null);
  readonly actionProblem = signal<ApiProblem | null>(null);
  readonly catalogue = signal<OperatingPlanList>({ plans: [], livePlanId: null, defaultPlanId: null });
  readonly selected = signal<OperatingPlan | null>(null);
  readonly liveSnapshot = signal<OperatingPlan | null>(null);
  readonly selectedId = signal<string | null>(null);
  readonly saving = signal(false);
  readonly live = computed(() => this.catalogue().plans.find(plan => plan.id === this.catalogue().livePlanId) ?? null);
  readonly normal = computed(() => this.catalogue().plans.find(plan => plan.id === this.catalogue().defaultPlanId) ?? null);
  readonly isLive = computed(() => !!this.selected() && this.selected()?.id === this.catalogue().livePlanId);
  readonly editable = computed(() => this.state() === 'ready' && this.selected()?.status === 'DRAFT' && !this.isLive() && !this.saving());

  load(routeId: string, preferredId?: string | null): void {
    const sameRoute = this.routeId === routeId;
    this.routeId = routeId;
    const desired = preferredId || (sameRoute ? this.selectedId() : null);
    this.beginRequest();
    if (!sameRoute) {
      this.liveSnapshot.set(null);
      this.catalogue.set({ plans: [], livePlanId: null, defaultPlanId: null });
      this.selectedId.set(null);
    }
    const generation = this.generation;
    this.request = this.service.list(routeId).pipe(
      switchMap(catalogue => {
        if (generation !== this.generation) return of(null);
        if (this.liveSnapshot()?.id !== catalogue.livePlanId) this.liveSnapshot.set(null);
        this.catalogue.set(catalogue);
        const id = (desired && catalogue.plans.some(item => item.id === desired) ? desired : null)
          ?? catalogue.livePlanId ?? catalogue.defaultPlanId ?? catalogue.plans[0]?.id ?? null;
        this.selectedId.set(id);
        return id ? this.service.get(routeId, id) : of(null);
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: response => {
        if (generation !== this.generation) return;
        if (response) this.install(response);
        else this.state.set('empty');
      },
      error: error => { if (generation === this.generation) this.fail(error); },
    });
  }

  select(id: string): void {
    if (this.saving() || !this.catalogue().plans.some(plan => plan.id === id) || id === this.selected()?.id) return;
    this.beginRequest();
    this.selectedId.set(id);
    const generation = this.generation;
    this.request = this.service.get(this.routeId, id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: response => { if (generation === this.generation) this.install(response); },
      error: error => { if (generation === this.generation) this.fail(error); },
    });
  }

  retry(): void { if (this.routeId) this.load(this.routeId, this.selectedId()); }

  transition(action: PlanAction, input: PlanActionInput = {}): void {
    const plan = this.selected();
    if (!plan || this.saving() || this.state() !== 'ready') return;
    this.mutate(() => this.service.action(plan.routeId, plan.id, plan.revision, action, input));
  }

  removeDirection(direction: PlanDirection): void {
    const plan = this.selected();
    if (!plan || !this.editable() || direction.planId !== plan.id) return;
    this.mutate(() => this.service.removeDirection(plan.routeId, plan.id, direction.id, plan.revision));
  }

  private mutate(action: () => Observable<OperatingPlanResponse>): void {
    const generation = this.generation;
    this.saving.set(true);
    this.actionProblem.set(null);
    this.progress.run(action).pipe(
      finalize(() => this.saving.set(false)), takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: response => { if (generation === this.generation) this.install(response); },
      error: error => {
        if (generation !== this.generation) return;
        const problem = toApiProblem(error);
        this.actionProblem.set(problem);
        // Do not silently retry a stale revision: require fresh state and a new explicit decision.
        if (problem.status === 409) this.state.set('error');
      },
    });
  }

  private beginRequest(): void {
    this.generation++;
    this.request?.unsubscribe();
    this.state.set('loading');
    this.selected.set(null);
    this.problem.set(null);
    this.actionProblem.set(null);
  }

  private install(response: OperatingPlanResponse): void {
    if (response.plan.routeId !== this.routeId || response.plan.id !== this.selectedId()) {
      this.fail(new Error('Plan no longer matches the selected route.'));
      return;
    }
    const { plan, livePlanId, defaultPlanId } = response;
    this.selected.set(plan);
    if (plan.id === livePlanId) this.liveSnapshot.set(plan);
    else if (this.liveSnapshot()?.id !== livePlanId) this.liveSnapshot.set(null);
    this.catalogue.update(current => ({
      plans: current.plans.some(item => item.id === plan.id)
        ? current.plans.map(item => item.id === plan.id ? plan : item) : [...current.plans, plan],
      livePlanId, defaultPlanId,
    }));
    this.state.set('ready');
  }

  private fail(error: unknown): void {
    const problem = toApiProblem(error);
    this.problem.set(problem);
    this.state.set(problem.status === 403 ? 'denied' : 'error');
  }
}
