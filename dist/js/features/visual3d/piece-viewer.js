/* Prévia 3D da peça (three.js carregado sob demanda) com alternativa em SVG.
 * O renderizador só desenha quando algo muda: não há laço de animação.
 */
import { pieceSection, sectionDimensionText } from "./section.js";
import { sectionIsoSvg, escapeXml } from "./iso-svg.js";

const SIZE = 100; // maior dimensão da peça, em unidades da cena
const FOV = 35;
const VIEW_DIR = [1, 0.75, 1.25];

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

function cssVar(element, name, fallback) {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return value || fallback;
}

function readTheme(slot) {
  return {
    concrete: cssVar(slot, "--piece3d-concrete", "#b9c0c7"),
    edge: cssVar(slot, "--piece3d-edge", "#3f566a"),
    grid: cssVar(slot, "--piece3d-grid", "#c3cdd6"),
  };
}

function disposeObject(object) {
  if (!object) return;
  object.geometry?.dispose();
  const materials = Array.isArray(object.material) ? object.material : [object.material];
  materials.forEach((material) => (material?.bumpMap?.dispose(), material?.dispose()));
}

function disposeViewer(viewer) {
  if (!viewer || viewer.disposed) return;
  viewer.disposed = true;
  liveViewers.delete(viewer);
  viewer.resizeObserver.disconnect();
  viewer.controls.removeEventListener("change", viewer.render);
  viewer.controls.dispose();
  [viewer.mesh, viewer.edges, viewer.grid].forEach((object) => {
    if (object) {
      viewer.scene.remove(object);
      disposeObject(object);
    }
  });
  viewer.renderer.dispose();
  viewer.renderer.forceContextLoss();
  viewer.canvas.remove();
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
  liveViewers.forEach((viewer) => {
    if (viewer.slot.isConnected) viewer.applyTheme();
  });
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
  disposeViewer(state.viewer);
  state.viewer = null;
}

function createViewer(slot, stage, { THREE, OrbitControls }) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96a3, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(60, 120, 80);
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0xdceaff, 1.2);
  fill.position.set(-80, 40, -60);
  scene.add(fill);

  const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 5000);
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = false;

  const viewer = {
    slot, stage, THREE, renderer, canvas, scene, camera, controls,
    mesh: null, edges: null, grid: null, radius: SIZE, disposed: false, theme: readTheme(slot),
  };

  viewer.render = () => {
    if (!viewer.disposed) renderer.render(scene, camera);
  };

  viewer.resize = () => {
    const width = stage.clientWidth;
    const height = stage.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    viewer.render();
  };

  viewer.fitDistance = () => {
    const aspect = camera.aspect || 1;
    const half = (FOV * Math.PI) / 360;
    const fitV = viewer.radius / Math.sin(half);
    const fitH = viewer.radius / Math.sin(Math.atan(Math.tan(half) * Math.min(aspect, 1)));
    return Math.max(fitV, fitH) * 1.05;
  };

  viewer.resetView = (direction = VIEW_DIR) => {
    const distance = viewer.fitDistance();
    const dir = new THREE.Vector3(...direction).normalize();
    controls.target.set(0, 0, 0);
    camera.position.copy(dir.multiplyScalar(distance));
    controls.minDistance = viewer.radius * 1.2;
    controls.maxDistance = distance * 3;
    camera.lookAt(0, 0, 0);
    controls.update();
    viewer.render();
  };

  viewer.buildGrid = () => {
    if (viewer.grid) {
      scene.remove(viewer.grid);
      disposeObject(viewer.grid);
    }
    const color = new THREE.Color(viewer.theme.grid);
    const grid = new THREE.GridHelper(SIZE * 2.4, 24, color, color);
    grid.material.transparent = true;
    grid.material.opacity = 0.7;
    grid.position.y = viewer.floorY ?? -SIZE / 2;
    scene.add(grid);
    viewer.grid = grid;
  };

  viewer.applyTheme = () => {
    viewer.theme = readTheme(slot);
    viewer.mesh?.material.color.set(viewer.theme.concrete);
    viewer.edges?.material.color.set(viewer.theme.edge);
    viewer.buildGrid();
    viewer.render();
  };

  viewer.setSection = (section) => {
    [viewer.mesh, viewer.edges].forEach((object) => {
      if (object) {
        scene.remove(object);
        disposeObject(object);
      }
    });
    const shape = new THREE.Shape();
    (section.sideOutline || section.outline).forEach(([u, v], index) => (index ? shape.lineTo(u, v) : shape.moveTo(u, v)));
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth: section.sideOutline ? section.width : section.length, bevelEnabled: false, curveSegments: 4, steps: 1,
    });
    geometry.center();
    if (!section.sideOutline) geometry.rotateY(Math.PI / 2); // comprimento ao longo de X
    const scale = SIZE / Math.max(section.length, section.width, section.height, 1);
    geometry.scale(scale, scale, scale);
    geometry.computeBoundingSphere();
    geometry.computeBoundingBox();
    viewer.radius = geometry.boundingSphere.radius;
    viewer.floorY = geometry.boundingBox.min.y - 0.5;

    const pixels = new Uint8Array(128 * 128 * 4);
    let seed = 1729;
    for (let i = 0; i < pixels.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      pixels[i] = pixels[i+1] = pixels[i+2] = 160 + seed % 70;
      pixels[i+3] = 255;
    }
    const relief = new THREE.DataTexture(pixels, 128, 128);
    relief.wrapS = relief.wrapT = THREE.RepeatWrapping;
    relief.repeat.set(0.12, 0.12);
    relief.magFilter = THREE.LinearFilter;
    relief.needsUpdate = true;
    viewer.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshStandardMaterial({ color: viewer.theme.concrete, roughness: 0.93, metalness: 0, bumpMap: relief, bumpScale: 0.08 }),
    );
    viewer.edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry, 20),
      new THREE.LineBasicMaterial({ color: viewer.theme.edge }),
    );
    scene.add(viewer.mesh, viewer.edges);
    viewer.buildGrid();
    viewer.resetView();
  };

  controls.addEventListener("change", viewer.render);
  viewer.resizeObserver = new ResizeObserver(viewer.resize);
  viewer.resizeObserver.observe(stage);
  return viewer;
}

