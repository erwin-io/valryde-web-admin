import type { Position } from './geometry-editor.utils';

type Tags = Record<string, string>;
type Member = ['n' | 'w' | 'r', number, string];
type Ring = Position[];
export interface RoadNetworkDataset {
  format: 'valryde-road-source-poc-v1';
  sourceDate: string;
  coverage: { boundary: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } };
  nodes: [number, number, number][];
  ways: [number, number[], Tags][];
  restrictions: [number, Tags, Member[]][];
}

export interface RoadNetworkRoute {
  waypoints: Position[];
  geometry: Position[];
  legs: Position[][];
}
interface Edge { from: number; to: number; way: number; distance: number; next?: Edge }
interface Segment { a: number; b: number; forward?: Edge; reverse?: Edge }
interface Snap { edge: Edge; t: number; point: Position; distance: number }
interface Turn { no: Set<number>; only: Set<number> }
interface Label { node: number; edge: Edge; distance: number; priority: number; previous?: Label }
interface Leg { geometry: Position[]; distance: number }
interface Choice { snap: Snap; cost: number; previous?: Choice; leg?: Leg }
const METRES = 111195;
const GRID = 0.001;
const SNAP_RADIUS = 25;
const LONGITUDINAL_SLACK = 4;
const MAX_CANDIDATES = 8;
const MAX_ANCHORS = 150;
const MAX_GEOMETRY = 10_000;
const MAX_VISITS = 250_000;
const MAX_EDGE_CHECKS = 1_000_000;
const MAX_ROUTE_MS = 1200;
const DRIVABLE = new Set(['motorway','motorway_link','trunk','trunk_link','primary','primary_link',
  'secondary','secondary_link','tertiary','tertiary_link','unclassified','residential','living_street','service','road']);
const DENIED = new Set(['no','private','agricultural','forestry','delivery','customers','destination']);

function distance(a: Position, b: Position): number {
  const scale = Math.cos((a[1] + b[1]) / 2 * Math.PI / 180);
  return METRES * Math.hypot((a[0] - b[0]) * scale, a[1] - b[1]);
}

function validPoint(p: Position): boolean {
  return Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
}

function inRing(p: Position, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    const cross = (p[1] - a[1]) * (b[0] - a[0]) - (p[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(cross) < 1e-12 && p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0])
      && p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1])) return true;
    if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) {
      inside = !inside;
    }
  }
  return inside;
}

function inCoverage(p: Position, boundary: RoadNetworkDataset['coverage']['boundary']): boolean {
  const polygons = boundary.type === 'Polygon' ? [boundary.coordinates] : boundary.coordinates;
  return polygons.some(poly => poly.length && inRing(p, poly[0]) && !poly.slice(1).some(ring => inRing(p, ring)));
}

function project(p: Position, a: Position, b: Position): { t: number; point: Position; distance: number } | null {
  const scale = Math.cos(p[1] * Math.PI / 180);
  const x = (b[0] - a[0]) * scale * METRES, y = (b[1] - a[1]) * METRES;
  const length2 = x*x + y*y;
  if (length2 < 0.01) return null;
  const u = ((p[0] - a[0]) * scale * METRES * x + (p[1] - a[1]) * METRES * y) / length2;
  const t = Math.max(0, Math.min(1, u));
  // Avoid snapping to a junction far ahead/behind the actual drop.
  if (Math.abs(u - t) * Math.sqrt(length2) > LONGITUDINAL_SLACK) return null;
  const point: Position = [a[0] + t*(b[0] - a[0]), a[1] + t*(b[1] - a[1])];
  return { t, point, distance: distance(p, point) };
}

function allowedDirection(tags: Tags): number {
  if (!DRIVABLE.has(tags['highway']) || tags['area'] === 'yes' ||
      Object.keys(tags).some(k => /^(oneway|access|vehicle|motor_vehicle|motorcar|psv|bus):conditional$/.test(k)) ||
      ['access','vehicle','motor_vehicle','motorcar','psv','bus'].some(k => DENIED.has(tags[k]))) return 0;
  const one = tags['oneway'];
  if (['yes','1','true'].includes(one)) return 1;
  if (one === '-1') return -1;
  if (['no','0','false'].includes(one)) return 2;
  if (one !== undefined) return 0;
  return tags['junction'] === 'roundabout' || tags['highway'] === 'motorway' ? 1 : 2;
}

