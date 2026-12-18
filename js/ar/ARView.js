// ARView.js v1 - Fase 2 (camara + giroscopio) y Fase 3 (WebXR con deteccion de planos para esconderse).
import * as THREE from 'three';
import { DemogorgonAI } from '../DemogorgonAI.js';
import { audio } from '../AudioEngine.js';

const RAD=Math.PI/180, R=6371000;
const $=id=>document.getElementById(id);
const ITEM_COL={ammo:0x00e5ff,med:0xff3344,key:0xffcc00};
const MON_HP=[60,100,140,220];

function gyroQuat(q,a,b,g,o){ // formula estandar de DeviceOrientationControls
  const e=new THREE.Euler(b,a,-g,'YXZ'); q.setFromEuler(e);
  q.multiply(new THREE.Quaternion(-Math.sqrt(.5),0,0,Math.sqrt(.5)));
  q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),-o)); return q; }
const yawOf=v=>Math.atan2(-v.x,-v.z);
const norm=a=>{ while(a>Math.PI)a-=2*Math.PI; while(a<-Math.PI)a+=2*Math.PI; return a; };

export class ARView{
  constructor(api){ this.api=api; this.S=api.S; this.active=false; this.built=false;
    this.mons=new Map(); this.items=new Map(); this.avs=new Map(); this.ori=null; this.absSeen=false;
    this.qGyro=new THREE.Quaternion(); this.qSmooth=new THREE.Quaternion(); this.haveQ=false; }

  _build(){ if(this.built) return; this.built=true;
    this.root=$('arRoot'); this.video=$('arVideo'); this.canvas=$('arCanvas'); this.hud=$('arHud');
    this.renderer=new THREE.WebGLRenderer({canvas:this.canvas,alpha:true,antialias:true});
    this.renderer.setClearColor(0x000000,0); this.renderer.setPixelRatio(Math.min(1.5,devicePixelRatio||1));
    this.renderer.xr.enabled=true; this.renderer.xr.setReferenceSpaceType('local-floor');
    this.scene=new THREE.Scene(); this.camera=new THREE.PerspectiveCamera(65,innerWidth/innerHeight,0.05,400); this.scene.add(this.camera);
    this.scene.add(new THREE.HemisphereLight(0xcfd8ff,0x30303a,1.6));
    const dl=new THREE.DirectionalLight(0xffffff,1.4); dl.position.set(3,8,4); this.scene.add(dl);
    this.geo=new THREE.Group(); this.scene.add(this.geo);
    this.ray=new THREE.Raycaster();
    // HUD
    $('arShoot').onclick=()=>this.shoot();
    $('arExit').onclick=()=>this.close();
    $('arCalib').onclick=()=>{ this.needAlign=true; this.api.toast('🧭 Calibrando: mira al frente en horizontal'); };
    const hold=$('arHide'); const on=e=>{ e.preventDefault(); this.holdHide=true; }, off=()=>{ this.holdHide=false; };
    hold.addEventListener('pointerdown',on); hold.addEventListener('pointerup',off); hold.addEventListener('pointerleave',off); hold.addEventListener('pointercancel',off);
    this.hud.querySelectorAll('.arBtn,.pill').forEach(el=>el.addEventListener('beforexrselect',e=>e.preventDefault()));
    addEventListener('resize',()=>{ if(this.active&&!this.xr) this._resize(); });
    // brillo para detectar camara tapada
    this.bc=document.createElement('canvas'); this.bc.width=16; this.bc.height=12; this.bctx=this.bc.getContext('2d',{willReadFrequently:true});
  }
  _resize(){ this.renderer.setSize(innerWidth,innerHeight,false); this.camera.aspect=innerWidth/innerHeight; this.camera.updateProjectionMatrix(); }

