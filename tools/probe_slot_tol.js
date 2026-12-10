/* v0.108 探查：judgeFlex 的槽位松弛到底放行多大的单片偏位。
 * 用法：node tools/probe_slot_tol.js
 * 结论（四巧板 144 样本 / 单方向二分）：中位 0.537u、p90 与最大都是 0.769u，
 * 而名义口径 FREE.slotTolU = 0.45u —— 因为 relaxBySlots 是「按整幅质心对齐」
 * 后再量每块到槽位的距离，一块挪开会把整幅质心一起带走，单块实际可容忍
 * 的位移就被放大成 R/(1-w)（w 是该块占整幅面积的比例）。
 * 这是 v0.104 取消吸附、改用松弛兜手摆误差时留下的口径，与 v0.108 无关；
 * 是否收紧见 docs/v0.108 末尾「待定」。 */
/* 量「judgeFlex 槽位松弛」实际放行多大单片偏位：每关每块沿 4 个方向推，
 * 二分找「仍判过」的最大位移（单位 u）。用途：看 slotTolU=0.45 的名义口径
 * 与真实放行量差多少。 */
const path=require('path');const ROOT=path.join(__dirname,'..');
require(path.join(ROOT,'js/levels.js'));
const G=require(path.join(ROOT,'js/geom.js'));
const J=require(path.join(ROOT,'js/judge.js'));
const CFG=require(path.join(ROOT,'js/config.js'));
const FREE=CFG.FREE;
const SETS=globalThis.TANGRAM_SETS;
function ctxOf(k){
  const S=SETS[k], DS=S.dataset, U=DS.unitScale, P=DS.pieces;
  const LOCAL={}; Object.keys(P).forEach(id=>{LOCAL[id]=G.makeLocal(P[id].base).map(v=>[v[0]*U,v[1]*U]);});
  return {S,DS,U,LOCAL};
}
function mk(c,lv){
  const f=new J.FreeJudge(), U=c.U;
  f.pass=FREE.passDiff; f.near=FREE.nearDiff;
  f.bandCells=FREE.bandU==null?FREE.bandCells:Math.max(1,Math.round(FREE.bandU*U/4));
  f.rawCapDiff=FREE.rawCapDiff; f.rawAltCap=FREE.rawAltCap;
  f.homeTol=FREE.homeTol; f.inTol=FREE.inTol; f.holeTol=FREE.holeTol; f.holeAbsTol=FREE.holeAbsTol;
  f.shapeTol=FREE.shapeTol; f.chunkR=FREE.chunkR; f.chunkTol=FREE.chunkTol;
  f.tileTolU=FREE.tileTolU; f.tileMinFrac=FREE.tileMinFrac;
  f.inTolAlt=FREE.inTolAlt; f.inTolAltAbs=FREE.inTolAltAbs;
  f.gridTolDeg=FREE.gridTolDeg; f.inPlaceTol=FREE.inPlaceTol; f.spinBadMax=FREE.spinBadMax;
  f.unitPx=U; f.altMinPieces=FREE.altMinPieces;
  f.altTiling=c.DS.pieceOrder.length>=FREE.altMinPieces;
  f.setPieces(lv.solution.map(st=>G.toWorld(c.LOCAL[st.id],st)));
  return f;
}
function passes(c,lv,id,d,ang,D){
  const pose=lv.solution.map(s=>({id:s.id,x:s.x,y:s.y,angle:s.angle,flipped:!!s.flipped}));
  const t=pose.find(p=>p.id===id);
  t.x+=Math.cos(ang)*d; t.y+=Math.sin(ang)*d;
  const polys=pose.map(st=>G.toWorld(c.LOCAL[st.id],st));
  return mk(c,lv).judgeFlex(polys,{relaxR:FREE.slotTolU*c.U}).ok;
}
const dirs=[0,Math.PI/2];
['tangram4','tangram7'].forEach(k=>{
  const c=ctxOf(k), out=[];
  c.S.levels.forEach((lv,li)=>{
    lv.solution.forEach(st=>{
      dirs.forEach(a=>{
        const U=c.U;
        let lo=0,hi=2.2*U;
        if(!passes(c,lv,st.id,lo,a,U)){out.push(0);return;}
        for(let it=0;it<9;it++){ const mid=(lo+hi)/2; if(passes(c,lv,st.id,mid,a,U)) lo=mid; else hi=mid; }
        out.push(lo/U);
      });
    });
  });
  out.sort((x,y)=>x-y);
  const q=p=>+out[Math.floor((out.length-1)*p)].toFixed(3);
  console.log(k, '样本', out.length, '单片可容忍位移(u)： 中位', q(0.5), ' p90', q(0.9), ' 最大', out[out.length-1].toFixed(3));
});
