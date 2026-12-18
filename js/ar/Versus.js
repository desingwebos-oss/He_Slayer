// Versus.js - modo "gotcha" virtual entre celulares: sala por codigo (WebRTC), puntería GPS+brújula y marcador.
import { Net, cleanCode } from './Net.js?v=3';
import { Match, CFG, findHit, bearingDist } from './VersusCore.js?v=3';
import { audio } from '../AudioEngine.js';

const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS=['#ff2d55','#00e5ff','#ffd60a','#32d74b','#bf5af2','#ff9f0a','#64d2ff','#ffffff'];
const okColor=c=>/^#[0-9a-f]{6}$/i.test(c)?c:'#ff2d55';
const cleanName=s=>String(s||'').replace(/[\u0000-\u001f<>]/g,'').trim().slice(0,14)||'Jugador';
const fmt=ms=>{ const s=Math.max(0,Math.ceil(ms/1000)); return Math.floor(s/60)+':'+String(s%60).padStart(2,'0'); };
const store={ get(k){ try{ return localStorage.getItem(k); }catch(e){ return null; } }, set(k,v){ try{ localStorage.setItem(k,v); }catch(e){} } };
const RADAR=40; // metros a los que ves rivales en el mapa (en AR los ves hasta el alcance de disparo)

export class Versus{
  constructor(api){ this.api=api; this.S=api.S; this.panel=$('vsPanel'); this.match=new Match(); this.net=null;
    this.others=new Map(); this.markers=new Map(); this.id=null; this.hp=100; this.alive=true; this.respawnAt=0; this.invUntil=0; this.nextShot=0;
    this.name=store.get('hs_name')||('Jugador'+Math.floor(Math.random()*90+10)); this.color=okColor(store.get('hs_color')||COLORS[Math.floor(Math.random()*COLORS.length)]);
    this.phase='none'; this._lt=performance.now(); this._lastPos=0; setInterval(()=>this._loop(),200); }

  // ---------- pantallas ----------
  open(code){ this._start(code); }
  _show(html){ this.panel.innerHTML=`<div class="vsbox">${html}</div>`; this.panel.style.display='flex'; }
  _hide(){ this.panel.style.display='none'; this.panel.innerHTML=''; }
  _swatches(){ return COLORS.map(c=>`<span class="sw${c===this.color?' on':''}" data-c="${c}" style="background:${c}"></span>`).join(''); }
  _bindSw(){ this.panel.querySelectorAll('.sw').forEach(el=>el.onclick=()=>{ this.color=el.dataset.c; store.set('hs_color',this.color); this.panel.querySelectorAll('.sw').forEach(x=>x.classList.toggle('on',x===el)); }); }
  _readName(){ const el=$('vsName'); if(el){ this.name=cleanName(el.value); store.set('hs_name',this.name); } }
  _err(t){ const e=$('vsErr'); if(e) e.textContent=t||''; }

  _start(code,err){
    this._show(`<div style="font-size:48px">⚔️</div><h2>Versus con amigos</h2>
      <p>Uno crea la sala y los demás entran con el <b>código</b>. Apunta con la cámara AR a tus amigos y dispara: si la mira está sobre ellos, ¡punto!</p>
      <input id="vsName" maxlength="14" placeholder="Tu apodo" value="${esc(this.name)}">
      <div class="sws">${this._swatches()}</div>
      <button class="gold" id="vsCreate">➕ Crear sala</button>
      <div class="vsrow"><input id="vsCode" maxlength="5" placeholder="CÓDIGO" value="${esc(code||'')}" autocapitalize="characters"><button id="vsJoin">Unirme</button></div>
      <div id="vsErr" class="err">${esc(err||'')}</div>
      <button class="ghost" id="vsExit">← Salir</button>`);
    this._bindSw();
    $('vsCode').oninput=e=>{ e.target.value=cleanCode(e.target.value); };
    $('vsCreate').onclick=()=>this.create();
    $('vsJoin').onclick=()=>this.join($('vsCode').value);
    $('vsExit').onclick=()=>{ location.href='index.html'; };
  }
  _busy(t){ ['vsCreate','vsJoin'].forEach(i=>{ const b=$(i); if(b) b.disabled=!!t; }); this._err(t||''); }

