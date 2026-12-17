import test from 'node:test';
import assert from 'node:assert/strict';
import {prepareCloud,projectCloud,presets} from './ui/landmark-view.mjs';
test('cloud preserves original extents and centers coordinates',()=>{
 const points=[[10,20,30],[14,22,38]],cloud=prepareCloud(points);
 assert.deepEqual(cloud.extents,[4,2,8]);
 assert.deepEqual(cloud.points,[[-.5,-.25,-1],[.5,.25,1]]);
 assert.deepEqual(points,[[10,20,30],[14,22,38]]);
});
test('top front and side project the expected spatial axes',()=>{
 const cloud=prepareCloud([[-1,-1,-1],[1,1,1],[0,0,0]]);
 const draw=name=>projectCloud(cloud,{yaw:presets[name][0],pitch:presets[name][1]});
 const byId=(p,i)=>p.find(v=>v.i===i);
 const front=draw('front'),top=draw('top'),side=draw('side');
 assert.equal(byId(front,2).x,400);assert.equal(byId(front,2).y,180);
 assert.ok(byId(front,1).x>400&&byId(front,1).y<180);
 assert.ok(byId(top,1).x>400&&byId(top,1).y>180);
 assert.ok(byId(side,1).x<400&&byId(side,1).y<180);
 for(const p of [front,top,side,draw('orbit')])assert.ok(p.every((v,i)=>i===0||p[i-1].depth<=v.depth));
});
test('zoom is bounded and degenerate clouds remain finite',()=>{
 const cloud=prepareCloud([[5,5,5]]);
 assert.deepEqual(cloud.extents,[0,0,0]);
 assert.equal(projectCloud(cloud,{zoom:8})[0].x,400);
 assert.throws(()=>projectCloud(cloud,{zoom:9}));
 assert.throws(()=>prepareCloud([]));assert.throws(()=>prepareCloud([[NaN,0,0]]));
 assert.throws(()=>prepareCloud(Array(10001).fill([0,0,0])));
 assert.throws(()=>prepareCloud([[-1e308,0,0],[1e308,0,0]]));
});
