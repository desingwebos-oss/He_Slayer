// Net.js - salas por codigo con WebRTC (PeerJS). Topologia en estrella: el anfitrion reenvia.
// Los celulares hablan directo entre si; el servidor publico de PeerJS solo ayuda a emparejarlos.
const PREFIX='heslayer-';
let lib=null;
function loadPeer(){ if(window.Peer) return Promise.resolve();
  return lib||(lib=new Promise((res,rej)=>{ const s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js'; s.onload=res;
    s.onerror=()=>{ lib=null; rej(new Error('No se pudo cargar PeerJS (¿sin internet?)')); }; document.head.appendChild(s); })); }
export function makeCode(){ const A='ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let c=''; for(let i=0;i<5;i++) c+=A[Math.floor(Math.random()*A.length)]; return c; }
export const cleanCode=s=>String(s||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5);

export class Net{
  // h = { msg(m,fromId), left(id), closed(), error(e) }
  constructor(h){ this.h=h; this.conns=new Map(); this.isHost=false; this.id=null; this.hostConn=null; this.code=null; }
  _open(id){ return new Promise((res,rej)=>{
    const p=id?new Peer(id,{debug:0}):new Peer({debug:0}); let done=false;
    const to=setTimeout(()=>{ if(done) return; done=true; try{p.destroy();}catch(e){} rej(new Error('Tiempo agotado conectando con el servidor de salas')); },12000);
    p.on('open',pid=>{ if(done) return; done=true; clearTimeout(to); this.peer=p; this.id=pid; p.on('error',e=>this.h.error&&this.h.error(e)); res(pid); });
    p.on('error',e=>{ if(done) return; done=true; clearTimeout(to); try{p.destroy();}catch(x){} rej(e); }); }); }

  async host(){ await loadPeer();
    for(let i=0;i<6;i++){ const code=makeCode();
      try{ await this._open(PREFIX+code); this.isHost=true; this.code=code; this.peer.on('connection',c=>this._accept(c)); return code; }
      catch(e){ if(e&&e.type!=='unavailable-id') throw e; } }
    throw new Error('No se pudo crear la sala, intenta de nuevo'); }

  _accept(c){ c.on('open',()=>{ this.conns.set(c.peer,c); });
    c.on('data',m=>this._hostRx(m,c.peer)); const gone=()=>{ if(this.conns.get(c.peer)===c){ this.conns.delete(c.peer); this.h.left(c.peer); } };
    c.on('close',gone); c.on('error',gone); }
  _hostRx(m,from){ if(!m||typeof m!=='object') return; m.from=from;           // el origen lo fija el anfitrion, no el emisor
    if(m.to&&m.to!==this.id){ const c=this.conns.get(m.to); if(c&&c.open) c.send(m); return; }
    this.h.msg(m,from);
    if(m.r) for(const [id,c] of this.conns) if(id!==from&&c.open) c.send(m); }

  async join(code){ await loadPeer(); code=cleanCode(code); if(code.length<5) throw new Error('El código tiene 5 caracteres');
    await this._open(null);
    return new Promise((res,rej)=>{ let done=false;
      const fail=e=>{ if(done) return; done=true; try{this.peer.destroy();}catch(x){} rej(e); };
      const to=setTimeout(()=>fail(new Error('No se pudo conectar con la sala (¿red muy restrictiva?)')),12000);
      this.peer.on('error',e=>{ if(e&&e.type==='peer-unavailable') fail(new Error('Sala no encontrada. Revisa el código.')); });
      const c=this.peer.connect(PREFIX+code,{reliable:true,serialization:'json'});
      c.on('open',()=>{ if(done) return; done=true; clearTimeout(to); this.hostConn=c; this.code=code; res(); });
      c.on('data',m=>{ if(m&&typeof m==='object') this.h.msg(m,typeof m.from==='string'?m.from:c.peer); }); // m.from lo fija el anfitrion (reenvios)
      const gone=()=>{ if(this.hostConn===c){ this.hostConn=null; this.h.closed(); } else fail(new Error('Conexión cerrada')); };
      c.on('close',gone); c.on('error',gone); }); }

  // Host: m.to -> a un jugador; sin to -> a todos. Cliente: siempre via anfitrion (m.to / m.r los resuelve el).
  send(m){ m.from=this.id;
    if(this.isHost){ if(m.to){ const c=this.conns.get(m.to); if(c&&c.open) c.send(m); } else for(const c of this.conns.values()) if(c.open) c.send(m); }
    else if(this.hostConn&&this.hostConn.open) this.hostConn.send(m); }
  close(){ try{ this.peer&&this.peer.destroy(); }catch(e){} this.conns.clear(); this.hostConn=null; }
}