  async _reqOrientation(){
    const D=window.DeviceOrientationEvent;
    if(D&&typeof D.requestPermission==='function'){ try{ await D.requestPermission(); }catch(e){} }
    if(this._oriOn) return; this._oriOn=true;
    const h=(e,abs)=>{ if(e.alpha==null) return; if(abs) this.absSeen=true; else if(this.absSeen) return;
      this.ori={a:e.alpha,b:e.beta,g:e.gamma,abs:abs||e.absolute===true}; };
    addEventListener('deviceorientationabsolute',e=>h(e,true),true);
    addEventListener('deviceorientation',e=>h(e,false),true);
  }
  _gyro(){ if(!this.ori) return false; const o=(screen.orientation&&screen.orientation.angle||0)*RAD;
    gyroQuat(this.qGyro,this.ori.a*RAD,this.ori.b*RAD,this.ori.g*RAD,o);
    if(!this.haveQ){ this.qSmooth.copy(this.qGyro); this.haveQ=true; } else this.qSmooth.slerp(this.qGyro,0.3); return true; }

  async open(xr){
    this._build(); this.xr=!!xr; this.needAlign=true; this.anchorGeo=null; this.frames=0; this.lt=0; this.hideT=0; this.standY=1.5; this.stamina=100; this.holdHide=false;
    this.root.style.display='block'; this.hud.style.display='block';
    $('arHide').style.display=(xr||this.api.V)?'none':'inline-block'; $('arVsBoard').style.display=this.api.V?'block':'none'; $('arVsPill').style.display=this.api.V?'':'none'; ['arAmmo','arKeys','arDist','arStamina'].forEach(i=>{ const e=$(i), pl=e.closest('.pill')||e; pl.style.display=this.api.V?'none':''; }); $('arCalib').style.display=xr?'inline-block':'none';
    $('arStatus').textContent=''; this.planeMsg=false;
    try{
      await this._reqOrientation();
      if(!this.ori) await new Promise(r=>setTimeout(r,400));
      if(!this.ori||!this.ori.abs) this.api.toast('⚠️ Sin brújula: los monstruos no estarán orientados al norte real');
      if(!xr){
        this.video.style.display='block'; this.canvas.style.visibility='visible';
        this.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
        this.video.srcObject=this.stream; await this.video.play(); this._resize();
      }else{
        this.video.style.display='none';
        const s=await navigator.xr.requestSession('immersive-ar',{requiredFeatures:['local-floor'],optionalFeatures:['plane-detection','dom-overlay'],domOverlay:{root:this.hud}});
        this.session=s; s.addEventListener('end',()=>{ if(this.active) this.close(true); });
        s.addEventListener('select',()=>this.shoot());
        await this.renderer.xr.setSession(s);
      }
    }catch(e){ this.close(true); throw e; }
    this.active=true; this.renderer.setAnimationLoop((t,f)=>this._frame(t,f));
  }
  close(fromEnd){
    if(!this.built||!this.root) return; this.active=false; try{ this.renderer.setAnimationLoop(null); }catch(e){}
    if(this.session&&!fromEnd){ try{ this.session.end(); }catch(e){} } this.session=null;
    if(this.stream){ this.stream.getTracks().forEach(t=>t.stop()); this.stream=null; }
    this.root.style.display='none'; this.hud.style.display='none'; this.api.setHidden(false);
  }

