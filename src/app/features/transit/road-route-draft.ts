import { clonePositions, Position, samePositions } from './geometry-editor.utils';
import type { RoadNetworkRoute } from './road-network-graph';

export type RoadShape = Pick<RoadNetworkRoute, 'geometry'|'legs'>;
export interface RouteDraft { anchors:Position[]; shape:RoadShape|null }
export function cloneShape(shape:RoadShape|null):RoadShape|null {
  return shape ? {geometry:clonePositions(shape.geometry),legs:shape.legs.map(clonePositions)} : null;
}
export function combineLegs(anchors:Position[],legs:Position[][]):Position[] {
  if(anchors.length<=1)return clonePositions(anchors);
  return legs.flatMap((leg,index)=>clonePositions(index?leg.slice(1):leg));
}
/** Preserve untouched curved legs when manual editing is required outside coverage. */
export function manualShape(oldAnchors:Position[],oldShape:RoadShape|null,next:Position[]):RoadShape|null {
  if(!oldShape||next.length<2)return null;
  const key=(a:Position,b:Position)=>JSON.stringify([a,b]);
  const previous=new Map<string,Position[][]>();
  for(let i=0;i<oldAnchors.length-1;i++){
    const k=key(oldAnchors[i],oldAnchors[i+1]),leg=oldShape.legs[i];
    if(leg)previous.set(k,[...(previous.get(k)??[]),leg]);
  }
  const legs=next.slice(1).map((point,i)=>{
    const matches=previous.get(key(next[i],point));
    // Repeated anchor pairs are ambiguous: retain straight fallback rather than guessing a leg.
    return matches?.length===1?clonePositions(matches[0]):clonePositions([next[i],point]);
  });
  return {legs,geometry:combineLegs(next,legs)};
}
/** Reopen dense stored road geometry as sparse edit handles, keeping every saved coordinate verbatim. */
export function savedRoadDraft(geometry:Position[]):RouteDraft {
  if(geometry.length<13)return {anchors:clonePositions(geometry),shape:null};
  const cos=Math.cos(geometry[0][1]*Math.PI/180);
  const dist=(p:Position,a:Position,b:Position)=>{
    const x=(b[0]-a[0])*cos,y=b[1]-a[1],u=(p[0]-a[0])*cos,v=p[1]-a[1];
    const denom=x*x+y*y,t=denom?Math.max(0,Math.min(1,(u*x+v*y)/denom)):0;
    return 111195*Math.hypot(u-x*t,v-y*t);
  };
  let tolerance=12,indices:number[]=[];
  do {
    const keep=new Set([0,geometry.length-1]),stack:[[number,number]]|[number,number][]=[[0,geometry.length-1]];
    while(stack.length){
      const [a,b]=stack.pop()!;
      let best=tolerance,index=-1;
      for(let i=a+1;i<b;i++){const d=dist(geometry[i],geometry[a],geometry[b]);if(d>best){best=d;index=i;}}
      if(index!==-1){keep.add(index);stack.push([a,index],[index,b]);}
    }
    indices=[...keep].sort((a,b)=>a-b);tolerance*=1.6;
  }while(indices.length>140&&tolerance<10000);
  if(indices.length>140) return {anchors:clonePositions(geometry),shape:null};
  const anchors=indices.map(index=>geometry[index]);
  const legs=indices.slice(1).map((index,i)=>clonePositions(geometry.slice(indices[i],index+1)));
  return {anchors:clonePositions(anchors),shape:{geometry:clonePositions(geometry),legs}};
}
export function insertionAnchorIndex(shape:RoadShape|null,index:number):number {
  if(!shape)return index;
  let end=0;
  for(let leg=0;leg<shape.legs.length;leg++){
    end+=shape.legs[leg].length-1;
    if(index<=end)return leg+1;
  }
  return shape.legs.length;
}
export function validRoadResult(result:RoadNetworkRoute,requested:Position[],max:number):boolean{
  const valid=(p:Position)=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90;
  return result.waypoints.length===requested.length&&result.waypoints.every(valid)&&result.geometry.length<=max&&result.geometry.every(valid)&&
    result.legs.length===Math.max(0,requested.length-1)&&result.legs.every((leg,i)=>leg.length>=2&&leg.every(valid)&&
      samePositions([leg[0],leg[leg.length-1]],[result.waypoints[i],result.waypoints[i+1]]))&&
    samePositions(combineLegs(result.waypoints,result.legs),result.geometry);
}
