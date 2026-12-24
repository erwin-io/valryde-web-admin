import { savedRoadDraft, manualShape, insertionAnchorIndex,validRoadResult,roadEditSpan,mergeRoadEdit } from './road-route-draft';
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
  it('limits insertion and motion to neighboring legs without moving legacy controls',()=>{
    const d:Position=[123.83,10.23],insert:Position=[123.815,10.216],snapped:Position=[123.81501,10.21601],bend:Position=[123.817,10.218];
    const old={geometry:[a,mid,b,c,d],legs:[[a,mid,b],[b,c],[c,d]]};
    const next=[a,b,insert,c,d],span=roadEditSpan([a,b,c,d],next)!;
    expect(span).toEqual({start:1,end:4,fixedStart:true,fixedEnd:true});
    const shiftedB:Position=[b[0]+0.00001,b[1]],shiftedC:Position=[c[0]+0.00001,c[1]];
    const match={waypoints:[shiftedB,snapped,shiftedC],geometry:[shiftedB,snapped,bend,shiftedC],legs:[[shiftedB,snapped],[snapped,bend,shiftedC]]};
    const merged=mergeRoadEdit([a,b,c,d],old,next,span,match,100)!;
    expect(merged.draft.anchors).toEqual([a,b,snapped,c,d]);
    expect(merged.draft.shape?.legs[0]).toEqual([a,mid,b]);
    expect(merged.draft.shape?.legs.at(-1)).toEqual([c,d]);
    expect(merged.draft.shape?.geometry).toEqual([a,mid,b,shiftedB,snapped,bend,shiftedC,c,d]);
  });
  it('rejects malformed or disconnected worker results',()=>{
    expect(validRoadResult({waypoints:[a,b],geometry:[a,mid,b],legs:[[a,mid,b]]},[a,b],100)).toBe(true);
    expect(validRoadResult({waypoints:[a,b],geometry:[a,c],legs:[[a,c]]},[a,b],100)).toBe(false);
    expect(validRoadResult({waypoints:[a,b],geometry:[a,mid,b],legs:[[a,mid,b]]},[a,b],2)).toBe(false);
  });
});
