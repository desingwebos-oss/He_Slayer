// CalleMode.js v1 (Fase 1): mapa GPS + monstruos por calles reales (OpenStreetMap) + objetos.
// Fase 2: vista AR con camara. Fase 3: esconderse con planos (WebXR, Android/Chrome).
const $=id=>document.getElementById(id);
const RAD=Math.PI/180, R=6371000;
const TEST_START={lat:19.4326,lon:-99.1332}; // ubicacion de prueba (calles con mucha red vial)
const CFG={ maxMonsters:12, minMonsters:6, spawnMin:120, spawnMax:320, queryRadius:450,
  items:10, itemMin:30, itemMax:260, pickupDist:15, attackDist:10, alertDist:60, shootDist:35, arDist:30 };

function dist(a,b){ const x=(b.lon-a.lon)*RAD*Math.cos((a.lat+b.lat)/2*RAD), y=(b.lat-a.lat)*RAD; return Math.hypot(x,y)*R; }
function moveToward(p,t,m){ const d=dist(p,t); if(d<=m||d===0){ p.lat=t.lat; p.lon=t.lon; return true; }
  const f=m/d; p.lat+=(t.lat-p.lat)*f; p.lon+=(t.lon-p.lon)*f; return false; }
const rnd=(a,b)=>a+Math.random()*(b-a);
const pick=a=>a[Math.floor(Math.random()*a.length)];

// ---------- Mapa ----------
const map=L.map('map',{zoomControl:false,attributionControl:true}).setView([TEST_START.lat,TEST_START.lon],18);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,className:'dark-tiles',
  attribution:'© OpenStreetMap contributors'}).addTo(map);
const emoji=(e)=>L.divIcon({className:'',html:`<div class="em">${e}</div>`,iconSize:[28,28],iconAnchor:[14,14]});

// ---------- Estado ----------
const S={ me:null, hp:100, ammo:30, keys:0, score:0, over:false, test:false, target:null,
  acc:5, vsMode:false, versus:false, hidden:false, hiddenReq:false, revealT:0, graph:null, monsters:[], items:[], meMarker:null, accCircle:null, last:performance.now(), repath:0, hitCool:0, started:false };

// ---------- Red de calles (Overpass) ----------
async function loadGraph(c){
  const q=`[out:json][timeout:25];way(around:${CFG.queryRadius},${c.lat},${c.lon})["highway"~"^(residential|tertiary|secondary|primary|unclassified|living_street|pedestrian|footway|path|service|trunk|cycleway)$"];(._;>;);out body;`;
  const eps=['https://overpass-api.de/api/interpreter','https://overpass.kumi.systems/api/interpreter'];
  for(const ep of eps){
    try{
      const ac=new AbortController(); const to=setTimeout(()=>ac.abort(),15000);
      const r=await fetch(ep,{method:'POST',body:'data='+encodeURIComponent(q),signal:ac.signal}); clearTimeout(to); if(!r.ok) continue;
      const j=await r.json(); const nodes=new Map(), adj=new Map();
      j.elements.filter(e=>e.type==='node').forEach(n=>nodes.set(n.id,{id:n.id,lat:n.lat,lon:n.lon}));
      j.elements.filter(e=>e.type==='way').forEach(w=>{ for(let i=0;i<w.nodes.length-1;i++){ const a=w.nodes[i],b=w.nodes[i+1];
        if(!nodes.has(a)||!nodes.has(b)) continue;
        if(!adj.has(a)) adj.set(a,[]); if(!adj.has(b)) adj.set(b,[]); adj.get(a).push(b); adj.get(b).push(a); } });
      const list=[...adj.keys()].map(id=>nodes.get(id));
      if(list.length>10) return {nodes,adj,list};
    }catch(e){ console.warn('Overpass fallo',ep,e); }
  }
  return null;
}
function nearestNode(p){ if(!S.graph) return null; let best=null,bd=1e9;
  for(const n of S.graph.list){ const d=dist(p,n); if(d<bd){bd=d;best=n;} } return best; }
