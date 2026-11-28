import assert from 'node:assert/strict';
import {test} from 'node:test';
import {packaged} from './package.ts';
import {providers} from '../src/providers.ts';
import {screenElements, smallWidth} from '../src/screens.ts';

function frames(id:string,side:number) {
  const data=packaged(`animations/${id}-${side}.anim`);
  assert.equal(data.toString('ascii',0,8),'bicycle1');
  assert.equal(data[9],side===1?18:132);assert.equal(data[10],side===1?6:9);
  assert.equal(data[11],2);assert.equal(data[16],4);
  assert.equal(data.readUInt32LE(26),1,'Firmware requires a default section');
  assert.equal(data.readUInt32LE(34),0);
  assert.equal(data.readUInt32LE(38),data.readUInt32LE(30)-1);
  assert.equal(data.toString('ascii',46,54),'default\0');
  const result:Buffer[]=[];let offset=34+data.readUInt32LE(18);let pixels=Buffer.alloc(0);
  assert.equal(data.readUInt32LE(42),offset,'Default section must point to the first frame');
  for(let i=0;i<data.readUInt32LE(30);i++) {
    const encoding=data[offset];const bytes=data.readUInt16LE(offset+3);
    assert.equal(data.readUInt16LE(offset+1),0);offset+=5;
    if(encoding===0x10) pixels=data.subarray(offset,offset+bytes);
    else {assert.equal(encoding,0);assert.equal(bytes,0);}
    assert.equal(pixels.length,data[9]*data[10]*4);
    result.push(pixels);offset+=bytes;
  }
  assert.equal(offset,data.length);return result;
}

test('packaged name animations pause at both ends, reverse their frames, and never become blank',()=>{
  for(const provider of providers) {
    const all=frames(provider.id,1);
    assert.ok(all.every(frame=>frame.some((value,i)=>i%4===3&&value>0)));
    assert.equal(frames(provider.id,2).length,1,'Fitting rear labels need no animation');
    if(all.length===1) {
      const columns=Array.from({length:18},(_,x)=>x).filter(x=>Array.from({length:6},(_,y)=>y).some(y=>all[0][(y*18+x)*4+3]>0));
      assert.ok(Math.abs(columns[0]-(17-columns.at(-1)!))<=1,'Fitting names must have balanced visible margins');
      continue;
    }
    assert.ok(all.slice(0,6).every(frame=>frame.equals(all[0])));
    const path=all.filter((frame,i)=>!i||!frame.equals(all[i-1]));
    path.push(path[0]);
    assert.deepEqual(path,path.toReversed(),'Motion must bounce rather than wrap');
    const end=path[Math.floor(path.length/2)];
    assert.equal(all.filter(frame=>frame.equals(end)).length,6,'Pause for 1.5 seconds at the far end');
  }
});

test('healthy header and incident status fit beside the provider panel and refresh indicator',()=>{
  for(const active of [false,true]) for(const showName of [false,true]) for(const refreshing of [false,true]) {
    const current={level:active?1 as const:0 as const,incidents:active?1:0,checkedAt:1000,affected:active?[{name:'API',startedAt:0}]:[]};
    const frame=screenElements(providers[0],current,true,active?'ISSUES':'ALL UP',1000,false,0,false,1,showName,refreshing,'',true);
    const get=(id:string)=>frame.find(element=>element.id===id)!;
    const label=frame.find(e=>e.id==='front-text-1'&&e.type==='text')!;
    assert.ok(label.type==='text');
    assert.equal(label.text,active?'API':'ALL UP');
    const panel=get('front-rectangle-0');
    assert.ok(panel.type==='rectangle');
    if(active) {
      // A card names the service in the status colour; there is no separate status mark.
      assert.equal(label.color,'#FFB000FF');
      assert.ok(!frame.some(e=>e.display==='front'&&e.type==='image'&&e.path.includes('dot-')));
    } else {
      // Healthy: the check sits 3 px before its label, and the line stays left of the panel.
      const status=frame.find(element=>element.type==='image'&&element.path.includes('check-'))!;
      assert.deepEqual([status.x,status.y],[label.x!-10,4]);
      assert.ok(label.x!+smallWidth('ALL UP')<panel.x!,'The healthy line stays left of the panel');
      assert.ok(status.z_index!>panel.z_index!,'Panel must not cover the status');
    }
    if(showName) {
      const name=get('front-animation-0');
      const animation=packaged(`animations/${providers[0].id}-1.anim`);
      assert.equal(name.y!-panel.y!,panel.y!+panel.height!-name.y!-animation[10],'Name frame must have equal vertical margins');
      assert.equal(name.x,panel.x);
      assert.equal(animation[9],panel.width,'Name uses the full panel width');
    }
    const refresh=frame.find(element=>element.type==='rectangle'&&element.fill_colors?.[0]==='#409CFFFF');
    assert.equal(!!refresh,refreshing);
    if(refresh?.type==='rectangle') {
      // The debug marker sits left of the panel, clear of the text.
      assert.deepEqual([refresh.x,refresh.y,refresh.width,refresh.height],[50,1,3,3]);
      assert.ok(refresh.x!+refresh.width!<panel.x!,'Refresh must sit left of the panel');
      assert.ok(label.align==='top_mid'?label.x!+smallWidth(label.text)/2<refresh.x!:label.x!+smallWidth(label.text)<refresh.x!,'Text must not reach the refresh marker');
    }
    // The rear logo (16 px) and status icon (14 px) share a centerline.
    assert.equal(get('back-image-1').y!+7,get('back-image-0').y!+8);
  }
});


test('every provider logo stays centered in its panel through incidents and refreshes',()=>{
  for(const provider of providers) for(const active of [false,true]) for(const refreshing of [false,true]) {
    const current={level:active?1 as const:0 as const,incidents:active?1:0,checkedAt:1000,affected:active?[{name:'API',startedAt:0}]:[]};
    const frame=screenElements(provider,current,true,active?'ISSUES':'ALL UP',1000,false,0,false,1,false,refreshing,'',true);
    const panel=frame.find(e=>e.id==='front-rectangle-0')!;
    const logo=frame.find(e=>e.type==='image'&&e.path===`images/${provider.id}.png`&&e.display==='front')!;
    assert.ok(panel.type==='rectangle','Missing provider panel');
    // Read the packaged PNG dimensions, not a separate hard-coded layout size.
    const png=packaged(`images/${provider.id}.png`);
    const width=png.readUInt32BE(16),height=png.readUInt32BE(20);
    assert.equal(logo.x!-panel.x!,panel.x!+panel.width!-logo.x!-width,'Horizontal margins must match');
    assert.equal(logo.y!-panel.y!,panel.y!+panel.height!-logo.y!-height,'Vertical margins must match');
    assert.ok(logo.x!>=panel.x!&&logo.x!+width<=panel.x!+panel.width!,'Logo stays inside the panel');
  }
});
