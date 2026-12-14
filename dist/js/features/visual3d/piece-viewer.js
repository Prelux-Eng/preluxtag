/* Prévia 3D da peça (three.js carregado sob demanda) com alternativa em SVG.
 * O renderizador só desenha quando algo muda: não há laço de animação.
 *
 * A peça aparece como sai da forma, em concreto com manchas e poros, sombra
 * suave no piso, quadriculado em centímetros reais e cotas das três medidas.
 * As cotas ficam sempre no lado que a câmera vê.
 */
import { pieceSection, sectionDimensionText, ARM_PLUMB_CUT_DEG } from "./section.js";
import { sectionIsoSvg, escapeXml } from "./iso-svg.js";
import {
  chamferPolygon, concreteTexture, dimensionGap, dimensionLayout, dimensionModes, fitView, gridCellCm,
  gridSegments, profileCorners, sameDimensionModes,
} from "./scene-math.js";

const SIZE = 100; // maior medida da peça, em unidades da cena
const FOV_PERSPECTIVE = 32;
const FOV_AXIS = 12; // vistas técnicas quase sem perspectiva
const VIEWS = {
  perspective: { direction: [0.85, 0.95, 1.4], fov: FOV_PERSPECTIVE },
  top: { direction: [0, 1, 0.0001], fov: FOV_AXIS },
  side: { direction: [0, 0, 1], fov: FOV_AXIS },
  section: { direction: [1, 0, 0], fov: FOV_AXIS },
};
const VIEW_BUTTONS = [["perspective", "Perspectiva"], ["top", "Superior"], ["side", "Lateral"], ["section", "Seção"]];
const MODE_BUTTONS = [["edges", "Sólido + Arestas"], ["solid", "Sólido"], ["wire", "Aramado"]];
const SUN_DIRECTION = [0.32, 1, 0.38]; // sol alto: a sombra fica perto da peça
const TEXTURE_TILE_CM = 80; // um ladrilho da textura cobre 80 cm de peça
const EDGE_OPACITY = 0.55;
// Vista de cima, a sombra vira uma faixa ao lado da peça: ela some aos poucos.
const SHADOW_FADE = { from: 0.86, to: 0.97 };

let threePromise = null;
function loadThree() {
  if (!threePromise) {
    threePromise = Promise.all([import("three"), import("three/addons/controls/OrbitControls.js")])
      .then(([THREE, controls]) => ({ THREE, OrbitControls: controls.OrbitControls }))
      .catch((error) => {
        threePromise = null;
        throw error;
      });
  }
  return threePromise;
}

const states = new WeakMap(); // slot -> estado do slot
const liveViewers = new Set();
let themeListening = false;
let concretePixels = null; // pixels do concreto, gerados uma vez por página

function cssVar(element, name, fallback) {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return value || fallback;
}

function readTheme(slot) {
  const shadow = Number.parseFloat(cssVar(slot, "--piece3d-shadow", "0.2"));
  return {
    concrete: cssVar(slot, "--piece3d-concrete", "#b9c0c7"),
    edge: cssVar(slot, "--piece3d-edge", "#3f566a"),
    grid: cssVar(slot, "--piece3d-grid", "#c3cdd6"),
    dim: cssVar(slot, "--piece3d-dim", "#1d64a3"),
    shadow: Number.isFinite(shadow) ? shadow : 0.2,
  };
}

function formatCm(value) {
  return `${String(Math.round(value * 10) / 10).replace(".", ",")} cm`;
}

function maxMeasure(section) {
  return Math.max(section.length, section.width, section.height);
}

// Descarta geometria e material. As texturas do concreto ficam: são do
// visualizador e saem com ele (disposeViewer), não a cada peça.
function disposeObject(object) {
  if (!object) return;
  object.geometry?.dispose();
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  materials.forEach((material) => material?.dispose());
}