function bfs(fromId,toId){ const adj=S.graph.adj; if(fromId===toId) return [fromId];
  const prev=new Map([[fromId,null]]), q=[fromId];
  for(let i=0;i<q.length;i++){ const u=q[i]; if(u===toId) break;
    for(const v of adj.get(u)||[]) if(!prev.has(v)){ prev.set(v,u); q.push(v); } }
  if(!prev.has(toId)) return null; const path=[]; for(let c=toId;c!==null;c=prev.get(c)) path.push(c); return path.reverse(); }
function randomPoint(minD,maxD){
  if(S.graph){ const c=S.graph.list.filter(n=>{const d=dist(S.me,n);return d>=minD&&d<=maxD;});
    if(c.length){ const n=pick(c); return {lat:n.lat,lon:n.lon}; } }
  const a=rnd(0,Math.PI*2), d=rnd(minD,maxD);
  return {lat:S.me.lat+Math.sin(a)*d/R/RAD, lon:S.me.lon+Math.cos(a)*d/R/RAD/Math.cos(S.me.lat*RAD)}; }

// ---------- Monstruos y objetos ----------
function spawnMonster(){ const p=randomPoint(CFG.spawnMin,CFG.spawnMax);
  const lvl=pick([0,0,1,1,2,3]); const hp=[60,100,140,220][lvl];
  const m={lat:p.lat,lon:p.lon,lvl,hp,hpMax:hp,speed:rnd(0.9,1.5)+lvl*0.15,path:null,pi:0};
  m.marker=L.marker([m.lat,m.lon],{icon:emoji(['👹','👹','👺','👿'][lvl])}).addTo(map); S.monsters.push(m); }
function spawnItem(){ const p=randomPoint(CFG.itemMin,CFG.itemMax); const type=pick(['ammo','ammo','med','key']);
  const ic={ammo:'🔋',med:'❤️',key:'🔑'}[type];
  const it={lat:p.lat,lon:p.lon,type,marker:L.marker([p.lat,p.lon],{icon:emoji(ic)}).addTo(map)}; S.items.push(it); }
function removeMonster(m){ map.removeLayer(m.marker); S.monsters=S.monsters.filter(x=>x!==m); }

function planPaths(){ if(!S.graph) return; const target=nearestNode(S.me); if(!target) return;
  for(const m of S.monsters){ const from=nearestNode(m); if(!from) continue; const p=bfs(from.id,target.id); if(p){ m.path=p; m.pi=0; } } }

// ---------- HUD ----------
function hud(){ $('hp').textContent=Math.max(0,Math.round(S.hp)); $('ammo').textContent=S.ammo; $('keys').textContent=S.keys; $('score').textContent=S.score; }
function showAlert(t){ const a=$('alert'); if(!t){ a.style.display='none'; return; } $('alertTxt').textContent=t; a.style.display='block'; }

// ---------- Bucle ----------
function tick(now){
  const dt=Math.min(0.25,(now-S.last)/1000); S.last=now;
  if(S.started&&!S.over){
    if(S.test&&S.target){ if(moveToward(S.me,S.target,9*dt)) S.target=null; updateMe(); }
  }
  if(S.started&&!S.over&&!S.versus){
    S.revealT=Math.max(0,S.revealT-dt); S.hidden=S.hiddenReq&&S.revealT<=0;
    S.repath-=dt; if(S.repath<=0){ planPaths(); S.repath=3; }
    let nearest=1e9; const mul=S.hidden?0.2:1;
    for(const m of S.monsters){
      let moved=false;
      if(S.graph&&m.path&&dist(m,S.me)>20){ const nid=m.path[m.pi]; const nn=nid!==undefined?S.graph.nodes.get(nid):null;
        if(nn){ if(moveToward(m,nn,m.speed*dt*mul)) m.pi++; moved=true; } }
      if(!moved) moveToward(m,S.me,m.speed*dt*mul);
      m.marker.setLatLng([m.lat,m.lon]);
      const d=dist(m,S.me); if(d<nearest) nearest=d;
    }
    S.hitCool-=dt;
    if(nearest<CFG.attackDist&&S.hitCool<=0&&(!S.hidden||nearest<2)){ S.hp-=10; S.hitCool=1; if(navigator.vibrate) navigator.vibrate([200,80,200]); hud(); if(S.hp<=0) gameOver(); }
    if(S.hidden&&nearest<CFG.alertDist) showAlert('🌿 Escondido: los monstruos te buscan…'); else if(nearest<CFG.alertDist) showAlert(`👹 ¡Monstruo a ${Math.round(nearest)} m!`); else showAlert(null);
    for(const it of [...S.items]){ if(dist(it,S.me)<CFG.pickupDist){ collect(it); } }
    while(S.monsters.length<CFG.minMonsters) spawnMonster();
    if(S.monsters.length<CFG.maxMonsters && Math.random()<dt*0.05) spawnMonster();
  }
  requestAnimationFrame(tick);
}
function collect(it){ map.removeLayer(it.marker); S.items=S.items.filter(x=>x!==it);
  if(it.type==='ammo') S.ammo+=12; else if(it.type==='med') S.hp=Math.min(100,S.hp+30); else S.keys++;
  if(navigator.vibrate) navigator.vibrate(60); hud(); spawnItem(); }