class MinHeap {
  private readonly items: Label[] = [];
  push(item: Label): void {
    let i = this.items.push(item) - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.items[parent].priority <= item.priority) break;
      this.items[i] = this.items[parent]; i = parent;
    }
    this.items[i] = item;
  }
  pop(): Label | undefined {
    const first = this.items[0], last = this.items.pop();
    if (!first || !last || !this.items.length) return first;
    let i = 0;
    for (;;) {
      let child = i*2+1;
      if (child >= this.items.length) break;
      if (child+1 < this.items.length && this.items[child+1].priority < this.items[child].priority) child++;
      if (this.items[child].priority >= last.priority) break;
      this.items[i] = this.items[child]; i = child;
    }
    this.items[i] = last;
    return first;
  }
}

/** Conservative browser POC; mapped road rules only, not real-time traffic, lane or closure authority. */
export class RoadNetworkGraph {
  private readonly nodes = new Map<number, Position>();
  private readonly grid = new Map<string, Segment[]>();
  private readonly outgoing = new Map<number, Edge>();
  private readonly turns = new Map<string, Turn>();
  private readonly forbiddenWayTransitions = new Set<string>();
  private visits = 0;
  private checks = 0;
  private deadline = 0;

  private readonly boundary: RoadNetworkDataset['coverage']['boundary'];

  constructor(dataset: RoadNetworkDataset) {
    this.boundary = dataset.coverage.boundary;
    if (dataset.format !== 'valryde-road-source-poc-v1') throw new Error('Unsupported road dataset');
    const blockedWays = new Set<number>();
    for (const [,tags,members] of dataset.restrictions) {
      const via = members.filter(m => m[2] === 'via');
      const from = members.filter(m => m[2] === 'from');
      const to = members.filter(m => m[2] === 'to');
      const restriction = tags['restriction'];
      // Unsupported via-way, conditional/mode-specific and multipart restrictions:
      // exclude their member ways rather than claim legality from incomplete rules.
      // A no-turn via-way relation is conservatively handled by forbidding
      // entry to its connector from the listed approach (even if it could be
      // legal to leave that connector elsewhere). Do not disable entire
      // main carriageways because one U-turn connector is restricted.
      const noViaWay = typeof restriction === 'string' && restriction.startsWith('no_')
        && from.length === 1 && from[0][0] === 'w' && via.length >= 1 && via.every(m => m[0] === 'w')
        && !Object.keys(tags).some(k => k.startsWith('restriction:'));
      if (noViaWay) {
        for (const member of via) this.forbiddenWayTransitions.add(`${from[0][1]}:${member[1]}`);
        continue;
      }
      const simple = via.length === 1 && via[0][0] === 'n' && from.length === 1 && from[0][0] === 'w'
        && to.length === 1 && to[0][0] === 'w' &&
        typeof restriction === 'string' && /^(no|only)_/.test(restriction) &&
        !tags['except'] && !Object.keys(tags).some(k => k.startsWith('restriction:'));
      // The search disallows immediate reversals, including mapped same-way no_u_turn.
      if (simple && restriction === 'no_u_turn' && from[0][1] === to[0][1]) continue;
      if (!simple || from[0][1] === to[0][1]) {
        for (const [type,ref] of members) if (type === 'w') blockedWays.add(ref);
        continue;
      }
      const key = `${via[0][1]}:${from[0][1]}`;
      const rule = this.turns.get(key) ?? { no: new Set<number>(), only: new Set<number>() };
      (restriction.startsWith('no_') ? rule.no : rule.only).add(to[0][1]);
      this.turns.set(key, rule);
    }
    for (const [id,lon,lat] of dataset.nodes) {
      const point: Position = [lon,lat];
      if (validPoint(point)) this.nodes.set(id, point);
    }
    for (const [way,refs,tags] of dataset.ways) {
      const dir = allowedDirection(tags);
      if (!dir || blockedWays.has(way)) continue;
      for (let i = 1; i < refs.length; i++) {
        const a = refs[i-1], b = refs[i];
        const p = this.nodes.get(a), q = this.nodes.get(b);
        if (!p || !q || a === b) continue;
        const metres = distance(p,q);
        if (metres < 0.1) continue;
        const minX = Math.floor(Math.min(p[0],q[0])/GRID), maxX = Math.floor(Math.max(p[0],q[0])/GRID);
        const minY = Math.floor(Math.min(p[1],q[1])/GRID), maxY = Math.floor(Math.max(p[1],q[1])/GRID);
        if ((maxX-minX+1)*(maxY-minY+1) > 4000) continue;
        const forward: Edge|undefined = dir > 0 ? {from:a,to:b,way,distance:metres,next:this.outgoing.get(a)} : undefined;
        const reverse: Edge|undefined = dir !== 1 ? {from:b,to:a,way,distance:metres,next:this.outgoing.get(b)} : undefined;
        if (forward) this.outgoing.set(a,forward);
        if (reverse) this.outgoing.set(b,reverse);
        const segment: Segment = {a,b,forward,reverse};
        for (let x=minX; x<=maxX; x++) for (let y=minY; y<=maxY; y++) {
          const key = `${x}:${y}`, list = this.grid.get(key);
          if (list) list.push(segment); else this.grid.set(key,[segment]);
        }
      }
    }
  }