  _room(){
    const m=this.match, host=this.net&&this.net.isHost, rows=[...m.p.values()].map(q=>
      `<div class="prow"><i style="background:${okColor(q.color)}"></i>${esc(q.name)}${q.id===this.id?' <small>(tú)</small>':''}${q.id===this.hostId?' 👑':''}</div>`).join('');
    this._show(`<h2>Sala <span class="code">${esc(this.net.code)}</span></h2>
      <p>Pásales el código o el enlace. Todos deben tener el GPS activado y estar en la misma zona abierta.</p>
      <button class="ghost" id="vsShare">📤 Compartir enlace</button>
      <div class="plist">${rows}</div>
      ${host?`<div class="vsrow"><label>Duración <select id="vsDur"><option value="3">3 min</option><option value="5" selected>5 min</option><option value="10">10 min</option><option value="15">15 min</option></select></label></div>
        <button class="gold" id="vsGo">▶ Iniciar partida (${m.p.size} jugador${m.p.size===1?'':'es'})</button>`:'<p><b>Esperando a que el anfitrión inicie…</b></p>'}
      <button class="ghost" id="vsLeave">Salir de la sala</button>`);
    $('vsShare').onclick=()=>this.share(); $('vsLeave').onclick=()=>this.leave();
    if(host) $('vsGo').onclick=()=>{ if(m.p.size<2&&!this.S.test&&!confirm('Eres el único jugador. ¿Iniciar igual?')) return; this._hostStart(+$('vsDur').value||5); };
  }
  _scores(final){
    const b=this.match.board(), host=this.net&&this.net.isHost;
    const rows=b.map((q,i)=>`<div class="prow"><b>${i+1}</b><i style="background:${okColor(q.color)}"></i><span class="nm">${esc(q.name)}${q.id===this.id?' <small>(tú)</small>':''}</span><span>🏆 ${q.pts}</span><small>☠️${q.k} 🎯${q.h} 💀${q.d}</small></div>`).join('');
    this._show(`<div style="font-size:44px">${final?'🏁':'🏆'}</div><h2>${final?'¡Fin de la partida!':'Marcador'}</h2>
      ${final&&b[0]?`<p>Ganó <b>${esc(b[0].name)}</b> con ${b[0].pts} puntos</p>`:`<p>⏱ ${fmt(this.match.left)} · cada acierto +${CFG.ptsHit}, cada baja +${CFG.ptsKill}</p>`}
      <div class="plist">${rows}</div>
      ${final?(host?'<button class="gold" id="vsAgain">🔄 Nueva partida</button>':'<p>Esperando al anfitrión…</p>')+'<button class="ghost" id="vsLeave">Salir</button>':'<button class="gold" id="vsClose">Seguir jugando</button>'}`);
    if(final){ $('vsLeave').onclick=()=>this.leave(); if(host) $('vsAgain').onclick=()=>{ this.match.reset(); this._broadcastRoster(); this._applyPhase(); }; }
    else $('vsClose').onclick=()=>this._hide();
  }
  showBoard(){ if(this.match.phase==='play') this._scores(false); }

  // ---------- sala ----------
  async create(){ this._readName(); this._busy('Creando sala…');
    this.net=new Net(this._handlers());
    try{ await this.net.host(); }catch(e){ this.net=null; this._start('',this._errTxt(e)); return; }
    this.id=this.net.id; this.hostId=this.id; this.match.add(this.id,this.name,this.color); this._applyPhase(); }
  async join(code){ this._readName(); code=cleanCode(code); if(code.length<5){ this._err('Escribe el código de 5 caracteres'); return; } this._busy('Conectando…');
    this.net=new Net(this._handlers());
    try{ await this.net.join(code); }catch(e){ this.net=null; this._start(code,this._errTxt(e)); return; }
    this.id=this.net.id; this.hostId='heslayer-'+this.net.code; this.match.add(this.id,this.name,this.color);
    this.net.send({t:'hello',name:this.name,color:this.color}); this._room(); }
  _errTxt(e){ return (e&&e.message)||'No se pudo conectar'; }
  share(){ const url=location.origin+location.pathname+'?sala='+this.net.code, txt=`¡Juega Versus conmigo en HELENA! Código: ${this.net.code}`;
    if(navigator.share) navigator.share({title:'HELENA Versus',text:txt,url}).catch(()=>{});
    else if(navigator.clipboard) navigator.clipboard.writeText(url).then(()=>this.api.toast('📋 Enlace copiado'),()=>prompt('Copia el enlace:',url)); else prompt('Copia el enlace:',url); }
  leave(){ if(this.net) this.net.close(); location.href=location.pathname; }

  _handlers(){ return {
    msg:(m,from)=>this._msg(m,from),
    left:id=>{ const q=this.match.p.get(id); this.match.remove(id); this.others.delete(id); if(q) this._feed(`${q.name} salió`); this._broadcastRoster(); this._refresh(); },
    closed:()=>{ if(this.api.closeAR) this.api.closeAR(); try{ this.net.close(); }catch(e){} this.net=null; this.id=null; this.others.clear(); this.match=new Match(); this.phase='none'; $('vsPill').style.display='none'; $('btnVsBoard').style.display='none'; this._start('','El anfitrión cerró la sala.'); },
    error:e=>{ console.warn('PeerJS',e); if(e&&e.type==='network'||e&&e.type==='disconnected') this.api.toast('⚠️ Red inestable…'); } }; }
  _refresh(){ if(this.panel.style.display!=='none'&&this.match.phase==='lobby'&&this.net) this._room(); }