function shoot(){ if(S.versus){ if(vs&&S.test) vs.fireNearest(); return; } if(S.over||S.ammo<=0) return; S.revealT=3; let t=null,bd=1e9;
  for(const m of S.monsters){ const d=dist(m,S.me); if(d<bd){bd=d;t=m;} }
  S.ammo--; if(navigator.vibrate) navigator.vibrate(40);
  if(t&&bd<=CFG.shootDist){ t.hp-=25; if(t.hp<=0){ removeMonster(t); S.score++; } }
  hud(); }
function gameOver(){ S.over=true; if(ar) ar.close(); showAlert(null); const m=$('msg');
  m.innerHTML=`<div style="font-size:56px">💀</div><h2>Fin de la partida</h2><p>Monstruos eliminados: <b>${S.score}</b> • Llaves: <b>${S.keys}</b></p><button class="gold" onclick="location.reload()">🔄 Jugar de nuevo</button><button class="ghost" onclick="location.href='index.html'">← Inicio</button>`;
  m.style.display='flex'; }

// ---------- Posicion ----------
function updateMe(acc){ if(!S.meMarker){ S.meMarker=L.marker([S.me.lat,S.me.lon],{icon:L.divIcon({className:'',html:'<div class="me"></div>',iconSize:[18,18],iconAnchor:[9,9]}),zIndexOffset:1000}).addTo(map); }
  S.meMarker.setLatLng([S.me.lat,S.me.lon]);
  if(acc){ if(!S.accCircle) S.accCircle=L.circle([S.me.lat,S.me.lon],{radius:acc,color:'#00e5ff',weight:1,fillOpacity:.08}).addTo(map); S.accCircle.setLatLng([S.me.lat,S.me.lon]).setRadius(acc); } }
async function begin(pos){
  S.me={lat:pos.lat,lon:pos.lon}; updateMe(); map.setView([S.me.lat,S.me.lon],18);
  $('msg').style.display='none';
  S.started=true; S.last=performance.now(); hud();
  if(S.vsMode){ startVersus(); return; }
  for(let i=0;i<CFG.minMonsters;i++) spawnMonster(); for(let i=0;i<CFG.items;i++) spawnItem();
  const base=$('gps').textContent; $('gps').textContent=base+' • cargando calles…';
  loadGraph(S.me).then(g=>{
    S.graph=g; $('gps').textContent=base+(g?' • calles OK':' • sin calles (modo directo)');
    if(!g) return;
    for(const m of S.monsters){ const p=randomPoint(CFG.spawnMin,CFG.spawnMax); m.lat=p.lat; m.lon=p.lon; m.path=null; m.marker.setLatLng([m.lat,m.lon]); }
    for(const it of S.items){ const p=randomPoint(CFG.itemMin,CFG.itemMax); it.lat=p.lat; it.lon=p.lon; it.marker.setLatLng([it.lat,it.lon]); }
    planPaths(); });
}

