import { savedRoadDraft, manualShape, insertionAnchorIndex,validRoadResult } from './road-route-draft';
import type { Position } from './geometry-editor.utils';
describe('road geometry and control anchors',()=>{
  const a:Position=[123.8,10.2],b:Position=[123.81,10.21],c:Position=[123.82,10.22],mid:Position=[123.804,10.208];
  it('retains every saved curve while reopening with sparse controls',()=>{
    const input:Position[]=Array.from({length:100},(_,i)=>[123.8+i/100000,10.2+i/100000]);
    const draft=savedRoadDraft(input);
    expect(draft.anchors).toEqual([input[0],input[99]]);
    expect(draft.shape?.geometry).toEqual(input);
    expect(draft.shape?.legs[0]).toEqual(input);
    expect(insertionAnchorIndex(draft.shape,42)).toBe(1);
  });
  it('preserves unrelated curved legs during manual fallback while changing only affected segments',()=>{
    const old={geometry:[a,mid,b,c],legs:[[a,mid,b],[b,c]]};
    const newEnd:Position=[123.83,10.23];
    const shape=manualShape([a,b,c],old,[a,b,c,newEnd]);
    expect(shape?.geometry).toEqual([a,mid,b,c,newEnd]);
    expect(insertionAnchorIndex(shape,2)).toBe(1);
    expect(insertionAnchorIndex(shape,3)).toBe(2);
  });
  it('rejects malformed or disconnected worker results',()=>{
    expect(validRoadResult({waypoints:[a,b],geometry:[a,mid,b],legs:[[a,mid,b]]},[a,b],100)).toBe(true);
    expect(validRoadResult({waypoints:[a,b],geometry:[a,c],legs:[[a,c]]},[a,b],100)).toBe(false);
    expect(validRoadResult({waypoints:[a,b],geometry:[a,mid,b],legs:[[a,mid,b]]},[a,b],2)).toBe(false);
  });
});