// Cada visualizador tem as suas texturas, sobre os mesmos pixels: o three.js
// prende a textura ao renderizador que a enviou e só a solta no dispose dela.
function concreteMapsFor(THREE) {
  if (!concretePixels) {
    const { size, tone, relief } = concreteTexture(512, 1729);
    const rgba = (values) => {
      const data = new Uint8Array(size * size * 4);
      values.forEach((value, index) => {
        data[index * 4] = value;
        data[index * 4 + 1] = value;
        data[index * 4 + 2] = value;
        data[index * 4 + 3] = 255;
      });
      return data;
    };
    concretePixels = { size, tone: rgba(tone), relief: rgba(relief) };
  }
  const { size } = concretePixels;
  const make = (data, colorSpace) => {
    const texture = new THREE.DataTexture(data, size, size);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1 / TEXTURE_TILE_CM, 1 / TEXTURE_TILE_CM);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = 4;
    if (colorSpace) texture.colorSpace = colorSpace;
    texture.needsUpdate = true;
    return texture;
  };
  return { tone: make(concretePixels.tone, THREE.SRGBColorSpace), relief: make(concretePixels.relief) };
}

function makeShape(THREE, points, holes = []) {
  const shape = new THREE.Shape();
  points.forEach(([u, v], index) => (index ? shape.lineTo(u, v) : shape.moveTo(u, v)));
  shape.closePath();
  holes.forEach(({ u, v, r }) => {
    const hole = new THREE.Path();
    hole.absarc(u, v, r, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  });
  return shape;
}

/**
 * Sólido com chanfro, arestas do contorno ideal e cantos do perfil lateral,
 * já centrados e na escala da cena (x = comprimento, y = altura, z = largura).
 * As UVs ficam em cm, para a textura ter o mesmo tamanho em qualquer peça.
 */
function pieceGeometry(THREE, section) {
  const side = Boolean(section.sideOutline);
  const profile = side ? section.sideOutline : section.outline;
  const holes = side ? section.holes || [] : [];
  const depth = side ? section.width : section.length;
  const chamfer = section.chamfer > 0 ? section.chamfer : 0;
  // Furo pequeno com chanfro grande vira escareado: o braço usa chanfro menor.
  const maxBevel = Math.max(0, (depth - 0.02) / 2);
  const bevel = Math.min(holes.length ? Math.min(chamfer, 0.5) : chamfer, maxBevel);

  const solid = new THREE.ExtrudeGeometry(makeShape(THREE, chamfer ? chamferPolygon(profile, chamfer) : profile, holes), {
    depth: Math.max(depth - 2 * bevel, 0.01),
    steps: 1,
    curveSegments: 24,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
  });
  if (bevel > 0) solid.translate(0, 0, bevel);
  const ideal = new THREE.ExtrudeGeometry(makeShape(THREE, profile, holes), {
    depth, steps: 1, curveSegments: 24, bevelEnabled: false,
  });

  ideal.computeBoundingBox();
  const center = ideal.boundingBox.getCenter(new THREE.Vector3());
  const scale = SIZE / Math.max(section.length, section.width, section.height, 1);
  [solid, ideal].forEach((geometry) => {
    geometry.translate(-center.x, -center.y, -center.z);
    if (!side) geometry.rotateY(Math.PI / 2); // comprimento ao longo de x
    geometry.scale(scale, scale, scale);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  });

  const box = ideal.boundingBox.clone();
  const corners = side
    ? profileCorners(profile.map(([u, v]) => [(u - center.x) * scale, (v - center.y) * scale]))
    : {
      bl: [box.min.x, box.min.y], br: [box.max.x, box.min.y],
      tl: [box.min.x, box.max.y], tr: [box.max.x, box.max.y],
    };
  const edges = new THREE.EdgesGeometry(ideal, 20);
  ideal.dispose();
  return { solid, edges, box, corners, halfWidth: (box.max.z - box.min.z) / 2, scale };
}

function disposeViewer(viewer) {
  if (!viewer || viewer.disposed) return;
  viewer.disposed = true;
  liveViewers.delete(viewer);
  viewer.resizeObserver.disconnect();
  viewer.controls.removeEventListener("change", viewer.onChange);
  viewer.controls.removeEventListener("start", viewer.onStart);
  viewer.controls.dispose();
  const meshMaterial = viewer.mesh?.material;
  [viewer.mesh, viewer.edges, viewer.grid, viewer.floor, ...viewer.dims.map((dim) => dim.line)].forEach((object) => {
    if (object) {
      viewer.scene.remove(object);
      disposeObject(object);
    }
  });
  if (viewer.solidMaterial && viewer.solidMaterial !== meshMaterial) viewer.solidMaterial.dispose();
  if (viewer.wireMaterial && viewer.wireMaterial !== meshMaterial) viewer.wireMaterial.dispose();
  viewer.solidMaterial = null;
  viewer.wireMaterial = null;
  // Antes do renderizador: o dispose da textura apaga a cópia dela na placa de vídeo.
  viewer.maps.tone.dispose();
  viewer.maps.relief.dispose();
  viewer.sun.shadow.map?.dispose();
  viewer.renderer.dispose();
  viewer.renderer.forceContextLoss();
  viewer.canvas.remove();
  viewer.labelLayer.remove();
}

function disposeDetached() {
  [...liveViewers].forEach((viewer) => {
    if (!viewer.slot.isConnected) {
      disposeViewer(viewer);
      const state = states.get(viewer.slot);
      if (state) state.viewer = null;
    }
  });
}

function onThemeChange() {
  disposeDetached();
  liveViewers.forEach((viewer) => viewer.applyTheme());
}

function ensureThemeListener() {
  if (themeListening) return;
  themeListening = true;
  document.addEventListener("prelux:themechange", onThemeChange);
}

export function disposePiecePreview(slot) {
  const state = states.get(slot);
  if (!state) return;
  state.token += 1;
  state.loading = false;
  disposeViewer(state.viewer);
  state.viewer = null;
}

function createViewer(slot, stage, { THREE, OrbitControls }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");

  // Rótulos das cotas em HTML por cima do canvas; o texto completo está na legenda.
  const labelLayer = document.createElement("div");
  labelLayer.className = "piece3d-labels";
  labelLayer.setAttribute("aria-hidden", "true");
  const labels = new Map(["length", "height", "width"].map((key) => {
    const label = document.createElement("span");
    label.className = "piece3d-dim";
    label.hidden = true;
    labelLayer.appendChild(label);
    return [key, label];
  }));

  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xb3bcc6, 1.55));
  // Luz refletida pelo piso: as faces de baixo não ficam pretas.
  const bounce = new THREE.DirectionalLight(0xe8edf2, 0.5);
  bounce.position.set(30, -100, 80);
  scene.add(bounce);
  const sun = new THREE.DirectionalLight(0xffffff, 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdceaff, 1.0);
  fill.position.set(-80, 40, -60);
  scene.add(fill);

  const camera = new THREE.PerspectiveCamera(FOV_PERSPECTIVE, 1, 0.1, 5000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = false;
  controls.maxPolarAngle = Math.PI / 2; // não passa para baixo do piso

  const theme = readTheme(slot);
  const viewer = {
    slot, stage, THREE, renderer, canvas, labelLayer, labels, scene, camera, controls, sun,
    maps: concreteMapsFor(THREE), view: null, currentView: null,
    displayMode: "edges",
    solidMaterial: null,
    wireMaterial: new THREE.MeshBasicMaterial({ color: theme.dim, wireframe: true }),
    mesh: null, edges: null, grid: null, floor: null, dims: [], dimModes: null, showDims: true,
    section: null, corners: null, halfWidth: 0, box: null, scale: 1, floorY: -SIZE / 2,
    radius: SIZE, width: 0, height: 0, disposed: false, theme, onUserMove: null,
  };

  const projected = new THREE.Vector3();
  const viewDir = new THREE.Vector3();

  const updateForView = () => {
    viewDir.copy(camera.position).sub(controls.target).normalize();
    if (viewer.floor) {
      const fade = Math.min(1, Math.max(0, (SHADOW_FADE.to - Math.abs(viewDir.y)) / (SHADOW_FADE.to - SHADOW_FADE.from)));
      viewer.floor.material.opacity = viewer.theme.shadow * fade;
      viewer.floor.visible = fade > 0;
    }
    viewer.dims.forEach((dim) => {
      const alongView = Math.abs(viewDir.x * dim.axis[0] + viewDir.y * dim.axis[1] + viewDir.z * dim.axis[2]);
      dim.line.visible = viewer.showDims && alongView < 0.9;
    });
  };

  const placeLabels = () => {
    viewer.dims.forEach((dim) => {
      const label = labels.get(dim.key);
      if (!label) return;
      if (!dim.line.visible || !viewer.width) {
        label.hidden = true;
        return;
      }
      projected.copy(dim.anchor).project(camera);
      const inside = projected.z >= -1 && projected.z <= 1 && Math.abs(projected.x) <= 1.05 && Math.abs(projected.y) <= 1.05;
      label.hidden = !inside;
      if (inside) {
        const x = ((projected.x + 1) / 2) * viewer.width;
        const y = ((1 - projected.y) / 2) * viewer.height;
        label.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      }
    });
  };

  viewer.render = () => {
    if (viewer.disposed) return;
    updateForView();
    renderer.render(scene, camera);
    placeLabels();
  };

  viewer.resize = () => {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    const hadSize = viewer.width > 0 && viewer.height > 0;
    const changed = width !== viewer.width || height !== viewer.height;
    viewer.width = width;
    viewer.height = height;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    // Numa vista pronta (o usuário não girou nem aproximou) a peça é reenquadrada.
    if (!hadSize && viewer.box) viewer.resetView(viewer.currentView || "perspective");
    else if (changed && viewer.view && viewer.box) viewer.resetView(viewer.view);
    else viewer.render();
  };

  viewer.layoutDims = (modes, direction) => {
    viewer.dims.forEach(({ line }) => {
      scene.remove(line);
      disposeObject(line);
    });
    if (!viewer.corners) {
      viewer.dims = [];
      return;
    }
    const { min, max } = viewer.box;
    const gap = dimensionGap([max.x - min.x, max.y - min.y, max.z - min.z], direction);
    const layout = dimensionLayout(viewer.corners, viewer.halfWidth, modes, gap);
    viewer.dimModes = layout.modes;
    const values = { length: viewer.section.length, height: viewer.section.height, width: viewer.section.width };
    viewer.dims = layout.dims.map((dim) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.Float32BufferAttribute(dim.segments.flatMap(([a, b]) => [...a, ...b]), 3));
      const line = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: viewer.theme.dim }));
      line.renderOrder = 2;
      scene.add(line);
      labels.get(dim.key).textContent = formatCm(values[dim.key]);
      return { ...dim, line, anchor: new THREE.Vector3(...dim.at) };
    });
  };

  viewer.fitPoints = (direction) => {
    const { min, max } = viewer.box;
    const points = [];
    for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) points.push([x, y, z]);
    if (viewer.showDims) {
      viewer.dims.forEach((dim) => {
        const alongView = Math.abs(direction[0] * dim.axis[0] + direction[1] * dim.axis[1] + direction[2] * dim.axis[2]);
        if (alongView < 0.9) dim.segments.forEach(([a, b]) => points.push(a, b));
      });
    }
    return points;
  };

  viewer.resetView = (key = "perspective") => {
    if (!viewer.box) return;
    viewer.view = VIEWS[key] ? key : "perspective";
    viewer.currentView = viewer.view;
    const view = VIEWS[viewer.view];
    const dir = new THREE.Vector3(...view.direction).normalize();
    viewer.layoutDims(dimensionModes(view.direction), view.direction);
    camera.fov = view.fov;
    const { target, distance } = fitView(viewer.fitPoints(dir.toArray()), view.direction, {
      fovDeg: view.fov, aspect: camera.aspect || 1, margin: 1.1,
    });
    camera.near = Math.max(distance / 200, 0.05);
    camera.far = distance * 8;
    camera.updateProjectionMatrix();
    controls.target.set(...target);
    camera.position.copy(dir.multiplyScalar(distance)).add(controls.target);
    controls.minDistance = distance * 0.3;
    controls.maxDistance = distance * 2.5;
    camera.lookAt(controls.target);
    controls.update();
    viewer.render();
  };

  viewer.setShowDims = (show) => {
    viewer.showDims = show;
    viewer.render();
  };

  viewer.setDisplayMode = (mode) => {
    const next = mode === "solid" || mode === "wire" ? mode : "edges";
    viewer.displayMode = next;
    if (viewer.mesh) {
      viewer.mesh.material = next === "wire" ? viewer.wireMaterial : viewer.solidMaterial;
      viewer.mesh.castShadow = next !== "wire";
    }
    if (viewer.edges) viewer.edges.visible = next === "edges";
    viewer.render();
  };

  viewer.buildGrid = () => {
    if (viewer.grid) {
      scene.remove(viewer.grid);
      disposeObject(viewer.grid);
      viewer.grid = null;
    }
    if (!viewer.section) return;
    const measure = maxMeasure(viewer.section);
    const cellCm = gridCellCm(measure);
    const cells = Math.ceil(Math.max(measure * 1.1, cellCm * 4) / cellCm);
    const segments = gridSegments({ cellCm, cells, scale: viewer.scale });
    const color = new THREE.Color(viewer.theme.grid);
    const y = viewer.floorY - 0.03;
    const positions = new Float32Array(segments.length * 6);
    const colors = new Float32Array(segments.length * 8);
    segments.forEach(({ from, to, alpha, major }, index) => {
      positions.set([from[0], y, from[1], to[0], y, to[1]], index * 6);
      const strength = major ? 1 : 0.62;
      colors.set([color.r, color.g, color.b, alpha[0] * strength, color.r, color.g, color.b, alpha[1] * strength], index * 8);
    });
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 4));
    const grid = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false,
    }));
    grid.renderOrder = -1;
    scene.add(grid);
    viewer.grid = grid;
  };

  viewer.buildFloor = () => {
    if (viewer.floor) {
      scene.remove(viewer.floor);
      disposeObject(viewer.floor);
    }
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(SIZE * 5, SIZE * 5),
      new THREE.ShadowMaterial({ opacity: viewer.theme.shadow, depthWrite: false }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = viewer.floorY - 0.05;
    floor.receiveShadow = true;
    floor.renderOrder = -2;
    scene.add(floor);
    viewer.floor = floor;
  };

  viewer.placeLight = () => {
    const reach = viewer.radius * 1.25;
    sun.position.copy(new THREE.Vector3(...SUN_DIRECTION).normalize().multiplyScalar(viewer.radius * 3));
    const shadowCamera = sun.shadow.camera;
    shadowCamera.left = -reach;
    shadowCamera.right = reach;
    shadowCamera.top = reach;
    shadowCamera.bottom = -reach;
    shadowCamera.near = viewer.radius * 0.5;
    shadowCamera.far = viewer.radius * 6;
    shadowCamera.updateProjectionMatrix();
    sun.shadow.normalBias = viewer.radius * 0.004;
  };

  viewer.applyTheme = () => {
    viewer.theme = readTheme(slot);
    viewer.solidMaterial?.color.set(viewer.theme.concrete);
    viewer.wireMaterial?.color.set(viewer.theme.dim);
    viewer.edges?.material.color.set(viewer.theme.edge);
    viewer.dims.forEach(({ line }) => line.material.color.set(viewer.theme.dim));
    viewer.buildGrid(); // a opacidade da sombra é refeita no render
    viewer.render();
  };

  viewer.setSection = (section) => {
    if (viewer.mesh) {
      scene.remove(viewer.mesh);
      viewer.mesh.geometry?.dispose();
      viewer.mesh = null;
    }
    if (viewer.solidMaterial) {
      viewer.solidMaterial.dispose();
      viewer.solidMaterial = null;
    }
    if (viewer.edges) {
      scene.remove(viewer.edges);
      disposeObject(viewer.edges);
      viewer.edges = null;
    }
    const built = pieceGeometry(THREE, section);
    Object.assign(viewer, {
      section, corners: built.corners, halfWidth: built.halfWidth, box: built.box, scale: built.scale,
      radius: built.solid.boundingSphere.radius, floorY: built.box.min.y,
    });
    viewer.solidMaterial = new THREE.MeshStandardMaterial({
      color: viewer.theme.concrete, map: viewer.maps.tone, bumpMap: viewer.maps.relief, bumpScale: 1.2, roughness: 0.92, metalness: 0,
    });
    viewer.mesh = new THREE.Mesh(built.solid, viewer.solidMaterial);
    viewer.mesh.castShadow = true;
    viewer.mesh.receiveShadow = true;
    viewer.edges = new THREE.LineSegments(built.edges, new THREE.LineBasicMaterial({
      color: viewer.theme.edge, transparent: true, opacity: EDGE_OPACITY,
    }));
    scene.add(viewer.mesh, viewer.edges);
    viewer.setDisplayMode(viewer.displayMode);
    viewer.placeLight();
    viewer.buildFloor();
    viewer.buildGrid();
    viewer.resetView("perspective");
  };

  // Ao girar, as cotas mudam de lado e de afastamento para continuar legíveis.
  viewer.onChange = () => {
    const direction = viewDir.copy(camera.position).sub(controls.target).toArray();
    const modes = dimensionModes(direction);
    if (viewer.dimModes && !sameDimensionModes(modes, viewer.dimModes)) viewer.layoutDims(modes, direction);
    viewer.render();
  };
  viewer.onStart = () => {
    viewer.view = null;
    viewer.onUserMove?.();
  };
  controls.addEventListener("change", viewer.onChange);
  controls.addEventListener("start", viewer.onStart);
  viewer.resizeObserver = new ResizeObserver(viewer.resize);
  viewer.resizeObserver.observe(stage);
  return viewer;
}