function startGPS(){
  if(!navigator.geolocation){ alert('Tu navegador no tiene GPS.'); return; }
  $('btnStart').disabled=true; $('btnStart').textContent='Buscando señal GPS…';
  let first=true;
  navigator.geolocation.watchPosition(p=>{
    const acc=p.coords.accuracy; S.acc=acc; $('gps').textContent=`GPS ±${Math.round(acc)} m`;
    if(S.test) return;
    const np={lat:p.coords.latitude,lon:p.coords.longitude};
    if(first){ first=false; begin(np); } else if(S.me){ S.me.lat=np.lat; S.me.lon=np.lon; updateMe(acc); }
  },err=>{ alert('No se pudo leer el GPS: '+err.message+'\nActiva la ubicación o usa "Probar sin GPS".'); $('btnStart').disabled=false; $('btnStart').textContent='📍 Usar mi ubicación'; },
  {enableHighAccuracy:true,maximumAge:1000,timeout:20000});
}
$('btnStart').onclick=startGPS;
$('btnVs').onclick=()=>{ S.vsMode=true; startGPS(); };
$('btnTest').onclick=()=>{ $('chkTest').checked=true; S.test=true; $('gps').textContent='Modo prueba'; begin(TEST_START); };
$('btnVsTest').onclick=()=>{ S.vsMode=true; $('chkTest').checked=true; S.test=true; $('gps').textContent='Modo prueba'; begin(TEST_START); };
$('chkTest').onchange=e=>{ S.test=e.target.checked; S.target=null; };
map.on('click',e=>{ if(S.test&&S.started) S.target={lat:e.latlng.lat,lon:e.latlng.lng}; });
$('btnShoot').onclick=shoot;
$('btnCenter').onclick=()=>{ if(S.me) map.setView([S.me.lat,S.me.lon],18); };
let ar=null, arMod=null, vs=null;
function toast(t){ api.toastUntil=performance.now()+2500; showAlert(t); setTimeout(()=>{ if(!S.over) showAlert(null); },2200); const a=document.getElementById('arStatus'); if(a&&document.getElementById('arRoot').style.display==='block'){ a.textContent=t; } }
const api={ S, CFG, dist, toast, hud,
  damage(m,d){ m.hp-=d; if(m.hp<=0){ removeMonster(m); S.score++; hud(); return true; } return false; },
  useAmmo(){ if(S.versus) return true; if(S.ammo<=0) return false; S.ammo--; hud(); return true; },
  setHidden(h){ S.hiddenReq=h; }, reveal(t){ S.revealT=t; }, map, lastHeading:0, closeAR(){ if(ar&&ar.active) ar.close(); } };
async function openAR(xr){ if(!S.started){ alert('Primero inicia el juego.'); return; }
  try{ if(!arMod) arMod=await import('./ARView.js?v=3'); if(!ar) ar=new arMod.ARView(api); await ar.open(xr); }
  catch(e){ console.error(e); alert('No se pudo abrir la AR: '+(e&&e.message||e)+'\nRevisa los permisos de cámara y movimiento.'); } }
$('btnAR').onclick=()=>openAR(false);
$('btnXR').onclick=()=>openAR(true);
if(navigator.xr&&navigator.xr.isSessionSupported) navigator.xr.isSessionSupported('immersive-ar').then(ok=>{ if(ok) $('btnXR').style.display='inline-block'; }).catch(()=>{});
requestAnimationFrame(tick);

// ---------- Versus (gotcha virtual entre celulares) ----------
async function startVersus(){
  S.versus=true; ['btnShoot'].forEach(i=>{ if(!S.test) $(i).style.display='none'; });
  try{ const m=await import('./Versus.js?v=3'); vs=new m.Versus(api); api.V=vs; $('btnVsBoard').onclick=()=>vs.showBoard();
    vs.open(new URLSearchParams(location.search).get('sala')||''); }
  catch(e){ console.error(e); alert('No se pudo abrir el Versus: '+(e&&e.message||e)); } }
(function(){ const q=new URLSearchParams(location.search), code=q.get('sala'), mode=q.get('modo');
  if(code||mode==='versus'){ S.vsMode=true; const i=$('invite'); i.style.display='block'; i.textContent=code?`⚔️ Te invitaron a la sala ${code.toUpperCase().slice(0,5)}. Toca "Usar mi ubicación" para entrar.`:'⚔️ Modo Versus: toca "Usar mi ubicación".'; $('btnVs').style.display='none'; $('btnTest').style.display='none'; } })();
