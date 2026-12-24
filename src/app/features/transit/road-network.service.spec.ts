import { validActive,validPackage, type ActiveRoadNetwork } from './road-network.service';
describe('shared road network integrity',()=>{
  const active:ActiveRoadNetwork={region:'cebu',sha256:'a'.repeat(64),bytes:3,sourceDate:'2026-12-23',version:'123',
    url:'https://res.cloudinary.com/valryde/raw/upload/v123/valryde/road-network/cebu-current.json'};
  it('only accepts the exact versioned Cloudinary path',()=>{
    expect(validActive(active)).toBe(true);
    expect(validActive({...active,url:active.url.replace('.json','.bin')})).toBe(false);
    expect(validActive({...active,url:'https://evil.test/cebu-current.json'})).toBe(false);
    expect(validActive({...active,url:active.url.replace('/v123/','/v124/')})).toBe(false);
    expect(validActive({...active,bytes:10000001})).toBe(false);
  });
  it('checks digest and byte count before use',async()=>{
    const bytes=new Uint8Array([1,2,3]).buffer;
    const digest=await crypto.subtle.digest('SHA-256',bytes);
    const sha256=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    expect(await validPackage(bytes,{...active,sha256})).toBe(true);
    expect(await validPackage(bytes,active)).toBe(false);
    expect(await validPackage(bytes,{...active,sha256,bytes:4})).toBe(false);
  });
});
