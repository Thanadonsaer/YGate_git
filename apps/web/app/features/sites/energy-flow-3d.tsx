"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { FlowNode, FlowNodeKey } from "../../lib/energy-flow";
import { t } from "../../lib/i18n";
import { formatEnergy, formatPower } from "./format";
import { MODE_LABEL, NODE_LABEL } from "./energy-flow-diagram";

/*
 * Isometric Energy Flow (Three.js). An orthographic camera looks down the
 * (1,1,1) diagonal, so on screen: -x-z is up, -x+z is left. Layout follows
 * genesis-DESIGN.md: facility top-centre, PV upper-left, ESS lower-left, grid
 * lower-right, all wired to the AC distribution cabinet at the origin.
 */
type Place = { at: THREE.Vector3; path: [number, number][]; labelY: number };
const PLACE: Record<FlowNodeKey, Place> = {
  load: { at: new THREE.Vector3(-2.6, 0, -2.6), path: [[-2.6, -2.6], [0, -2.6], [0, 0]], labelY: 1.95 },
  pv: { at: new THREE.Vector3(-3.9, 0, 0), path: [[-3.9, 0], [0, 0]], labelY: 1.1 },
  ess: { at: new THREE.Vector3(0, 0, 3.9), path: [[0, 3.9], [0, 0]], labelY: 1.4 },
  grid: { at: new THREE.Vector3(3.9, 0, 0), path: [[3.9, 0], [0, 0]], labelY: 3.1 },
};

/** Design tokens read from CSS so the scene follows light/dark mode. */
function palette(el: HTMLElement) {
  const css = getComputedStyle(el);
  const color = (name: string) => new THREE.Color(css.getPropertyValue(name).trim() || "#999");
  return {
    ground: color("--diagram"), body: color("--surface"), edge: color("--line"), ink: color("--muted"),
    panel: color("--flow-3d-panel"), active: color("--action"), idle: color("--inactive-flow"), offline: color("--neutral"),
    success: color("--success"),
  };
}
type Palette = ReturnType<typeof palette>;

// Soft matte look: rounded volumes, no outlines, one shadow-casting light.
const matte = (color: THREE.Color) => new THREE.MeshStandardMaterial({ color, roughness: 0.9, metalness: 0 });

function box(w: number, h: number, d: number, color: THREE.Color, radius = 0.06) {
  const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, Math.min(radius, w / 2, h / 2, d / 2)), matte(color));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function model(key: FlowNodeKey, c: Palette, soc: number | null) {
  const group = new THREE.Group();
  const add = (mesh: THREE.Object3D, x: number, y: number, z: number) => { mesh.position.set(x, y, z); group.add(mesh); return mesh; };
  if (key === "load") {
    add(box(1.9, 1.3, 1.5, c.body, 0.1), 0, 0.65, 0);
    add(box(0.6, 0.22, 0.45, c.edge), 0.45, 1.41, -0.2);
    for (const y of [0.45, 0.9]) add(box(1.5, 0.16, 0.02, c.panel, 0.01), 0, y, 0.76);
  } else if (key === "pv") {
    for (let row = 0; row < 2; row++) {
      const z = -0.45 + row * 0.95;
      for (let col = 0; col < 3; col++) {
        const panel = add(box(0.82, 0.04, 0.7, c.panel, 0.02), -0.88 + col * 0.88, 0.42, z);
        panel.rotation.x = -0.32;
      }
      for (const x of [-1.2, 1.2]) add(box(0.06, 0.36, 0.06, c.edge, 0.02), x, 0.18, z);
    }
  } else if (key === "ess") {
    add(box(1.9, 1.05, 0.95, c.body, 0.08), 0, 0.525, 0);
    for (const x of [-0.32, 0.32]) add(box(0.015, 0.7, 0.02, c.edge, 0.005), x, 0.5, 0.48);
    const level = soc == null ? 0 : Math.max(0.03, Math.min(1, soc / 100));
    add(box(1.5, 0.08, 0.02, c.edge, 0.02), 0, 0.88, 0.48);
    if (level > 0) add(box(1.5 * level, 0.08, 0.03, c.success, 0.02), -0.75 + 0.75 * level, 0.88, 0.485);
  } else {
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.34, 2.8, 4), matte(c.body));
    tower.castShadow = true;
    tower.rotation.y = Math.PI / 4;
    add(tower, 0, 1.4, 0);
    for (const [width, y] of [[1.5, 2.45], [1.0, 1.95]] as const) {
      add(box(width, 0.06, 0.06, c.ink, 0.02), 0, y, 0);
      for (const x of [-width / 2 + 0.06, width / 2 - 0.06]) add(box(0.05, 0.16, 0.05, c.ink, 0.02), x, y - 0.1, 0);
    }
  }
  return group;
}

function label(node: FlowNode) {
  const div = document.createElement("div");
  div.className = `flow3d-label ${node.state}`;
  const [value, unit] = formatPower(node.kw);
  const extra = node.key === "ess" && node.socPercent != null ? ` · SOC ${Math.round(node.socPercent)}%` : "";
  const stored = node.key === "ess" && node.storedKWh != null ? ` · ${t("{0} ที่เก็บอยู่", [formatEnergy(node.storedKWh).join(" ")])}` : "";
  div.innerHTML = "<small></small><b></b><span></span>";
  div.children[0].textContent = NODE_LABEL[node.key];
  div.children[1].textContent = `${value} ${unit}`;
  div.children[2].textContent = MODE_LABEL[node.mode] + extra + stored;
  const tag = new CSS2DObject(div);
  tag.center.set(0.5, 1); // label sits above its model, never on it
  return tag;
}