  // ---- escena ----
  _base(){ return this.xr?this.anchorGeo:this.S.me; }
  _off(p){ const b=this._base(); return [ (p.lon-b.lon)*RAD*Math.cos(b.lat*RAD)*R, -((p.lat-b.lat)*RAD*R) ]; }
  _makeMonster(m){ const lvl=m.lvl||0; const ai=new DemogorgonAI(new THREE.Scene(),lvl,null);
    ai.group.position.set(0,0,0); const h=new THREE.Group(); h.add(ai.group); h.scale.setScalar(0.45); h.userData.m=m; h.userData.ai=ai;
    this.geo.add(h); this.mons.set(m,h); return h; }
  _makeItem(it){ const g=new THREE.Mesh(new THREE.OctahedronGeometry(0.3),new THREE.MeshStandardMaterial({color:ITEM_COL[it.type],emissive:ITEM_COL[it.type],emissiveIntensity:.8}));
    this.geo.add(g); this.items.set(it,g); return g; }
  _sync(dt,tt){
    const S=this.S, floorY=this.xr?0:-1.5, k=1-Math.exp(-6*dt);
    for(const m of S.monsters){ let h=this.mons.get(m)||this._makeMonster(m); const [x,z]=this._off(m);
      const d=this.api.dist(m,S.me); h.visible=d<160; const tgt=new THREE.Vector3(x,floorY,z);
      if(!h.userData.init){ h.position.copy(tgt); h.userData.init=true; } else h.position.lerp(tgt,k);
      const cp=new THREE.Vector3(); this.camera.getWorldPosition(cp); const gp=new THREE.Vector3(); this.geo.worldToLocal(gp.copy(cp));
      h.rotation.y=Math.atan2(gp.x-h.position.x,gp.z-h.position.z);
      h.userData.ai.head.rotation.y+=dt*0.8; h.userData.ai.petals.forEach((p,i)=>{ p.rotation.z=Math.cos(i)*(0.6+0.25*Math.sin(tt/300+i)); }); }
    for(const [m,h] of [...this.mons]) if(!S.monsters.includes(m)){ this.geo.remove(h); this.mons.delete(m); }
    for(const it of S.items){ let g=this.items.get(it)||this._makeItem(it); const [x,z]=this._off(it);
      g.visible=this.api.dist(it,S.me)<120; g.position.set(x,floorY+1+0.15*Math.sin(tt/400),z); g.rotation.y+=dt*2; }
    for(const [it,g] of [...this.items]) if(!S.items.includes(it)){ this.geo.remove(g); this.items.delete(it); }
    if(this.api.V) this._syncPlayers(dt,floorY,k);
  }