function buildMarkup(slot) {
  const views = VIEW_BUTTONS.map(([key, text]) =>
    `<button class="icon-btn" type="button" data-view="${key}" aria-pressed="${key === "perspective"}">${text}</button>`).join("");
  const modes = MODE_BUTTONS.map(([key, text]) =>
    `<button class="icon-btn" type="button" data-mode="${key}" aria-pressed="${key === "edges"}">${text}</button>`).join("");
  slot.innerHTML = `<div class="piece3d"><div class="piece3d-stage" role="img"></div><p class="piece3d-caption"></p><p class="piece3d-note"></p><div class="piece3d-actions" role="group" aria-label="Controles da peça 3D"><div class="piece3d-group" role="group" aria-label="Vistas da peça">${views}<button class="icon-btn" type="button" data-reset-view>Resetar</button></div><div class="piece3d-group" role="group" aria-label="Modo de exibição">${modes}<button class="icon-btn piece3d-toggle" type="button" data-piece3d-dims aria-pressed="true">Cotas</button></div></div></div>`;
  const root = slot.querySelector(".piece3d");
  return {
    root,
    stage: root.querySelector(".piece3d-stage"),
    caption: root.querySelector(".piece3d-caption"),
    note: root.querySelector(".piece3d-note"),
    actions: root.querySelector(".piece3d-actions"),
    resetViewBtn: root.querySelector("[data-reset-view]"),
    dimsToggle: root.querySelector("[data-piece3d-dims]"),
  };
}

