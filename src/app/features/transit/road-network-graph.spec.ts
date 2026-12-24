import { RoadNetworkDataset, RoadNetworkGraph } from './road-network-graph';
import type { Position } from './geometry-editor.utils';

const p = (x:number,y:number):Position => [123.9+x/110000,10.3+y/111195];
const dataset = (points:Position[], ways:RoadNetworkDataset['ways'], restrictions:RoadNetworkDataset['restrictions']=[]):RoadNetworkDataset => ({
  format:'valryde-road-source-poc-v1',sourceDate:'2026-12-23',
  coverage:{boundary:{type:'Polygon',coordinates:[[p(-1000,-1000),p(1000,-1000),p(1000,1000),p(-1000,1000),p(-1000,-1000)]]}},
  nodes:points.map(([lon,lat],i)=>[i+1,lon,lat]),ways,restrictions,
});
const road = {highway:'primary',oneway:'yes'};

describe('road network graph',()=>{
  it('preserves the road curvature and independently snapped waypoints',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(50,0),p(100,50),p(150,50)],[[1,[1,2,3,4],road]]));
    const input=[p(15,8),p(135,55)];
    const route=g.route(input)!;
    expect(route.waypoints[0][0]).toBeCloseTo(p(15,0)[0],7);
    expect(route.waypoints[0][1]).toBeCloseTo(p(15,0)[1],7);
    expect(route.geometry).toContainEqual(p(50,0));
    expect(route.geometry).toContainEqual(p(100,50));
    expect(route.legs).toHaveLength(1);
    expect(input).toEqual([p(15,8),p(135,55)]);
  });
  it('snaps to the connected carriageway and rejects an impossible reversed one-way route',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(120,0),p(0,15),p(120,15)],[[1,[1,2],road],[2,[4,3],road]]));
    const route=g.route([p(5,0),p(100,14)])!;
    expect(route.waypoints[1][1]).toBeCloseTo(p(100,0)[1],7);
    expect(route.waypoints[1][0]).toBeCloseTo(p(100,0)[0],7);
    const single=new RoadNetworkGraph(dataset([p(0,0),p(120,0)],[[1,[1,2],road]]));
    expect(single.route([p(100,0),p(10,0)])).toBeNull();
  });
  it('honors an intermediate direction across adjacent connected segments',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(100,0),p(200,0)],[[1,[1,2,3],road]]));
    const route=g.route([p(20,2),p(95,3),p(185,6)])!;
    expect(route.legs).toHaveLength(2);
    expect(route.geometry[0]).toEqual(route.waypoints[0]);
    expect(route.geometry.at(-1)).toEqual(route.waypoints[2]);
    expect(route.legs[0].at(-1)).toEqual(route.legs[1][0]);
  });
  it('does not jump ahead to a distant intersection or snap out of area',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(100,0)],[[1,[1,2],road]]));
    expect(g.route([p(120,2)])).toBeNull();
    expect(g.route([p(50,45)])).toBeNull();
    expect(g.route([p(1500,0)])).toBeNull();
    expect(g.route([p(50,10)])!.waypoints[0][0]).toBeCloseTo(p(50,0)[0],7);
  });
  it('obeys a mapped no-turn restriction and excludes unsupported conditional roads',()=>{
    const pts=[p(0,0),p(50,0),p(50,60)];
    const ways:RoadNetworkDataset['ways']=[[1,[1,2],road],[2,[2,3],road]];
    const input=[p(10,0),p(50,55)];
    expect(new RoadNetworkGraph(dataset(pts,ways)).route(input)).not.toBeNull();
    expect(new RoadNetworkGraph(dataset(pts,ways,[[5,{restriction:'no_left_turn'},[['w',1,'from'],['n',2,'via'],['w',2,'to']]]])).route(input)).toBeNull();
    expect(new RoadNetworkGraph(dataset(pts,ways,[[5,{'restriction:conditional':'no_left_turn @ (Mo-Fr)'},[['w',1,'from'],['n',2,'via'],['w',2,'to']]]])).route(input)).toBeNull();
  });
  it('obeys only-turn restrictions',()=>{
    const pts=[p(0,0),p(50,0),p(50,60),p(100,0)];
    const ways:RoadNetworkDataset['ways']=[[1,[1,2],road],[2,[2,3],road],[3,[2,4],road]];
    const rule:RoadNetworkDataset['restrictions']=[[5,{restriction:'only_straight_on'},[['w',1,'from'],['n',2,'via'],['w',3,'to']]]];
    expect(new RoadNetworkGraph(dataset(pts,ways,rule)).route([p(10,0),p(50,55)])).toBeNull();
    expect(new RoadNetworkGraph(dataset(pts,ways,rule)).route([p(10,0),p(95,0)])).not.toBeNull();
  });
  it('does not traverse crossing roads that do not share an OSM node',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(100,0),p(50,-100),p(50,100)],[[1,[1,2],road],[2,[3,4],road]]));
    expect(g.route([p(5,0),p(50,90)])).toBeNull();
  });
  it('rejects a disproportionate detour through a distant connector',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(500,0),p(500,50),p(100,50)],[[1,[1,2,3,4],road]]));
    expect(g.route([p(100,0),p(100,50)])).toBeNull();
  });
  it('excludes conditional and non-drivable ways',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(100,0)],[[1,[1,2],{highway:'primary','oneway:conditional':'yes @ (Mo-Fr)'}]]));
    expect(g.route([p(50,0)])).toBeNull();
  });
  it('rejects equally supported parallel carriageways',()=>{
    const g=new RoadNetworkGraph(dataset([p(0,0),p(120,0),p(0,16),p(120,16)],[[1,[1,2],road],[2,[3,4],road]]));
    expect(g.route([p(10,8),p(100,8)])).toBeNull();
  });
  it('does not block the entire way for a mapped same-way no U-turn',()=>{
    const pts=[p(0,0),p(50,0),p(100,0)];
    const restrictions:RoadNetworkDataset['restrictions']=[[5,{restriction:'no_u_turn'},[['w',1,'from'],['n',2,'via'],['w',1,'to']]]];
    const g=new RoadNetworkGraph(dataset(pts,[[1,[1,2,3],{highway:'primary'}]],restrictions));
    expect(g.route([p(5,0),p(95,0)])).not.toBeNull();
  });
  it('keeps the approach drivable while conservatively forbidding a no-turn via-way connector',()=>{
    const pts=[p(0,0),p(50,0),p(100,0),p(50,30),p(100,30)];
    const ways:RoadNetworkDataset['ways']=[[1,[1,2,3],road],[2,[2,4],road],[3,[4,5],road]];
    const restrictions:RoadNetworkDataset['restrictions']=[[5,{restriction:'no_left_turn'},[['w',1,'from'],['w',2,'via'],['w',3,'to']]]];
    const g=new RoadNetworkGraph(dataset(pts,ways,restrictions));
    expect(g.route([p(10,0),p(95,0)])).not.toBeNull();
    expect(g.route([p(10,0),p(95,30)])).toBeNull();
  });
});