export function EnergyFlow3D({ nodes, paused, onUnsupported }: { nodes: FlowNode[]; paused: boolean; onUnsupported: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  // Materials take their colours from CSS tokens, so a theme switch rebuilds the scene.
  const [theme, setTheme] = useState(0);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme((n) => n + 1));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      onUnsupported();
      return;
    }
    const c = palette(el);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const labels = new CSS2DRenderer();
    labels.domElement.className = "flow3d-labels";
    el.appendChild(labels.domElement);

    const scene = new THREE.Scene();
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    scene.add(new THREE.HemisphereLight(0xffffff, c.ground, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.5);
    sun.position.set(-4, 9, 5);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.radius = 6;
    sun.shadow.bias = -0.0005;
    Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 25 });
    scene.add(sun);

    const ground = box(9.6, 0.14, 9.6, c.ground, 0.07);
    ground.castShadow = false;
    ground.position.y = -0.07;
    scene.add(ground);
    const cabinet = box(1.1, 1.0, 0.7, c.body, 0.06);
    cabinet.position.set(0, 0.5, 0);
    scene.add(cabinet);
    const indicator = box(0.5, 0.05, 0.02, c.active, 0.01);
    indicator.position.set(0, 0.78, 0.36);
    scene.add(indicator);
    const cabinetLabel = document.createElement("div");
    cabinetLabel.className = "flow3d-label bus";
    cabinetLabel.textContent = t("ตู้จ่ายไฟ AC");
    const cabinetTag = new CSS2DObject(cabinetLabel);
    cabinetTag.center.set(0.5, 1);
    cabinetTag.position.set(0, 1.15, 0);
    scene.add(cabinetTag);

    // One marker set per active cable; each walks its path toward where power goes.
    const movers: { curve: THREE.CurvePath<THREE.Vector3>; dots: THREE.Mesh[] }[] = [];
    for (const node of nodes) {
      const place = PLACE[node.key];
      const piece = model(node.key, c, node.socPercent ?? null);
      piece.position.copy(place.at);
      scene.add(piece);
      const tag = label(node);
      tag.position.set(place.at.x, place.labelY, place.at.z);
      scene.add(tag);

      const points = (node.toBus ? place.path : [...place.path].reverse()).map(([x, z]) => new THREE.Vector3(x, 0.05, z));
      const curve = new THREE.CurvePath<THREE.Vector3>();
      for (let i = 1; i < points.length; i++) curve.add(new THREE.LineCurve3(points[i - 1], points[i]));
      const color = node.state === "active" ? c.active : node.state === "idle" ? c.idle : c.offline;
      if (node.state === "offline") {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points), new THREE.LineDashedMaterial({ color, dashSize: 0.25, gapSize: 0.2 }));
        line.computeLineDistances();
        scene.add(line);
        continue;
      }
      const cable = matte(color);
      for (const segment of curve.curves) scene.add(new THREE.Mesh(new THREE.TubeGeometry(segment as THREE.LineCurve3, 1, 0.045, 10), cable));
      // Round joints so the bends read as one continuous cable.
      for (const point of points.slice(1, -1)) {
        const joint = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 8), cable);
        joint.position.copy(point);
        scene.add(joint);
      }
      if (node.state !== "active") continue;
      // Small arrowhead mid-way on the last leg, so direction reads without motion.
      const last = curve.curves[curve.curves.length - 1] as THREE.LineCurve3;
      const arrow = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.3, 16), cable);
      arrow.position.copy(last.getPoint(0.5));
      arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), last.v2.clone().sub(last.v1).normalize());
      scene.add(arrow);
      const dotGeometry = new THREE.SphereGeometry(0.075, 12, 8);
      const dotMaterial = new THREE.MeshBasicMaterial({ color: c.body });
      const dots = [0, 1, 2].map(() => {
        const dot = new THREE.Mesh(dotGeometry, dotMaterial);
        scene.add(dot);
        return dot;
      });
      movers.push({ curve, dots });
    }

    const camera = new THREE.OrthographicCamera();
    camera.position.set(10, 10, 10);
    camera.lookAt(0, 1.4, 0);
    const resize = () => {
      const width = el.clientWidth, height = el.clientHeight;
      const half = 4.9, aspect = width / Math.max(height, 1);
      Object.assign(camera, { left: -half * aspect, right: half * aspect, top: half, bottom: -half });
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      labels.setSize(width, height);
    };
    const place = (time: number) => {
      for (const { curve, dots } of movers) {
        const length = curve.getLength();
        dots.forEach((dot, i) => dot.position.copy(curve.getPointAt(((time / 1000) * 1.2 / length + i / dots.length) % 1)));
      }
    };
    const draw = (time: number) => { place(time); renderer.render(scene, camera); labels.render(scene, camera); };
    const observer = new ResizeObserver(() => { resize(); draw(performance.now()); });
    observer.observe(el);
    resize();

    // Animate only while something flows and the data is live; otherwise one still frame.
    const still = paused || movers.length === 0 || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    const loop = (time: number) => { draw(time); frame = requestAnimationFrame(loop); };
    if (still) draw(400); else frame = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      scene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        mesh.geometry?.dispose();
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        (Array.isArray(material) ? material : material ? [material] : []).forEach((m) => m.dispose());
      });
      renderer.dispose();
      el.replaceChildren();
    };
  }, [nodes, paused, onUnsupported, theme]);

  return <div ref={host} className="flow3d" aria-hidden />;
}