function markView(state, key) {
  state.view = key;
  state.actions.querySelectorAll("[data-view]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.view === key));
  });
}

function markMode(state, mode) {
  state.displayMode = mode;
  state.actions.querySelectorAll("[data-mode]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.mode === mode));
  });
}

function updateNote(state) {
  const { section, viewer, failed, note, actions } = state;
  const parts = [];
  if (viewer) {
    parts.push("Arraste para girar · role ou use dois dedos para aproximar.");
    parts.push(`Quadriculado de ${gridCellCm(maxMeasure(section))} cm.`);
  } else if (failed) {
    parts.push("Vista isométrica: o 3D não está disponível neste aparelho.");
  }
  if (section.sideOutline) {
    parts.push(`Braço com a seção da forma fixa. O corte de prumo a ${ARM_PLUMB_CUT_DEG}° e os furos da ligação na cumeeira são ilustrativos: confirme no projeto PRELUX.`);
  } else if (section.approximate) {
    parts.push("Seção especial: o desenho usa o contorno externo; a área de concreto vem do projeto.");
  }
  if (!viewer && failed && state.poster?.querySelector("[data-shortened]")) {
    parts.push("Comprimento encurtado no desenho; as cotas mostram o valor real.");
  }
  note.textContent = parts.join(" ");
  actions.hidden = !viewer;
}

