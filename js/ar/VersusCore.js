// VersusCore.js - logica pura del versus (sin DOM ni red): puntería GPS+brújula y marcador.
export const RAD=Math.PI/180, R=6371000;
export const CFG={ maxDist:60, dmg:25, cooldown:0.7, respawn:5, invuln:3, ptsHit:1, ptsKill:5, staleMs:6000 };

// Distancia (m) y rumbo (grados, horario desde el norte) de a hacia b.
export function bearingDist(a,b){
  const dx=(b.lon-a.lon)*RAD*Math.cos((a.lat+b.lat)/2*RAD)*R, dy=(b.lat-a.lat)*RAD*R;
  let brg=Math.atan2(dx,dy)/RAD; if(brg<0) brg+=360; return {d:Math.hypot(dx,dy),brg}; }
export function angDiff(a,b){ let d=(a-b)%360; if(d>180) d-=360; if(d<-180) d+=360; return d; }
// El GPS falla varios metros: cuanto mas cerca, mas ancho el cono de acierto.
export function tolerance(d,accA,accB){
  const err=Math.hypot(accA||0,accB||0)*0.7; return Math.min(30,6+Math.atan2(err,Math.max(d,1))/RAD); }
// Devuelve el mejor objetivo bajo la mira o null. others: [{id,lat,lon,acc}]
export function findHit(me,heading,others,maxDist=CFG.maxDist){
  let best=null;
  for(const o of others){ const {d,brg}=bearingDist(me,o); if(d>maxDist) continue;
    const tol=tolerance(d,me.acc,o.acc), diff=Math.abs(angDiff(brg,heading));
    if(d<1.5||diff<=tol){ const q=d<1.5?0:diff/tol; if(!best||q<best.q) best={target:o,d,diff,tol,q}; } }
  return best; }

// Marcador. El anfitrion es la autoridad; los clientes solo aplican el roster que reciben.
export class Match{
  constructor(){ this.p=new Map(); this.phase='lobby'; this.left=0; this.dur=5; }
  add(id,name,color){ const q=this.p.get(id); if(q){ q.name=name; q.color=color; } else this.p.set(id,{id,name,color,k:0,h:0,d:0}); }
  remove(id){ this.p.delete(id); }
  start(dur){ this.dur=dur; this.left=dur*60000; this.phase='play'; for(const q of this.p.values()){ q.k=q.h=q.d=0; } }
  reset(){ this.phase='lobby'; this.left=0; }
  tick(ms){ if(this.phase!=='play') return false; this.left-=ms; if(this.left<=0){ this.left=0; this.phase='end'; return true; } return false; }
  event(ev){ if(this.phase!=='play') return false; const by=this.p.get(ev.by), v=this.p.get(ev.victim);
    if(!by||!v||ev.by===ev.victim) return false;
    if(ev.kind==='hit') by.h++; else if(ev.kind==='kill'){ by.k++; v.d++; } else return false; return true; }
  pts(q){ return q.h*CFG.ptsHit+q.k*CFG.ptsKill; }
  board(){ return [...this.p.values()].map(q=>({...q,pts:this.pts(q)})).sort((a,b)=>b.pts-a.pts||b.k-a.k||a.d-b.d); }
  roster(){ return {t:'roster',phase:this.phase,left:this.left,dur:this.dur,players:[...this.p.values()].map(q=>({id:q.id,name:q.name,color:q.color,k:q.k,h:q.h,d:q.d}))}; }
  applyRoster(r){ this.phase=r.phase; this.left=r.left; this.dur=r.dur; const ids=new Set();
    for(const q of r.players){ ids.add(q.id); const c=this.p.get(q.id); if(c) Object.assign(c,q); else this.p.set(q.id,{...q}); }
    for(const id of [...this.p.keys()]) if(!ids.has(id)) this.p.delete(id); }
}