  _msg(m,from){ const isHost=this.net.isHost;
    switch(m.t){
      case 'hello': if(!isHost) return; this.match.add(from,cleanName(m.name),okColor(m.color)); this._broadcastRoster(); this._feed(`${cleanName(m.name)} se unió`); this._refresh(); break;
      case 'roster': if(isHost) return; this.match.applyRoster({phase:m.phase,left:+m.left||0,dur:+m.dur||5,players:(m.players||[]).map(q=>({id:String(q.id),name:cleanName(q.name),color:okColor(q.color),k:+q.k||0,h:+q.h||0,d:+q.d||0}))}); this._applyPhase(); break;
      case 'pos': { const lat=+m.lat, lon=+m.lon; if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180) return;
        this.others.set(from,{id:from,lat,lon,acc:Math.min(100,+m.acc||10),hd:+m.hd||0,hp:+m.hp||0,alive:!!m.al,inv:!!m.inv,t:performance.now()}); break; }
      case 'hit': this._hurt(from); break;
      case 'ack': { if(m.kill){ const o=this.others.get(m.victim); if(o) o.alive=false; } const q=this.match.p.get(m.victim); const n=q?q.name:'rival'; audio.roar&&audio.roar(); if(navigator.vibrate) navigator.vibrate(m.kill?[60,40,60]:40);
        this.api.toast(m.kill?`💀 ¡Eliminaste a ${n}! +${CFG.ptsKill+CFG.ptsHit}`:`🎯 ¡Le diste a ${n}! +${CFG.ptsHit}`); break; }
      case 'ev': if(!isHost) return; this._hostEv({kind:m.kind,by:String(m.by),victim:from}); break;
      case 'feed': this.api.toast(String(m.text||'').slice(0,80)); break;
    } }

  // ---------- anfitrion ----------
  _broadcastRoster(){ if(this.net&&this.net.isHost) this.net.send(this.match.roster()); }
  _feed(t){ this.api.toast(t); if(this.net&&this.net.isHost) this.net.send({t:'feed',text:t}); }
  _hostStart(dur){ this.match.start(dur); this._broadcastRoster(); this._applyPhase(); }
  _hostEv(ev){ if(!this.match.event(ev)) return; this._broadcastRoster();
    if(ev.kind==='kill'){ const a=this.match.p.get(ev.by), v=this.match.p.get(ev.victim); if(a&&v) this._feed(`🔥 ${a.name} eliminó a ${v.name}`); } this._hud(); }

  // ---------- cambios de fase ----------
  _applyPhase(){ const ph=this.match.phase; if(ph===this.phase){ this._refresh(); return; } const prev=this.phase; this.phase=ph;
    if(ph==='play'){ this.hp=100; this.alive=true; this.invUntil=performance.now()+CFG.invuln*1000; this._hide(); this.api.toast('🔫 ¡A jugar! Apunta con la cámara AR'); $('vsPill').style.display=''; $('btnVsBoard').style.display=''; }
    else if(ph==='end'){ if(this.api.closeAR) this.api.closeAR(); this._scores(true); }
    else if(ph==='lobby'){ $('vsPill').style.display='none'; $('btnVsBoard').style.display='none'; this._room(); }
    this._hud(); }

  // ---------- combate ----------
  _me(){ const m=this.S.me; return m?{lat:m.lat,lon:m.lon,acc:this.S.acc||5}:null; }
  targets(){ const now=performance.now(), r=[];
    for(const o of this.others.values()){ if(now-o.t>CFG.staleMs||!o.alive||o.inv||!this.match.p.has(o.id)) continue; r.push(o); } return r; }
  fire(hd){ const now=performance.now(); const me=this._me(); if(!me||this.match.phase!=='play'||!this.alive||now<this.nextShot) return false;
    this.nextShot=now+CFG.cooldown*1000; const h=findHit(me,hd,this.targets()); if(h) this.net.send({t:'hit',to:h.target.id}); return !!h; }
  // test sin camara: dispara hacia el rival mas cercano
  fireNearest(){ const me=this._me(); if(!me) return; let best=null; for(const o of this.targets()){ const b=bearingDist(me,o); if(!best||b.d<best.d) best={...b}; } this.fire(best?best.brg:0); }
  _hurt(by){ const now=performance.now(); if(this.match.phase!=='play'||!this.alive||now<this.invUntil||by===this.id) return;
    this.hp-=CFG.dmg; const kill=this.hp<=0; if(navigator.vibrate) navigator.vibrate(kill?[200,80,200]:120);
    const hf=$('arHurt'); if(hf){ hf.style.opacity=1; setTimeout(()=>{ hf.style.opacity=0; },250); }
    if(kill){ this.hp=0; this.alive=false; this.respawnAt=now+CFG.respawn*1000; }
    this._ev({kind:'hit',by}); if(kill) this._ev({kind:'kill',by});
    this.net.send({t:'ack',to:by,kill,victim:this.id}); this._sendPos();
    const q=this.match.p.get(by); this.api.toast(kill?`💀 ${q?q.name:'Un rival'} te eliminó. Reaparece en ${CFG.respawn} s`:`💥 ${q?q.name:'Un rival'} te dio`); this._hud(); }
  _ev(e){ if(this.net.isHost) this._hostEv({kind:e.kind,by:e.by,victim:this.id}); else this.net.send({t:'ev',kind:e.kind,by:e.by}); }

  // ---------- bucle / HUD ----------
  _loop(){ const now=performance.now(), dt=now-this._lt; this._lt=now; if(!this.net||!this.id) return;
    if(this.match.phase==='play'){ if(this.net.isHost){ if(this.match.tick(dt)){ this._broadcastRoster(); this._applyPhase(); } } else this.match.left=Math.max(0,this.match.left-dt); }
    if(!this.alive&&now>=this.respawnAt&&this.match.phase==='play'){ this.alive=true; this.hp=100; this.invUntil=now+CFG.invuln*1000; this.api.toast('✅ ¡Has reaparecido!'); }
    if(now-this._lastPos>=250) this._sendPos();
    this._map(this._me()); this._hud(); }
  _sendPos(){ const me=this._me(), now=performance.now(); if(!me||!this.net) return; this._lastPos=now;
    this.net.send({t:'pos',r:1,lat:me.lat,lon:me.lon,acc:me.acc,hd:this.api.lastHeading||0,hp:this.hp,al:this.alive?1:0,inv:now<this.invUntil?1:0}); }
  _hud(){ const m=this.match, mine=m.p.get(this.id); this.S.hp=this.hp; this.S.score=mine?m.pts(mine):0; this.api.hud();
    if(m.phase!=='play') return; const t=`⏱ ${fmt(m.left)} · 🏆 ${this.S.score}${this.alive?'':' · 💀'}`;
    $('vsPill').textContent=t; const a=$('arVsPill'); if(a) a.textContent=t;
    const b=$('arVsBoard'); if(b) b.innerHTML=m.board().slice(0,4).map(q=>`<div><i style="background:${okColor(q.color)}"></i>${esc(q.name)} <b>${q.pts}</b></div>`).join(''); }
  _map(me){ const L=window.L, map=this.api.map; if(!L||!map) return; const now=performance.now(); const seen=new Set();
    if(me&&this.match.phase==='play') for(const o of this.others.values()){ const q=this.match.p.get(o.id); if(!q||now-o.t>CFG.staleMs||!o.alive) continue; if(bearingDist(me,o).d>RADAR) continue; seen.add(o.id);
      let mk=this.markers.get(o.id); if(!mk){ mk=L.marker([o.lat,o.lon],{icon:L.divIcon({className:'',html:`<div class="foe" style="background:${okColor(q.color)}"><b>${esc(q.name)}</b></div>`,iconSize:[14,14],iconAnchor:[7,7]})}).addTo(map); this.markers.set(o.id,mk); }
      mk.setLatLng([o.lat,o.lon]); }
    for(const [id,mk] of [...this.markers]) if(!seen.has(id)){ map.removeLayer(mk); this.markers.delete(id); } }

  // ---------- para la vista AR ----------
  avatars(){ const me=this._me(); if(!me||this.match.phase!=='play') return []; const now=performance.now(), r=[];
    for(const o of this.others.values()){ const q=this.match.p.get(o.id); if(!q||now-o.t>CFG.staleMs) continue; if(bearingDist(me,o).d>CFG.maxDist+20) continue;
      r.push({id:o.id,name:q.name,color:q.color,lat:o.lat,lon:o.lon,hp:o.hp,alive:o.alive,inv:o.inv}); } return r; }
  aim(hd){ const el=$('arCross'); if(!el) return; const me=this._me(), h=(me&&this.match.phase==='play'&&this.alive)?findHit(me,hd,this.targets()):null;
    el.style.borderColor=h?'#ff3355':'#00ffcc'; el.style.boxShadow=h?'0 0 14px #ff3355':'0 0 8px #00ffcc';
    const q=h&&this.match.p.get(h.target.id); $('arLock').textContent=q?`🎯 ${q.name} · ${Math.round(h.d)} m`:(!this.alive?'💀 Eliminado…':''); }
}
