import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface RoomTable { tableNumber: number; capacity: number; status: string }
interface Props { tables: RoomTable[]; selected: number | null; onSelect: (n: number) => void; anyStatus?: boolean }

function disposeScene(scene: THREE.Scene) {
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
}

function buildScene(tables: RoomTable[], selected: number | null) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  const hits: THREE.Object3D[] = [];
  const mat = (color: number, roughness = 0.7, metalness = 0) =>
    new THREE.MeshStandardMaterial({ color, roughness, metalness, side: THREE.DoubleSide });
  const gold = mat(0xc9a45c, 0.3, 0.7);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, p: THREE.Object3D, x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    p.add(mesh);
    return mesh;
  };
  const cyl = (a: number, b: number, h: number, seg = 32, open = false, start = 0, len = Math.PI * 2) =>
    new THREE.CylinderGeometry(a, b, h, seg, open ? 8 : 1, open, start, len);

  scene.add(new THREE.HemisphereLight(0xfff1d6, 0x1a140c, 1.5));
  const sun = new THREE.DirectionalLight(0xffd9a0, 1.2);
  sun.position.set(6, 14, 8);
  scene.add(sun);

  const cols = Math.max(1, Math.ceil(Math.sqrt(tables.length * 1.4)));
  const rows = Math.ceil(tables.length / cols);
  tables.forEach((t, i) => {
    const g = new THREE.Group();
    g.position.set(((i % cols) - (cols - 1) / 2) * 5, 0, (Math.floor(i / cols) - (rows - 1) / 2) * 5);
    g.userData.n = t.tableNumber;
    scene.add(g);
    hits.push(g);
    const free = t.status === 'AVAILABLE';
    const linen = mat(t.tableNumber === selected ? 0xd9b25f : free ? 0xf1e8d4 : 0x3a352e, 0.9);
    const seat = mat(free ? 0x6e1a30 : t.status === 'RESERVED' ? 0x6b5426 : 0x2a2724, 0.85);
    const seats = Math.min(t.capacity, 10);
    const r = Math.min(1.5, 0.5 + seats * 0.15);
    const cloth = cyl(r, r * 1.12, 1.3, 112, true);
    const pos = cloth.getAttribute('position');
    for (let k = 0; k < pos.count; k++) {
      const a = Math.atan2(pos.getZ(k), pos.getX(k));
      const f = 1 + Math.sin(a * 14) * 0.08 * ((0.65 - pos.getY(k)) / 1.3);
      pos.setX(k, pos.getX(k) * f);
      pos.setZ(k, pos.getZ(k) * f);
    }
    cloth.computeVertexNormals();
    add(cloth, linen, g, 0, 0.85);
    add(cyl(r, r, 0.04, 64), linen, g, 0, 1.51);
    add(new THREE.TorusGeometry(r, 0.02, 8, 64), gold, g, 0, 1.53).rotation.x = Math.PI / 2;
    add(cyl(0.09, 0.13, 0.34), gold, g, 0, 1.7);
    add(new THREE.SphereGeometry(0.17, 16, 12), mat(0xb8324f), g, 0, 1.98);
    for (let k = 0; k < seats; k++) {
      const a = (k / seats) * Math.PI * 2;
      add(cyl(0.2, 0.2, 0.025), mat(0xffffff, 0.3), g, Math.sin(a) * (r - 0.28), 1.55, Math.cos(a) * (r - 0.28));
      const chair = new THREE.Group();
      chair.position.set(Math.sin(a) * (r + 0.55), 0, Math.cos(a) * (r + 0.55));
      chair.rotation.y = a;
      g.add(chair);
      add(cyl(0.32, 0.32, 0.14), seat, chair, 0, 0.9);
      for (const [x, z] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) add(cyl(0.03, 0.02, 0.84, 8), gold, chair, x, 0.42, z);
      add(cyl(0.34, 0.32, 0.95, 24, true, -1.15, 2.3), seat, chair, 0, 1.42);
    }
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 96;
    const c = canvas.getContext('2d');
    if (c) {
      c.fillStyle = '#000';
      c.arc(48, 48, 44, 0, 7);
      c.fill();
      c.strokeStyle = c.fillStyle = '#D4AF6A';
      c.lineWidth = 4;
      c.stroke();
      c.font = '44px "Cormorant Garamond", serif';
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillText(String(t.tableNumber), 48, 50);
    }
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(canvas) }));
    label.position.y = 2.8;
    label.scale.set(0.8, 0.8, 1);
    g.add(label);
  });
  return { scene, hits, span: Math.max(cols, rows * 1.4) * 5 };
}

export default function TableRoom3D({ tables, selected, onSelect, anyStatus = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const yaw = useRef(0);
  const select = useRef(onSelect);
  const key = tables.map((t) => `${t.tableNumber}:${t.capacity}:${t.status}`).join();
  const latest = useRef(tables);

  useEffect(() => {
    select.current = onSelect;
    latest.current = tables;
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      el.textContent = '3D view is not available on this device. Use the table buttons below.';
      return;
    }
    const { scene, hits, span } = buildScene(latest.current, selected);
    const camera = new THREE.PerspectiveCamera(38, 1.5, 0.1, 200);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const canvas = renderer.domElement;

    const draw = () => {
      const w = el.clientWidth || 600;
      const h = el.clientHeight || 400;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      const d = span * 1.05 * Math.max(1, 1.4 / camera.aspect);
      camera.position.set(Math.sin(yaw.current) * d * 0.72, d * 0.66, Math.cos(yaw.current) * d * 0.72);
      camera.lookAt(0, 0, 0);
      renderer.render(scene, camera);
    };
    const resize = new ResizeObserver(draw);
    resize.observe(el);

    let start: number | null = null;
    let last = 0;
    canvas.onpointerdown = (e) => { start = last = e.clientX; };
    canvas.onpointercancel = () => { start = null; };
    canvas.onpointermove = (e) => {
      if (start === null || !e.buttons) return;
      yaw.current -= (e.clientX - last) * 0.008;
      last = e.clientX;
      draw();
    };
    canvas.onpointerup = (e) => {
      const moved = start === null || Math.abs(e.clientX - start) > 6;
      start = null;
      if (moved) return;
      const b = canvas.getBoundingClientRect();
      const ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), camera);
      let hit: THREE.Object3D | null = ray.intersectObjects(hits, true)[0]?.object ?? null;
      while (hit && !hit.userData.n) hit = hit.parent;
      const table = latest.current.find((t) => t.tableNumber === hit?.userData.n);
      if (table && (anyStatus || table.status === 'AVAILABLE')) select.current(table.tableNumber);
    };

    return () => {
      resize.disconnect();
      disposeScene(scene);
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, [key, selected, anyStatus]);

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div ref={host} className="room3d" role="img" aria-label="3D view of the dining room. Drag to turn." />
      <div className="room3d-keys">
        {tables.map((t) => (
          <button
            key={t.tableNumber}
            type="button"
            aria-pressed={selected === t.tableNumber}
            aria-label={`Table ${t.tableNumber}, ${t.capacity} seats, ${t.status.toLowerCase()}`}
            disabled={!anyStatus && t.status !== 'AVAILABLE'}
            onClick={() => onSelect(t.tableNumber)}
          >
            {t.tableNumber}
          </button>
        ))}
      </div>
    </div>
  );
}