async function activate3d(slot, state) {
  state.loading = true;
  const token = state.token;
  try {
    const libs = await loadThree();
    if (token !== state.token || !slot.isConnected || !slot.contains(state.root)) return;
    disposeDetached();
    const viewer = createViewer(slot, state.stage, libs);
    viewer.showDims = state.showDims;
    viewer.displayMode = state.displayMode;
    viewer.onUserMove = () => markView(state, null);
    state.viewer = viewer;
    liveViewers.add(viewer);
    ensureThemeListener();
    state.poster?.remove();
    state.poster = null;
    state.stage.append(viewer.canvas, viewer.labelLayer);
    viewer.resize();
    viewer.setSection(state.section);
    markView(state, "perspective");
    markMode(state, viewer.displayMode);
  } catch (error) {
    if (token === state.token) state.failed = true;
  } finally {
    if (token === state.token) state.loading = false;
  }
  if (token === state.token) updateNote(state);
}

export function showPiecePreview(slot, piece, { label = "" } = {}) {
  if (!slot) return;
  const section = piece ? pieceSection(piece) : null;
  let state = states.get(slot);

  if (!section) {
    disposePiecePreview(slot);
    states.delete(slot);
    slot.innerHTML = '<p class="piece3d-empty">Informe o tipo e as medidas para ver a peça em 3D.</p>';
    return;
  }

  if (!state || !slot.contains(state.root)) {
    if (state) disposePiecePreview(slot);
    state = {
      token: 0, viewer: null, failed: false, loading: false, poster: null, view: "perspective", displayMode: "edges", showDims: true,
      ...buildMarkup(slot),
    };
    states.set(slot, state);
  }
  state.section = section;
  const dims = sectionDimensionText(section);
  const title = `Peça em 3D: ${label ? `${label} · ` : ""}${dims}`;
  state.stage.setAttribute("aria-label", title);
  state.caption.textContent = dims;
  state.actions.querySelectorAll("[data-view]").forEach((button) => {
    button.onclick = () => {
      if (!state.viewer) return;
      state.viewer.resetView(button.dataset.view);
      markView(state, button.dataset.view);
    };
  });
  if (state.resetViewBtn) {
    state.resetViewBtn.onclick = () => {
      if (!state.viewer) return;
      state.viewer.resetView("perspective");
      markView(state, "perspective");
    };
  }
  state.actions.querySelectorAll("[data-mode]").forEach((button) => {
    button.onclick = () => {
      const mode = button.dataset.mode;
      markMode(state, mode);
      state.viewer?.setDisplayMode(mode);
    };
  });
  state.dimsToggle.onclick = () => {
    state.showDims = !state.showDims;
    state.dimsToggle.setAttribute("aria-pressed", String(state.showDims));
    state.viewer?.setShowDims(state.showDims);
  };

  if (state.viewer) {
    state.viewer.setSection(section);
    markView(state, "perspective");
  } else {
    if (!state.poster) {
      state.poster = document.createElement("div");
      state.poster.className = "piece3d-poster";
      state.poster.setAttribute("aria-hidden", "true");
      state.poster.style.cssText = "width:100%;height:100%";
      state.stage.appendChild(state.poster);
    }
    state.poster.innerHTML = sectionIsoSvg(section, { title });
    if (!state.failed && !state.loading) activate3d(slot, state);
  }
  updateNote(state);
}

