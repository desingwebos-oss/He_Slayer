HELENA v4.5 MENU SIN CDN
- Menu (home/JUGAR/NIVELES/COMO JUGAR) funciona SIN main.js y SIN Three.js, con onclick directos y style inline.
- main.js carga Three.js solo al dar ENTRAR, con fallback jsdelivr->unpkg->cdnjs.
- Si CDN falla, te quedas en home con mensaje, no en negro.
- test.html prueba cada CDN con no-store.
Sube TODO y abre ?v=4.5


## ⚔️ Versus con amigos (beta)
Gotcha virtual: cada jugador entra con un **código de sala de 5 letras** (o un enlace `ar.html?sala=CODIGO`).
- Un jugador crea la sala (anfitrión) y elige la duración; los demás se unen. Sin límite fijo de jugadores (todos contra todos).
- Los celulares se conectan directo por WebRTC (PeerJS); el servidor público de PeerJS solo los empareja.
- Puntería: GPS + brújula. Si la mira de la cámara AR apunta al rival (cono de acierto que se ajusta a la precisión del GPS, alcance 60 m), cuenta el impacto.
- Puntos: +1 por acierto, +5 por baja. 4 aciertos eliminan; reapareces a los 5 s con 3 s de protección.
- Archivos: `js/ar/Net.js` (salas), `js/ar/Versus.js` (lobby/HUD/combate), `js/ar/VersusCore.js` (puntería y marcador, sin DOM).
- Bluetooth no es posible desde un navegador entre dos celulares, por eso se usa código de sala.
