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

/** Re-route only edited anchors and their immediate neighbors. Untouched saved legs stay intact. */
export interface RoadEditSpan { start:number; end:number; fixedStart:boolean; fixedEnd:boolean }
export function roadEditSpan(old:Position[],next:Position[]):RoadEditSpan|null {
  if(!next.length)return null;
  const same=(a:Position,b:Position)=>samePositions([a],[b]);
  let prefix=0,suffix=0;
  while(prefix<old.length&&prefix<next.length&&same(old[prefix],next[prefix]))prefix++;
  while(suffix<old.length-prefix&&suffix<next.length-prefix&&same(old[old.length-1-suffix],next[next.length-1-suffix]))suffix++;
  if(prefix===old.length&&prefix===next.length)return null;
  return {start:Math.max(0,prefix-1),end:Math.min(next.length,next.length-suffix+1),fixedStart:prefix>0,fixedEnd:suffix>0};
}

/** Keep existing anchor coordinates; road matches may only move the edited controls. */
export function mergeRoadEdit(old:Position[],oldShape:RoadShape|null,next:Position[],span:RoadEditSpan,match:RoadNetworkRoute,max:number):{draft:RouteDraft;manualConnector:boolean}|null {
  const local=next.slice(span.start,span.end);
  if(!validRoadResult(match,local,max))return null;
  const anchors=clonePositions(next);
  for(let i=0;i<match.waypoints.length;i++){
    if((i===0&&span.fixedStart)||(i===match.waypoints.length-1&&span.fixedEnd))continue;
    anchors[span.start+i]=clonePositions([match.waypoints[i]])[0];
  }
  if(anchors.length<2)return {draft:{anchors,shape:null},manualConnector:false};
  const manual=manualShape(old,oldShape,anchors);
  const legs=manual?.legs??anchors.slice(1).map((p,i)=>clonePositions([anchors[i],p]));
  let manualConnector=false;
  const connect=(leg:Position[],point:Position,first:boolean)=>{
    const edge=first?leg[0]:leg[leg.length-1];
    if(samePositions([edge],[point]))return;
    const metres=111195*Math.hypot((edge[0]-point[0])*Math.cos(point[1]*Math.PI/180),edge[1]-point[1]);
    if(metres>2)manualConnector=true;
    if(first)leg.unshift([...point]);else leg.push([...point]);
  };
  for(let i=0;i<match.legs.length;i++){
    const leg=clonePositions(match.legs[i]);
    connect(leg,anchors[span.start+i],true);
    connect(leg,anchors[span.start+i+1],false);
    legs[span.start+i]=leg;
  }
  const geometry=combineLegs(anchors,legs);
  if(geometry.length>max)return null;
  return {draft:{anchors,shape:{legs,geometry}},manualConnector};
}
