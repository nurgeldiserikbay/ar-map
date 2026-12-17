// Orthographic view of 3D landmarks. No inference of surfaces or accuracy.
export function prepareCloud(points){
 if(!Array.isArray(points)||points.length<1||points.length>10000||!points.every(p=>Array.isArray(p)&&p.length===3&&p.every(Number.isFinite)))throw Error('Invalid landmarks');
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(const p of points)for(let i=0;i<3;i++){min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i])}
 const extents=max.map((v,i)=>v-min[i]);
 if(!extents.every(Number.isFinite))throw Error('Invalid bounds');
 const center=min.map((v,i)=>v+extents[i]/2),radius=Math.max(.005,...extents)/2;
 return {points:points.map(p=>p.map((v,i)=>(v-center[i])/radius)),extents};
}
export const presets=Object.freeze({orbit:[Math.PI/4,Math.PI/6],top:[0,Math.PI/2],front:[0,0],side:[Math.PI/2,0]});
export function projectCloud(cloud,{yaw=0,pitch=0,zoom=1,width=800,height=360}={}){
 if(![yaw,pitch,zoom,width,height].every(Number.isFinite)||zoom<.25||zoom>8||width<1||height<1)throw Error('Invalid view');
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch),scale=Math.min(width,height)*.42/Math.sqrt(3)*zoom;
 return cloud.points.map(([x,y,z],i)=>{
  const rx=cy*x-sy*z,rz=sy*x+cy*z,ry=cp*y-sp*rz,depth=sp*y+cp*rz;
  return {i,x:width/2+rx*scale,y:height/2-ry*scale,depth,height:y};
 }).sort((a,b)=>a.depth-b.depth||a.i-b.i);
}
