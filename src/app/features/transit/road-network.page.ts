import { ChangeDetectionStrategy, Component, DestroyRef, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatSnackBar } from '@angular/material/snack-bar';
import { finalize, filter, switchMap } from 'rxjs';
import { toApiProblem } from '../../core/api/api-problem';
import { PageHeader } from '../../shared/ui/page-header';
import { PageState } from '../../shared/ui/page-state';
import { ConfirmDialog, ConfirmDialogData } from '../../shared/ui/confirm-dialog';
import { MutationProgress } from '../../shared/ui/mutation-progress';
import { RoadNetworkService, RoadNetworkStatus } from './road-network.service';

@Component({
  selector:'app-road-network-page',
  imports:[DecimalPipe,MatButtonModule,MatIconModule,MatCardModule,PageHeader,PageState],
  templateUrl:'./road-network.page.html',
  styleUrl:'./road-network.page.scss',
  changeDetection:ChangeDetectionStrategy.OnPush,
})
export class RoadNetworkPage {
  private readonly service=inject(RoadNetworkService);
  private readonly dialog=inject(MatDialog);
  private readonly progress=inject(MutationProgress);
  private readonly snackbar=inject(MatSnackBar);
  private readonly destroyRef=inject(DestroyRef);
  protected readonly status=signal<RoadNetworkStatus|null>(null);
  protected readonly loading=signal(true);
  protected readonly importing=signal(false);
  protected readonly problem=signal<ReturnType<typeof toApiProblem>|null>(null);
  constructor(){this.load();}
  protected load():void {
    this.loading.set(true);this.problem.set(null);
    this.service.status().pipe(finalize(()=>this.loading.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:result=>this.status.set(result),error:error=>this.problem.set(toApiProblem(error))
    });
  }
  protected import():void {
    const current=this.status();
    if(this.importing()||!current?.available||!current.prepared||current.active?.sha256===current.prepared.sha256)return;
    this.importing.set(true);this.problem.set(null);
    this.dialog.open<ConfirmDialog,ConfirmDialogData,boolean>(ConfirmDialog,{data:{
      title:'Import Cebu road network?',
      message:`Activate the prepared OpenStreetMap snapshot dated ${current.prepared.sourceDate} for all Admins. Existing saved routes and tracking data will not change.`,
      confirmLabel:'Import road network'
    }}).afterClosed().pipe(filter(confirmed=>confirmed===true),switchMap(()=>this.progress.run(()=>this.service.importCebu())),
      finalize(()=>this.importing.set(false)),takeUntilDestroyed(this.destroyRef)).subscribe({
      next:result=>{this.status.set(result);this.snackbar.open('Shared Cebu network imported.','Dismiss',{duration:5000});},
      error:error=>this.problem.set(toApiProblem(error))
    });
  }
}
