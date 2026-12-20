const fs=require('fs'), vm=require('vm'), assert=require('assert/strict');
const ctx={window:{},document:{getElementById:()=>null},console,L:{geoJSON(){throw stop}}};
const stop=new Error('end before rendering');
const scripts = [...fs.readFileSync('index.html','utf8').matchAll(/<script src="(js\/clustering\/[^"?]+\.js)(?:\?[^"]*)?"/g)];
assert.equal(scripts.length,10);
vm.createContext(ctx);
for(const [,file] of scripts) vm.runInContext(fs.readFileSync(file,'utf8'),ctx,{filename:file});
const b=fs.readFileSync('data/buildings_pop.dbf');
const points=[], labels=[];
let total=0,zeros=0,missing=0;
for(let i=b.readUInt16LE(8);i+b.readUInt16LE(10)<=b.length;i+=b.readUInt16LE(10)){
 if(b[i]===42)continue;
 const raw=b.toString('ascii',i+11,i+21).trim();
 const n=/^\d+$/.test(raw)?Number(raw):null;
 if(n===null)missing++; if(n===0)zeros++;
 total+=n??0;
 const j=points.length;
 const p=ctx.featureToBuildingPoint({geometry:{type:'Point',coordinates:[104+j%10/100,52]},properties:{Насел:raw}},j);
 assert.equal(p.population,n);
 points.push(p); labels.push(j%10-1);
}
assert.throws(()=>ctx.displayClusteringResults(points,labels,'test'),e=>e===stop);
assert.equal(ctx.window.populationBalanceResult.total,total);
assert.equal(ctx.window.populationBalanceResult.missing,missing);
assert.equal(ctx.readPopulation({Насел:0,inhab:100}),0);
assert.equal(ctx.readPopulation({inhab:1.6}),2);
const zones=ctx.window.currentCentroids;
zones.forEach((z,i)=>z.profile.nOrgs=i);
ctx.estimateOD(zones,1.5,5).forEach((row,i)=>{
 assert.equal(row[0],0);
 assert(Math.abs(row.reduce((a,b)=>a+b,0)-zones[i].totalPopulation*1.5)<1e-6);
});
console.log(points.length,zeros,ctx.window.populationBalanceResult);