function buildMarkup(slot) {
  slot.innerHTML = `<div class="piece3d"><div class="piece3d-stage" role="img"></div><p class="piece3d-caption"></p><p class="piece3d-note"></p><div class="piece3d-actions"><button class="icon-btn" type="button" data-piece3d-reset>Perspectiva</button><button class="icon-btn" type="button" data-view="top">Superior</button><button class="icon-btn" type="button" data-view="side">Lateral</button><button class="icon-btn" type="button" data-view="section">Se??o</button></div></div>`;
  const root = slot.querySelector(".piece3d");
  return {
    root,
    stage: root.querySelector(".piece3d-stage"),
    caption: root.querySelector(".piece3d-caption"),
    note: root.querySelector(".piece3d-note"),
    actions: root.querySelector(".piece3d-actions"),
    reset: root.querySelector("[data-piece3d-reset]"),
  };
}

function updateNote(state) {
  const { section, viewer, failed, note, actions } = state;
  const parts = [];
  if (viewer) parts.push("Arraste para girar · role ou use dois dedos para aproximar.");
  else if (failed) parts.push("Vista isométrica: o 3D não está disponível neste aparelho.");
  if (section.sideOutline) parts.push("Bra\u00e7o ilustrativo: apoio e perfil de altura vari\u00e1vel aproximados. Confirmar geometria no projeto PRELUX; n\u00e3o usar para fabrica\u00e7\u00e3o.");
  else if (section.approximate) parts.push("Seção especial: o desenho usa o contorno externo; a área de concreto vem do projeto.");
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
    if (token !== state.token || !slot.isConnected) return;
    disposeDetached();
    const viewer = createViewer(slot, state.stage, libs);
    state.viewer = viewer;
    liveViewers.add(viewer);
    ensureThemeListener();
    state.poster?.remove();
    state.poster = null;
    state.stage.appendChild(viewer.canvas);
    viewer.resize();
    viewer.setSection(state.section);
  } catch (error) {
    if (token === state.token) state.failed = true;
  } finally {
    state.loading = false;
  }
  if (token === state.token) updateNote(state);
}

export function showPiecePreview(slot, piece, { label = "" } = {}) {
  if (!slot) return;
  const section = pieceSection(piece);
  let state = states.get(slot);

  if (!section) {
    disposePiecePreview(slot);
    states.delete(slot);
    slot.innerHTML = '<p class="piece3d-empty">Informe o tipo e as medidas para ver a peça em 3D.</p>';
    return;
  }

  if (!state || !slot.contains(state.root)) {
    if (state) disposeViewer(state.viewer);
    state = { token: 0, viewer: null, failed: false, loading: false, poster: null, ...buildMarkup(slot) };
    states.set(slot, state);
  }
  state.section = section;
  const dims = sectionDimensionText(section);
  const title = `Peça em 3D: ${label ? `${label} · ` : ""}${dims}`;
  state.stage.setAttribute("aria-label", title);
  state.caption.textContent = dims;
  state.reset.onclick = () => state.viewer?.resetView();
  state.actions.querySelectorAll('[data-view]').forEach(button => {
    button.onclick = () => state.viewer?.resetView({top:[0,1,0.001],side:[0,0,1],section:[1,0,0]}[button.dataset.view]);
  });

  if (state.viewer) {
    state.viewer.setSection(section);
  } else {
    if (!state.poster) {
      state.poster = document.createElement("div");
      state.poster.className = "piece3d-poster";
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
      const items = [...element.querySelectorAll("button:not([hidden])")].filter((el) => el.offsetParent !== null);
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
  element.addEventListener("click", (event) => {
    if (event.target === element) closeModal();
  });
  showPiecePreview(slot, piece, { label: title });
  closeBtn.focus();
}