let openModal = null;

function closeModal() {
  if (!openModal) return;
  const { element, slot, returnFocus, onKey } = openModal;
  openModal = null;
  document.removeEventListener("keydown", onKey, true);
  disposePiecePreview(slot);
  element.remove();
  if (returnFocus && returnFocus.isConnected && typeof returnFocus.focus === "function") returnFocus.focus();
}

export function openPiece3dModal(piece, { title = "Peça", subtitle = "", returnFocus = null } = {}) {
  closeModal();
  const titleId = `piece3d-title-${Date.now()}`;
  const element = document.createElement("div");
  element.className = "modal-backdrop piece3d-modal";
  element.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="${titleId}"><div class="modal-head"><div><h3 id="${titleId}">${escapeXml(title)}</h3>${subtitle ? `<p>${escapeXml(subtitle)}</p>` : ""}</div><button class="close-btn" type="button" aria-label="Fechar">×</button></div><div class="piece3d-modal-body"><div class="piece3d-slot"></div></div></div>`;
  document.body.appendChild(element);
  const slot = element.querySelector(".piece3d-slot");
  const closeBtn = element.querySelector(".close-btn");

  const onKey = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeModal();
    } else if (event.key === "Tab") {
      const items = [...element.querySelectorAll("button:not([hidden]):not([disabled])")].filter((el) => el.offsetParent !== null);
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (!element.contains(document.activeElement)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  };
  openModal = { element, slot, returnFocus, onKey };
  document.addEventListener("keydown", onKey, true);
  closeBtn.addEventListener("click", closeModal);
  {
    let downOnBackdrop = false;
    let upOnBackdrop = false;
    element.addEventListener("pointerdown", (event) => {
      downOnBackdrop = event.target === element;
      upOnBackdrop = false;
    });
    element.addEventListener("pointerup", (event) => {
      upOnBackdrop = event.target === element;
    });
    element.addEventListener("click", (event) => {
      const shouldClose = downOnBackdrop && upOnBackdrop && event.target === element;
      downOnBackdrop = false;
      upOnBackdrop = false;
      if (shouldClose) closeModal();
    });
  }
  showPiecePreview(slot, piece, { label: title });
  closeBtn.focus();
}