  covers(point: Position): boolean {
    return validPoint(point) && inCoverage(point, this.boundary);
  }

  route(points: readonly Position[]): RoadNetworkRoute | null {
    if (!points.length || points.length > MAX_ANCHORS || points.some(p => !this.covers(p))) return null;
    this.visits = 0; this.checks = 0; this.deadline = performance.now()+MAX_ROUTE_MS;
    const snaps = points.map(p => this.candidates(p));
    if (snaps.some(c => !c.length)) return null;
    if (points.length === 1) {
      const p = snaps[0][0].point;
      return {waypoints:[[...p]],geometry:[[...p]],legs:[]};
    }
    let choices: Choice[] = snaps[0].map(snap => ({snap,cost:snap.distance}));
    for (let i=1; i<points.length; i++) {
      const next: Choice[]=[];
      const direct = distance(points[i-1],points[i]);
      // Explicit nearby anchor pairs should not silently jump to remote intersections or U-turns.
      const limit = Math.min(25_000, Math.max(direct*2.5+20,direct+70));
      for (const snap of snaps[i]) {
        let best: Choice | undefined;
        for (const prior of choices) {
          if (this.exhausted()) return null;
          const leg = this.connect(prior.snap,snap,limit);
          if (!leg) continue;
          // Favor the carriageway aligned with the local direction of travel
          // instead of a connector that adds a sideways/return movement.
          const heading = direct < 500 ? this.headingPenalty(prior.snap.edge,points[i-1],points[i])
            + this.headingPenalty(snap.edge,points[i-1],points[i]) : 0;
          const cost = prior.cost+leg.distance+snap.distance+heading;
          if (!best || cost<best.cost) best={snap,cost,previous:prior,leg};
        }
        if (best) next.push(best);
      }
      if (!next.length) return null;
      choices = next;
    }
    choices.sort((a,b)=>a.cost-b.cost);
    const unpack=(choice:Choice):Choice[]=>{
      const path:Choice[]=[];
      for(let c:Choice|undefined=choice; c; c=c.previous) path.push(c);
      return path.reverse();
    };
    const path=unpack(choices[0]);
    // Two almost indistinguishable scores but substantially different snapped
    // anchor locations suggest an ambiguous parallel carriageway, not certainty.
    for (const other of choices.slice(1)) {
      if (other.cost-choices[0].cost>2) break;
      const alternative=unpack(other);
      if (alternative.some((choice,i)=>distance(choice.snap.point,path[i].snap.point)>6)) return null;
    }
    const legs=path.slice(1).map(c=>c.leg!.geometry);
    const geometry=legs.flatMap((leg,i)=>i ? leg.slice(1):leg);
    if(geometry.length<2 || geometry.length>MAX_GEOMETRY) return null;
    return {waypoints:path.map(c=>[...c.snap.point]),geometry,legs};
  }