  // ---- jugadores (versus) ----
  _label(av,p){ const key=p.name+'|'+Math.round(p.hp/25)+'|'+p.color; if(av.key===key) return; av.key=key; const c=av.cv, x=c.getContext('2d'); x.clearRect(0,0,256,96);
    x.fillStyle='rgba(0,0,0,.6)'; x.beginPath(); x.roundRect(4,4,248,88,18); x.fill(); x.strokeStyle=p.color; x.lineWidth=4; x.stroke();
    x.fillStyle='#fff'; x.font='bold 34px system-ui,sans-serif'; x.textAlign='center'; x.fillText(p.name,128,44,230);
    x.fillStyle='#333'; x.fillRect(28,58,200,16); x.fillStyle=p.hp>50?'#32d74b':p.hp>25?'#ffd60a':'#ff3b30'; x.fillRect(28,58,200*Math.max(0,Math.min(100,p.hp))/100,16); av.tex.needsUpdate=true; }
  _makeAvatar(p){ const col=new THREE.Color(p.color), g=new THREE.Group();
    const body=new THREE.Mesh(new THREE.CapsuleGeometry(0.28,1.0,4,10),new THREE.MeshStandardMaterial({color:col,emissive:col,emissiveIntensity:.5,transparent:true,opacity:.5,depthTest:false})); body.position.y=0.8; body.renderOrder=2; g.add(body);
    const cv=document.createElement('canvas'); cv.width=256; cv.height=96; const tex=new THREE.CanvasTexture(cv);
    const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:false,sizeAttenuation:false})); sp.scale.set(0.26,0.0975,1); sp.position.y=2.0; sp.renderOrder=3; g.add(sp);
    const av={g,body,sp,cv,tex,key:null,init:false}; this.geo.add(g); this.avs.set(p.id,av); return av; }
  _syncPlayers(dt,floorY,k){ const V=this.api.V, list=V.avatars(), seen=new Set();
    for(const p of list){ if(!p.alive) continue; seen.add(p.id); const av=this.avs.get(p.id)||this._makeAvatar(p); const [x,z]=this._off(p);
      const tgt=new THREE.Vector3(x,floorY,z); if(!av.init){ av.g.position.copy(tgt); av.init=true; } else av.g.position.lerp(tgt,k);
      av.body.material.opacity=p.inv?0.2:0.5; this._label(av,p); }
    for(const [id,av] of [...this.avs]) if(!seen.has(id)){ this.geo.remove(av.g); av.tex.dispose(); this.avs.delete(id); } }
  _heading(){ const fw=new THREE.Vector3(); this.camera.getWorldDirection(fw); let cy=yawOf(fw); if(this.xr) cy-=this.geo.rotation.y; let h=-cy/RAD; h%=360; return h<0?h+360:h; }

  // ---- disparo ----
  shoot(){ if(!this.active||!this.api.useAmmo()) { if(this.active) this.api.toast('🔋 Sin munición'); return; }
    audio.plasma(); if(this.api.V) this.api.V.fire(this._heading()); const gw=$('arGunWrap'),fl=$('arFlash'); gw.classList.add('kick'); fl.style.opacity=1; setTimeout(()=>{ gw.classList.remove('kick'); fl.style.opacity=0; },90); this.api.reveal(3); if(navigator.vibrate) navigator.vibrate(40);
    const cam=this.xr&&this.renderer.xr.isPresenting?this.renderer.xr.getCamera():this.camera;
    const o=new THREE.Vector3(), d=new THREE.Vector3(); cam.getWorldPosition(o); cam.getWorldDirection(d); this.ray.set(o,d); this.ray.far=60;
    const hits=this.ray.intersectObjects([...this.mons.values()].filter(h=>h.visible),true); let end=o.clone().addScaledVector(d,30);
    if(hits.length){ end=hits[0].point; let n=hits[0].object; while(n&&!n.userData.m) n=n.parent;
      if(n){ const m=n.userData.m; n.userData.ai.flashHit(); audio.roar(); const dead=this.api.damage(m,25); if(dead) this.api.toast('☠️ ¡Eliminado!'); } }
    const a=o.clone().addScaledVector(d,0.3); a.y-=0.12;
    const line=new THREE.Line(new THREE.BufferGeometry().setFromPoints([a,end]),new THREE.LineBasicMaterial({color:0x00ffff})); this.scene.add(line);
    setTimeout(()=>{ this.scene.remove(line); line.geometry.dispose(); },80); }

  // ---- esconderse ----
  _planeCover(frame){ const planes=frame&&frame.detectedPlanes; if(!planes) return null;
    const ref=this.renderer.xr.getReferenceSpace(); const c=new THREE.Vector3(); this.camera.getWorldPosition(c);
    if(c.y>1.2) this.standY=Math.max(1.2,Math.min(2.0,this.standY*0.98+c.y*0.02)); else if(c.y>this.standY) this.standY=c.y;
    this.crouch=c.y<this.standY*0.72; if(!this.crouch) return false;
    let tgt=null,bd=1e9; for(const h of this.mons.values()){ if(!h.visible) continue; const w=new THREE.Vector3(); h.getWorldPosition(w); const d=w.distanceTo(c); if(d<bd){bd=d;tgt=w;} }
    if(!tgt) return true; // nadie cerca: agachado en una zona con planos cuenta como oculto solo si hay cobertura
    for(const pl of planes){ if(pl.orientation!=='vertical') continue; const pose=frame.getPose(pl.planeSpace,ref); if(!pose) continue;
      const inv=new THREE.Matrix4().fromArray(pose.transform.matrix).invert(); const a=c.clone().applyMatrix4(inv), b=tgt.clone().applyMatrix4(inv);
      if(Math.abs(a.y)>2.5||a.y*b.y>0) continue; const t=a.y/(a.y-b.y); const ix=a.x+(b.x-a.x)*t, iz=a.z+(b.z-a.z)*t;
      let x0=1e9,x1=-1e9,z0=1e9,z1=-1e9; for(const p of pl.polygon){ x0=Math.min(x0,p.x); x1=Math.max(x1,p.x); z0=Math.min(z0,p.z); z1=Math.max(z1,p.z); }
      if(x1-x0<0.5&&z1-z0<0.5) continue; if(ix>x0-0.3&&ix<x1+0.3&&iz>z0-0.3&&iz<z1+0.3) return true; }
    return false; }
  _covered(){ if(!this.video.videoWidth) return false; this.bctx.drawImage(this.video,0,0,16,12);
    const d=this.bctx.getImageData(0,0,16,12).data; let s=0; for(let i=0;i<d.length;i+=4) s+=0.299*d[i]+0.587*d[i+1]+0.114*d[i+2]; const cur=s/(d.length/4);
    if(this.base==null) this.base=cur; const cov=cur<this.base*0.3&&cur<35; if(!cov) this.base=this.base*0.97+cur*0.03; return cov; }

  // ---- bucle ----
  _frame(t,frame){
    const dt=Math.min(0.1,(t-(this.lt||t))/1000)||0.016; this.lt=t; this.frames++; const S=this.S;
    const gyroOk=this._gyro();
    if(!this.xr){ if(gyroOk) this.camera.quaternion.copy(this.qSmooth); this.camera.position.set(0,0,0); }
    else if(this.needAlign&&this.frames>8&&gyroOk&&this.renderer.xr.isPresenting){
      const c=new THREE.Vector3(), dx=new THREE.Vector3(); this.camera.getWorldPosition(c); this.camera.getWorldDirection(dx);
      const gf=new THREE.Vector3(0,0,-1).applyQuaternion(this.qGyro);
      this.geo.rotation.y=yawOf(dx)-yawOf(gf); this.geo.position.set(c.x,0,c.z); this.anchorGeo={lat:S.me.lat,lon:S.me.lon}; this.needAlign=false;
      for(const h of this.mons.values()) h.userData.init=false; }
    if(this.xr&&!this.anchorGeo){ this.renderer.render(this.scene,this.camera); return; }
    this._sync(dt,t);
    // esconderse
    let hid=false, why='';
    if(this.api.V){}
    else if(this.xr){ const r=this._planeCover(frame); if(r===null){ if(!this.planeMsg){ this.planeMsg=true; this.api.toast('Tu celular no entrega planos: no podrás esconderte tras superficies'); } }
      else{ hid=r; why='tras una superficie'; if(!r) $('arStatus').textContent=this.crouch?'🧎 Agachado: busca una pared o mueble entre tú y el monstruo':''; } }
    else{ const cov=this._covered();
      if((this.holdHide||cov)&&this.stamina>0){ hid=true; why=cov?'cámara tapada':'mantenido'; this.stamina=Math.max(0,this.stamina-25*dt); } else this.stamina=Math.min(100,this.stamina+15*dt);
      if(this.stamina<=0) this.holdHide=false; $('arStamina').textContent=this.stamina<100?`💨 ${Math.round(this.stamina)}`:''; }
    this.hideT=hid?Math.min(1,this.hideT+dt):Math.max(-0.5,this.hideT-dt); const hidden=this.hideT>=0.8||(this.hideT>0&&this.S.hiddenReq);
    this.api.setHidden(hidden);
    const eff=hidden&&!(S.revealT>0); $('arVig').style.opacity=eff?1:0;
    const tk=performance.now()<(this.api.toastUntil||0);
    if(tk){} else if(eff) $('arStatus').textContent=`🌿 Escondido (${why}) — los monstruos te pierden`;
    else if(!this.xr||!this.crouch) $('arStatus').textContent=S.revealT>0?'⚠️ Te delató el disparo':'';
    // HUD
    $('arHp').textContent=Math.max(0,Math.round(S.hp)); $('arAmmo').textContent=S.ammo; $('arKeys').textContent=S.keys; $('arScore').textContent=S.score;
    let nm=null,nd=1e9; for(const m of S.monsters){ const d=this.api.dist(m,S.me); if(d<nd){nd=d;nm=m;} }
    if(nm){ $('arDist').textContent=`👹 ${Math.round(nd)} m`;
      const dxn=(nm.lon-S.me.lon)*RAD*Math.cos(S.me.lat*RAD), dyn=(nm.lat-S.me.lat)*RAD; const tv=new THREE.Vector3(dxn,0,-dyn);
      const fw=new THREE.Vector3(); this.camera.getWorldDirection(fw); let cy=yawOf(fw); if(this.xr) cy-=this.geo.rotation.y;
      const delta=norm(yawOf(tv)-cy); $('arArrow').style.transform=`rotate(${-delta}rad)`; $('arArrow').style.opacity=Math.abs(delta)>0.5?1:0.25; } else $('arArrow').style.opacity=0;
    if(this.api.V){ const hd=this._heading(); this.api.lastHeading=hd; this.api.V.aim(hd); }
    if(!(this.xr&&!this.renderer.xr.isPresenting)) this.renderer.render(this.scene,this.camera);
  }
}
