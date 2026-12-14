import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const box = document.getElementById('gl');
const canvas = document.getElementById('c');
const qrLabel = document.getElementById('qrLabel');
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- utilidades de la página ---------- */
const toast = document.getElementById('toast'); let tt;
function say(msg){ toast.textContent = msg; toast.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => toast.classList.remove('show'), 2200); }

document.getElementById('shareBtn').addEventListener('click', async () => {
  const url = location.origin + '/tarjeta';
  const data = { title: 'Rolando Díaz Ceballos · Condominios Jaroje', text: 'Tarjeta de visita de Rolando Díaz Ceballos (Condominios Jaroje)', url };
  try { if (navigator.share) { await navigator.share(data); return; } }
  catch (e) { if (e && e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); say('Enlace copiado'); } catch (_) { say(url); }
});

/* ---------- instalar como webapp ---------- */
const installBtn = document.getElementById('installBtn');
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let deferredPrompt = null;
if (!standalone) {
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; installBtn.hidden = false; });
  if (isIOS) installBtn.hidden = false;
}
installBtn.addEventListener('click', async () => {
  if (deferredPrompt) {
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    deferredPrompt = null;
    if (outcome === 'accepted') { installBtn.hidden = true; say('Tarjeta añadida'); }
  } else if (isIOS) {
    const d = document.getElementById('iosSheet');
    if (d.showModal) d.showModal(); else alert('Pulsa Compartir y luego "Añadir a pantalla de inicio".');
  }
});
window.addEventListener('appinstalled', () => { installBtn.hidden = true; });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/tarjeta-sw.js', { scope: '/tarjeta' }).catch(() => {});
  });
}

/* ---------- tarjeta 3D ---------- */
let base = 0;                 // 0 = frente, PI = dorso (acumulado)
let rx = 0, ry = 0, tx = 0, ty = 0, hx = 0, hy = 0;
let dragging = false, moved = false, sx = 0, sy = 0, sRx = 0, sRy = 0, last = 0;

function backShown(){ return (((Math.round(base / Math.PI)) % 2) + 2) % 2 === 1; }
function setLabel(){ qrLabel.textContent = backShown() ? 'Ver frente' : 'Ver QR'; }
function flip(){ base += Math.PI; last = performance.now(); setLabel(); }

document.getElementById('qrBtn').addEventListener('click', () => {
  flip();
  box.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
});

box.addEventListener('pointerdown', e => {
  dragging = true; moved = false; sx = e.clientX; sy = e.clientY; sRx = rx; sRy = ry;
  try { box.setPointerCapture(e.pointerId); } catch (_) {}
});
box.addEventListener('pointermove', e => {
  if (!dragging) return;
  const dx = e.clientX - sx, dy = e.clientY - sy;
  if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
  if (moved) {
    ty = sRy + dx * 0.0105;
    tx = Math.max(-0.7, Math.min(0.7, sRx + dy * 0.007));
    last = performance.now();
  }
});
function endDrag(){
  if (!dragging) return;
  dragging = false;
  if (moved) { base = Math.round(ty / Math.PI) * Math.PI; setLabel(); }
  last = performance.now();
}
box.addEventListener('pointerup', () => { const m = moved; endDrag(); if (!m) flip(); });
box.addEventListener('pointercancel', () => { moved = true; endDrag(); });
box.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); flip(); } });

window.addEventListener('pointermove', e => {
  if (e.pointerType !== 'mouse' || dragging) return;
  const r = box.getBoundingClientRect();
  const nx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / r.width));
  const ny = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / r.height));
  hy = nx * 0.28; hx = ny * 0.18; last = performance.now();
});
document.addEventListener('mouseleave', () => { hx = 0; hy = 0; });

function noGL(){ box.classList.add('nogl'); }

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
} catch (e) { noGL(); }

if (renderer) {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.035).texture;
  scene.environmentIntensity = 0.8;

  const camera = new THREE.PerspectiveCamera(26, 1, 0.1, 100);
  const key = new THREE.DirectionalLight(0xfff1dc, 1.3); key.position.set(-4, 6, 8); scene.add(key);
  const glint = new THREE.PointLight(0xffd98a, 40, 40, 2); glint.position.set(3, 2.5, 6); scene.add(glint);

  const pivot = new THREE.Group(); scene.add(pivot);

  function resize(){
    const w = box.clientWidth, h = box.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const t = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const dW = (8.56 * 1.07 / 2) / (t * camera.aspect);
    const dH = (5.4 * 1.42 / 2) / t;
    camera.position.set(0, 0, Math.max(dW, dH));
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
  }
  new ResizeObserver(resize).observe(box);
  resize();

  new GLTFLoader().load('/tarjeta/tarjeta-jaroje.glb', gltf => {
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    gltf.scene.traverse(o => {
      if (!o.isMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach(m => {
        m.side = THREE.FrontSide;
        ['map', 'metalnessMap', 'roughnessMap'].forEach(k => { if (m[k]) m[k].anisotropy = maxAniso; });
      });
    });
    pivot.add(gltf.scene);
    box.classList.add('ready');
  }, undefined, () => noGL());

  const clock = new THREE.Clock();
  (function tick(){
    const t = clock.getElapsedTime() * 1000;
    if (!dragging) {
      const idle = !reduce && (performance.now() - last > 1800);
      tx = hx + (idle ? Math.sin(t / 1500) * 0.07 : 0);
      ty = base + hy + (idle ? Math.sin(t / 2100) * 0.13 : 0);
    }
    const k = dragging ? 0.35 : (reduce ? 0.3 : 0.085);
    rx += (tx - rx) * k; ry += (ty - ry) * k;
    pivot.rotation.set(rx, ry, 0);
    pivot.position.y = reduce ? 0 : Math.sin(t / 1300) * 0.06;
    glint.position.x = 3 + Math.sin(ry * 1.3) * 4;
    renderer.render(scene, camera);
    requestAnimationFrame(tick);
  })();
}