  private candidates(p: Position): Snap[] {
    const dx = SNAP_RADIUS / (METRES*Math.max(0.1,Math.cos(p[1]*Math.PI/180)));
    const dy = SNAP_RADIUS/METRES;
    const segments = new Set<Segment>();
    for(let x=Math.floor((p[0]-dx)/GRID);x<=Math.floor((p[0]+dx)/GRID);x++)
      for(let y=Math.floor((p[1]-dy)/GRID);y<=Math.floor((p[1]+dy)/GRID);y++)
        for(const segment of this.grid.get(`${x}:${y}`)??[]) segments.add(segment);
    const result: Snap[]=[];
    for(const segment of segments) {
      if (++this.checks>MAX_EDGE_CHECKS || performance.now()>this.deadline) return [];
      const s=project(p,this.nodes.get(segment.a)!,this.nodes.get(segment.b)!);
      if(!s || s.distance>SNAP_RADIUS) continue;
      if(segment.forward) result.push({edge:segment.forward,point:s.point,distance:s.distance,t:s.t});
      if(segment.reverse) result.push({edge:segment.reverse,point:s.point,distance:s.distance,t:1-s.t});
    }
    return result.sort((a,b)=>a.distance-b.distance).slice(0,MAX_CANDIDATES);
  }

  private headingPenalty(edge:Edge, from:Position, to:Position): number {
    const a=this.nodes.get(edge.from)!, b=this.nodes.get(edge.to)!;
    const d=distance(from,to);
    if(d<10) return 0;
    const scale=Math.cos((from[1]+to[1])/2*Math.PI/180);
    const dot=((b[0]-a[0])*(to[0]-from[0])*scale*scale+(b[1]-a[1])*(to[1]-from[1]))*METRES*METRES;
    const cosine=Math.max(-1,Math.min(1,dot/(edge.distance*d)));
    return 18*(1-cosine);
  }

  private exhausted(): boolean {
    return this.visits>=MAX_VISITS || this.checks>=MAX_EDGE_CHECKS || performance.now()>this.deadline;
  }
  private turnAllowed(node:number, from:Edge, to:Edge): boolean {
    if (from.from === to.to || this.forbiddenWayTransitions.has(`${from.way}:${to.way}`)) return false; // Never manufacture an immediate U-turn.
    const rule=this.turns.get(`${node}:${from.way}`);
    return !rule || (!rule.no.has(to.way) && (!rule.only.size || (rule.only.size===1 && rule.only.has(to.way))));
  }
  private connect(a:Snap,b:Snap,limit:number):Leg|null {
    if(a.edge===b.edge && b.t>=a.t) {
      const metres=(b.t-a.t)*a.edge.distance;
      return metres>0.01 && metres<=limit ? {geometry:[[...a.point],[...b.point]],distance:metres}:null;
    }
    const end=b.t*b.edge.distance, start=(1-a.t)*a.edge.distance;
    const heap=new MinHeap();
    const target=this.nodes.get(b.edge.from)!;
    const heuristic=(node:number)=>distance(this.nodes.get(node)!,target)+end;
    const first:Label={node:a.edge.to,edge:a.edge,distance:start,priority:start+heuristic(a.edge.to)};
    const keyFor=(edge:Edge)=>`${edge.from}:${edge.to}:${edge.way}`;
    heap.push(first);
    const best=new Map<string,number>([[keyFor(first.edge),start]]);
    while(!this.exhausted()) {
      const current=heap.pop();
      if(!current || current.priority>limit) break;
      this.visits++;
      if(best.get(keyFor(current.edge))!==current.distance) continue;
      if(current.node===b.edge.from && this.turnAllowed(current.node,current.edge,b.edge)) {
        const nodes:Position[]=[];
        for(let l:Label|undefined=current;l;l=l.previous) {
          if(nodes.length>MAX_GEOMETRY) return null;
          nodes.push(this.nodes.get(l.node)!);
        }
        nodes.reverse();
        const path=[a.point,...nodes,b.point];
        const geometry=path.filter((p,i)=>!i||distance(path[i-1],p)>0.01).map((p):Position=>[...p]);
        const metres=current.distance+end;
        return geometry.length>=2?{geometry,distance:metres}:null;
      }
      for(let edge=this.outgoing.get(current.node);edge;edge=edge.next) {
        if(++this.checks>MAX_EDGE_CHECKS) return null;
        if(!this.turnAllowed(current.node,current.edge,edge)) continue;
        const metres=current.distance+edge.distance;
        // Lower bound pruning avoids exploring remote branches.
        const priority=metres+heuristic(edge.to);
        if(priority>limit) continue;
        const key=keyFor(edge);
        if(metres>=(best.get(key)??Infinity)) continue;
        best.set(key,metres); heap.push({node:edge.to,edge,distance:metres,priority,previous:current});
      }
    }
    return null;
  }
}
