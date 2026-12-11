/* Catálogo 3D interativo de peças pré-moldadas PRELUX (escala real 1:1).
 * 1 unidade da cena = 1 metro (cm / 100). Reutiliza section.js e scene-math.js
 * com Three.js r187 local (vendor/three) e descarte completo de recursos GPU.
 */
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { pieceSection, sectionDimensionText, ARM_PLUMB_CUT_DEG } from "./section.js";
import { chamferPolygon, concreteTexture } from "./scene-math.js";

const CM_TO_M = 0.01;
const TEXTURE_TILE_CM = 80;
const EDGE_THRESHOLD_DEG = 22;

const VIEWS = {
  iso: new THREE.Vector3(1.18, 0.82, 1.28).normalize(),
  front: new THREE.Vector3(0, 0.04, 1).normalize(),
  side: new THREE.Vector3(1, 0.04, 0).normalize(),
  top: new THREE.Vector3(0, 1, 0.002).normalize(),
};

const ARM_WARNING =
  `Forma fixa com seção constante. Cortes de prumo (${ARM_PLUMB_CUT_DEG}°) e furos da chapa de cumeeira são ilustrativos (padrão pórtico ORSE/CEHOP ES00065) até o detalhamento executivo da PRELUX.`;

const CUSTOM_CHANNEL_WARNING =
  "A calha personalizada não possui contorno geométrico detalhado no cadastro: o modelo exibe o envelope externo aproximado (área líquida de referência: 900 cm²).";

const COMPARATIVE_IDS = ["pilar", "viga", "braco-25x35", "placa", "calha-u", "calha-semi"];

const CATALOG = [
  {
    id: "pilar",
    group: "Estruturais",
    name: "Pilar",
    shortDims: "30 × 30 × 300 cm",
    upright: true,
    piece: { kind: "pilar", x: 30, y: 300, z: 30 },
    hint: "Elemento vertical de seção quadrada com cantos chanfrados de fôrma.",
  },
  {
    id: "viga",
    group: "Estruturais",
    name: "Viga",
    shortDims: "20 × 50 × 400 cm",
    piece: { kind: "viga", x: 20, y: 400, z: 50 },
    hint: "Viga pré-moldada retangular de 4,00 m com arestas chanfradas.",
  },
  {
    id: "braco-25x35",
    group: "Braços",
    name: "Braço 25×35",
    shortDims: "25 × 35 × 350 cm",
    badge: "Ilustr.",
    piece: { kind: "braco", x: 25, y: 350, z: 35 },
    hint: "Braço de cobertura em fôrma fixa 25×35 com furação de cumeeira.",
    warning: ARM_WARNING,
  },
  {
    id: "braco-25x52",
    group: "Braços",
    name: "Braço 25×52",
    shortDims: "25 × 52 × 500 cm",
    badge: "Ilustr.",
    piece: { kind: "braco", x: 25, y: 500, z: 52 },
    hint: "Braço intermediário em fôrma fixa 25×52 para vãos médios.",
    warning: ARM_WARNING,
  },
  {
    id: "braco-30x60",
    group: "Braços",
    name: "Braço 30×60",
    shortDims: "30 × 60 × 600 cm",
    badge: "Ilustr.",
    piece: { kind: "braco", x: 30, y: 600, z: 60 },
    hint: "Braço robusto em fôrma fixa 30×60 para grandes vãos de cobertura.",
    warning: ARM_WARNING,
  },
  {
    id: "placa",
    group: "Placas",
    name: "Placa",
    shortDims: "100 × 200 × 12 cm",
    piece: { kind: "placa", x: 100, y: 200, z: 12 },
    hint: "Placa pré-moldada de fechamento apresentada na posição de bancada.",
  },
  {
    id: "calha-u",
    group: "Calhas",
    name: "Calha U retangular",
    shortDims: "60 × 40 × 200 cm",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "u_retangular",
        lengthCm: 200,
        outerTopWidthCm: 60,
        outerHeightCm: 40,
        innerTopWidthCm: 46,
        innerHeightCm: 32,
      },
    },
    hint: "Calha de drenagem em perfil U retangular (parede 7 cm, fundo 8 cm).",
  },
  {
    id: "calha-trap",
    group: "Calhas",
    name: "Calha trapezoidal",
    shortDims: "60/40 × 35 × 200 cm",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "trapezoidal",
        lengthCm: 200,
        outerTopWidthCm: 60,
        outerBottomWidthCm: 40,
        outerHeightCm: 35,
        innerTopWidthCm: 46,
        innerBottomWidthCm: 30,
        innerHeightCm: 27,
      },
    },
    hint: "Calha de paredes inclinadas (topo 60 cm, base externa 40 cm).",
    widthLabel: "60 / 40 cm",
  },
  {
    id: "calha-v",
    group: "Calhas",
    name: "Calha em V",
    shortDims: "60 × 30 × 200 cm",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "v",
        lengthCm: 200,
        outerTopWidthCm: 60,
        outerHeightCm: 30,
        innerTopWidthCm: 44,
        innerHeightCm: 22,
      },
    },
    hint: "Calha triangular em V para escoamento concentrado em baixa lâmina.",
  },
  {
    id: "calha-semi",
    group: "Calhas",
    name: "Calha semicircular",
    shortDims: "60 × 30 × 200 cm",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "semicircular",
        lengthCm: 200,
        outerRadiusCm: 30,
        innerRadiusCm: 23,
      },
    },
    hint: "Meia-cana semicircular (raio externo 30 cm, raio interno 23 cm).",
  },
  {
    id: "calha-elip",
    group: "Calhas",
    name: "Calha semielíptica",
    shortDims: "60 × 30 × 200 cm",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "semieliptica",
        lengthCm: 200,
        outerTopWidthCm: 60,
        outerHeightCm: 30,
        innerTopWidthCm: 48,
        innerHeightCm: 20,
      },
    },
    hint: "Perfil semielíptico com fundo reforçado (vão interno 48 × 20 cm).",
  },
  {
    id: "calha-pers",
    group: "Calhas",
    name: "Calha personalizada",
    shortDims: "60 × 35 × 200 cm",
    badge: "Aprox.",
    piece: {
      kind: "calha",
      channelGeometry: {
        profile: "personalizada",
        lengthCm: 200,
        outerTopWidthCm: 60,
        outerHeightCm: 35,
        netAreaCm2: 900,
      },
    },
    hint: "Envelope externo de calha especial cadastrada por área líquida (900 cm²).",
    warning: CUSTOM_CHANNEL_WARNING,
  },
  {
    id: "todas",
    group: "Comparativo",
    name: "Todas em escala",
    shortDims: "6 peças lado a lado · 1:1",
    badge: "1:1",
    badgeClass: "is-scale",
    comparative: true,
    specOverride: "Pilar · Viga · Braço 25×35 · Placa · Calha U · Calha semicircular",
    hint: "Comparação direta em proporção métrica real (1 unidade = 1 metro) para avaliar porte, altura e volume entre famílias.",
    warning: `O Braço 25×35 exibido no comparativo mantém o corte ilustrativo de ${ARM_PLUMB_CUT_DEG}° e os furos de cumeeira de referência.`,
  },
];

const CATALOG_BY_ID = new Map(CATALOG.map((item) => [item.id, item]));

function formatCm(value) {
  const rounded = Math.round(value * 10) / 10;
  return `${String(rounded).replace(".", ",")} cm`;
}

function createConcreteMaps() {
  const { size, tone, relief } = concreteTexture(256, 1729);
  const toRgba = (channel) => {
    const data = new Uint8Array(size * size * 4);
    for (let i = 0; i < channel.length; i += 1) {
      const value = channel[i];
      const offset = i * 4;
      data[offset] = value;
      data[offset + 1] = value;
      data[offset + 2] = value;
      data[offset + 3] = 255;
    }
    return data;
  };

  const makeTexture = (rgba, colorSpace) => {
    const texture = new THREE.DataTexture(rgba, size, size);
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

  return {
    tone: makeTexture(toRgba(tone), THREE.SRGBColorSpace),
    relief: makeTexture(toRgba(relief), null),
  };
}

function makeShape(points, holes = []) {
  const shape = new THREE.Shape();
  points.forEach(([u, v], index) => {
    if (index === 0) shape.moveTo(u, v);
    else shape.lineTo(u, v);
  });
  shape.closePath();
  holes.forEach(({ u, v, r }) => {
    const hole = new THREE.Path();
    hole.absarc(u, v, r, 0, Math.PI * 2, true);
    shape.holes.push(hole);
  });
  return shape;
}

/**
 * Constrói sólido 1:1 (metros) + arestas ideais a partir de pieceSection(...).
 * A base inferior fica exatamente em y = 0, centrada em X e Z.
 */
function buildSectionMeshGroup(section, concreteMaps, { upright = false } = {}) {
  const side = Boolean(section.sideOutline);
  const profile = side ? section.sideOutline : section.outline;
  const holes = side ? section.holes || [] : [];
  const depth = side ? section.width : section.length;
  const chamfer = section.chamfer > 0 ? section.chamfer : 0;
  const maxBevel = Math.max(0, (depth - 0.02) / 2);
  const bevel = Math.min(holes.length ? Math.min(chamfer, 0.5) : chamfer, maxBevel);

  const solidProfile = chamfer > 0 ? chamferPolygon(profile, chamfer) : profile;
  const solidGeo = new THREE.ExtrudeGeometry(makeShape(solidProfile, holes), {
    depth: Math.max(depth - 2 * bevel, 0.01),
    steps: 1,
    curveSegments: 24,
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelOffset: -bevel,
    bevelSegments: 1,
  });
  if (bevel > 0) solidGeo.translate(0, 0, bevel);

  const idealGeo = new THREE.ExtrudeGeometry(makeShape(profile, holes), {
    depth,
    steps: 1,
    curveSegments: 24,
    bevelEnabled: false,
  });

  idealGeo.computeBoundingBox();
  const center = idealGeo.boundingBox.getCenter(new THREE.Vector3());

  [solidGeo, idealGeo].forEach((geo) => {
    geo.translate(-center.x, -center.y, -center.z);
    if (upright) {
      geo.rotateX(-Math.PI / 2);
    } else if (!side) {
      geo.rotateY(Math.PI / 2);
    }
    geo.scale(CM_TO_M, CM_TO_M, CM_TO_M);
    geo.computeBoundingBox();
  });

  const minY = idealGeo.boundingBox.min.y;
  solidGeo.translate(0, -minY, 0);
  idealGeo.translate(0, -minY, 0);
  solidGeo.computeBoundingBox();
  solidGeo.computeBoundingSphere();
  idealGeo.computeBoundingBox();

  const box = idealGeo.boundingBox.clone();
  const edgesGeo = new THREE.EdgesGeometry(idealGeo, EDGE_THRESHOLD_DEG);
  idealGeo.dispose();

  const solidMat = new THREE.MeshStandardMaterial({
    color: 0xd1d7de,
    map: concreteMaps.tone,
    bumpMap: concreteMaps.relief,
    bumpScale: 0.004,
    roughness: 0.88,
    metalness: 0.04,
  });

  const mesh = new THREE.Mesh(solidGeo, solidMat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.role = "solid";

  const edgeMat = new THREE.LineBasicMaterial({
    color: 0x334155,
    transparent: true,
    opacity: 0.72,
  });

  const edges = new THREE.LineSegments(edgesGeo, edgeMat);
  edges.userData.role = "edges";

  const group = new THREE.Group();
  group.add(mesh, edges);
  return { group, box, section };
}

/**
 * Cria um sprite 3D nítido em HiDPI para rótulos de cota e identificação.
 */
function createLabelSprite(text, options = {}) {
  const {
    fontSize = 34,
    textColor = "#f1f5f9",
    bgColor = "rgba(15, 23, 42, 0.9)",
    borderColor = "rgba(56, 189, 248, 0.55)",
    worldHeight = 0.16,
    padX = 24,
    padY = 14,
  } = options;

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const font = `600 ${fontSize}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.font = font;
  const metrics = ctx.measureText(text);
  const textWidth = Math.ceil(metrics.width);

  const width = Math.max(64, textWidth + padX * 2);
  const height = fontSize + padY * 2;
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;

  ctx.scale(dpr, dpr);
  const radius = height / 2;

  ctx.fillStyle = bgColor;
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(radius, 1.5);
  ctx.lineTo(width - radius, 1.5);
  ctx.quadraticCurveTo(width - 1.5, 1.5, width - 1.5, radius);
  ctx.quadraticCurveTo(width - 1.5, height - 1.5, width - radius, height - 1.5);
  ctx.lineTo(radius, height - 1.5);
  ctx.quadraticCurveTo(1.5, height - 1.5, 1.5, radius);
  ctx.quadraticCurveTo(1.5, 1.5, radius, 1.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.font = font;
  ctx.fillStyle = textColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, width / 2, height / 2 + 1);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;

  const material = new THREE.SpriteMaterial({
    map: texture,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });

  const sprite = new THREE.Sprite(material);
  sprite.renderOrder = 20;
  sprite.scale.set(worldHeight * (width / height), worldHeight, 1);
  return sprite;
}

/**
 * Linha de cota técnica em 3D: linhas de chamada, traço principal, marcações
 * inclinadas nas pontas e sprite central com a medida em cm.
 */
function createDimensionLine(start, end, labelText, offsetVec, options = {}) {
  const {
    color = 0x38bdf8,
    worldHeight = 0.16,
    tickSize = 0.04,
  } = options;

  const group = new THREE.Group();
  const offsetDir = offsetVec.lengthSq() > 1e-9 ? offsetVec.clone().normalize() : new THREE.Vector3(0, 1, 0);
  const overshoot = offsetDir.clone().multiplyScalar(tickSize * 1.15);

  const p1 = start.clone().add(offsetVec);
  const p2 = end.clone().add(offsetVec);

  const dir = p2.clone().sub(p1);
  if (dir.lengthSq() < 1e-9) return group;
  dir.normalize();

  // Traço principal + marcações diagonais nas extremidades
  const tickA = dir.clone().add(offsetDir).normalize().multiplyScalar(tickSize);
  const mainPoints = [
    p1, p2,
    p1.clone().sub(tickA), p1.clone().add(tickA),
    p2.clone().sub(tickA), p2.clone().add(tickA),
  ];
  const mainGeo = new THREE.BufferGeometry().setFromPoints(mainPoints);
  const mainMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.92 });
  group.add(new THREE.LineSegments(mainGeo, mainMat));

  // Linhas de chamada (extensão) saindo da peça até a cota
  const gapFromPiece = offsetDir.clone().multiplyScalar(Math.min(offsetVec.length() * 0.18, tickSize * 0.9));
  const witnessPoints = [
    start.clone().add(gapFromPiece), p1.clone().add(overshoot),
    end.clone().add(gapFromPiece), p2.clone().add(overshoot),
  ];
  const witnessGeo = new THREE.BufferGeometry().setFromPoints(witnessPoints);
  const witnessMat = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.45 });
  group.add(new THREE.LineSegments(witnessGeo, witnessMat));

  const sprite = createLabelSprite(labelText, { worldHeight });
  const midpoint = p1.clone().add(p2).multiplyScalar(0.5);
  sprite.position.copy(midpoint).add(offsetDir.clone().multiplyScalar(worldHeight * 0.62));
  group.add(sprite);

  return group;
}

function buildPieceDimensions(item, section, box) {
  const group = new THREE.Group();
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.5);
  const gap = Math.max(0.16, maxDim * 0.085);
  const worldHeight = Math.max(0.11, Math.min(0.28, maxDim * 0.052));
  const tickSize = Math.max(0.028, maxDim * 0.015);
  const dimOpts = { worldHeight, tickSize };

  if (item.upright) {
    // Pilar vertical: base X, base Z e altura Y
    group.add(
      createDimensionLine(
        new THREE.Vector3(box.min.x, 0.002, box.max.z),
        new THREE.Vector3(box.max.x, 0.002, box.max.z),
        formatCm(section.width),
        new THREE.Vector3(0, 0, gap),
        dimOpts,
      ),
      createDimensionLine(
        new THREE.Vector3(box.max.x, 0.002, box.min.z),
        new THREE.Vector3(box.max.x, 0.002, box.max.z),
        formatCm(section.height),
        new THREE.Vector3(gap, 0, 0),
        dimOpts,
      ),
      createDimensionLine(
        new THREE.Vector3(box.max.x, box.min.y, box.max.z),
        new THREE.Vector3(box.max.x, box.max.y, box.max.z),
        formatCm(section.length),
        new THREE.Vector3(gap, 0, 0),
        dimOpts,
      ),
    );
    return group;
  }

  // Comprimento ao longo de X (no braço, mede a base inferior real de comprimento `length`)
  const lengthStartX = box.min.x;
  const lengthEndX = section.sideOutline ? box.min.x + section.length * CM_TO_M : box.max.x;
  group.add(
    createDimensionLine(
      new THREE.Vector3(lengthStartX, 0.002, box.max.z),
      new THREE.Vector3(lengthEndX, 0.002, box.max.z),
      formatCm(section.length),
      new THREE.Vector3(0, 0, gap),
      dimOpts,
    ),
  );

  // Altura / espessura ao longo de Y
  group.add(
    createDimensionLine(
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
      formatCm(section.height),
      new THREE.Vector3(gap, 0, 0),
      dimOpts,
    ),
  );

  // Largura / base ao longo de Z
  const widthText = item.widthLabel || formatCm(section.width);
  group.add(
    createDimensionLine(
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
      widthText,
      new THREE.Vector3(0, gap * 0.9, 0),
      dimOpts,
    ),
  );

  return group;
}

function buildComparativeScene(concreteMaps) {
  const piecesGroup = new THREE.Group();
  const dimsGroup = new THREE.Group();
  const gapZ = 0.78;
  const built = [];

  for (const id of COMPARATIVE_IDS) {
    const item = CATALOG_BY_ID.get(id);
    if (!item || !item.piece) continue;
    const section = pieceSection(item.piece);
    if (!section) continue;
    const model = buildSectionMeshGroup(section, concreteMaps, { upright: Boolean(item.upright) });
    built.push({ item, ...model });
  }

  const totalZ = built.reduce((sum, entry) => sum + entry.box.getSize(new THREE.Vector3()).z, 0)
    + Math.max(0, built.length - 1) * gapZ;

  let cursorZ = -totalZ / 2;
  const sceneBox = new THREE.Box3();

  for (const entry of built) {
    const size = entry.box.getSize(new THREE.Vector3());
    const posZ = cursorZ + size.z / 2;
    entry.group.position.set(0, 0, posZ);
    piecesGroup.add(entry.group);

    const worldBox = entry.box.clone().translate(new THREE.Vector3(0, 0, posZ));
    sceneBox.union(worldBox);

    const tag = createLabelSprite(`${entry.item.name} · ${entry.item.shortDims}`, {
      worldHeight: 0.24,
      fontSize: 30,
      borderColor: "rgba(56, 189, 248, 0.45)",
    });
    tag.position.set(0, worldBox.max.y + 0.28, posZ);
    dimsGroup.add(tag);

    cursorZ += size.z + gapZ;
  }

  // Barra métrica de referência (100 cm = 1 m) na frente da composição
  const refZ = sceneBox.max.z + 0.45;
  dimsGroup.add(
    createDimensionLine(
      new THREE.Vector3(-0.5, 0.002, refZ),
      new THREE.Vector3(0.5, 0.002, refZ),
      "Referência: 100 cm (1 m)",
      new THREE.Vector3(0, 0, 0.36),
      { worldHeight: 0.22, tickSize: 0.06 },
    ),
  );

  return { piecesGroup, dimsGroup, box: sceneBox };
}

function createFloorGrid() {
  const group = new THREE.Group();

  const minorGrid = new THREE.GridHelper(24, 96, 0x1e293b, 0x162032);
  minorGrid.position.y = 0.0005;
  minorGrid.material.transparent = true;
  minorGrid.material.opacity = 0.6;
  group.add(minorGrid);

  const majorGrid = new THREE.GridHelper(24, 24, 0x334155, 0x263449);
  majorGrid.position.y = 0.001;
  majorGrid.material.transparent = true;
  majorGrid.material.opacity = 0.78;
  group.add(majorGrid);

  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(36, 36),
    new THREE.ShadowMaterial({ opacity: 0.44 }),
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = -0.0005;
  shadowPlane.receiveShadow = true;
  group.add(shadowPlane);

  return group;
}

function disposeObjectTree(root, sharedTextures) {
  if (!root) return;
  root.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (!node.material) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    materials.forEach((mat) => {
      if (!mat) return;
      for (const value of Object.values(mat)) {
        if (value && value.isTexture && !sharedTextures.has(value)) {
          value.dispose();
        }
      }
      mat.dispose();
    });
  });
  while (root.children.length > 0) {
    root.remove(root.children[0]);
  }
}

function initCatalog() {
  const viewport = document.getElementById("viewport");
  const fallback = document.getElementById("webglFallback");
  const pieceListEl = document.getElementById("pieceList");
  const infoTitle = document.getElementById("infoTitle");
  const infoSpec = document.getElementById("infoSpec");
  const infoHint = document.getElementById("infoHint");
  const infoWarn = document.getElementById("infoWarn");
  const infoWarnText = document.getElementById("infoWarnText");
  const viewButtons = Array.from(document.querySelectorAll("[data-view]"));
  const modeButtons = Array.from(document.querySelectorAll("[data-mode]"));
  const btnReset = document.getElementById("btnReset");
  const btnDimensions = document.getElementById("btnDimensions");

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
  } catch (error) {
    if (fallback) fallback.hidden = false;
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.06;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  viewport.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1220);
  scene.fog = new THREE.Fog(0x0b1220, 14, 34);

  const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.05, 120);
  camera.position.set(3.5, 2.5, 4.0);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.maxPolarAngle = Math.PI / 2 - 0.015;
  controls.minDistance = 0.4;
  controls.maxDistance = 28;

  // Iluminação de estúdio com sombra PCF suave (radius = 4)
  const hemiLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 1.35);
  scene.add(hemiLight);

  const dirLight = new THREE.DirectionalLight(0xfffaf2, 2.25);
  dirLight.position.set(5, 9, 6);
  dirLight.castShadow = true;
  dirLight.shadow.mapSize.set(2048, 2048);
  dirLight.shadow.radius = 4;
  dirLight.shadow.bias = -0.0005;
  scene.add(dirLight);
  scene.add(dirLight.target);

  const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.95);
  rimLight.position.set(-6, 4.5, -5);
  scene.add(rimLight);

  const bounceLight = new THREE.DirectionalLight(0x64748b, 0.42);
  bounceLight.position.set(2, -4, 3);
  scene.add(bounceLight);

  const floorGroup = createFloorGrid();
  scene.add(floorGroup);

  const concreteMaps = createConcreteMaps();
  const sharedTextures = new Set([concreteMaps.tone, concreteMaps.relief]);

  const pieceStage = new THREE.Group();
  const dimsStage = new THREE.Group();
  scene.add(pieceStage, dimsStage);

  const state = {
    pieceId: "pilar",
    view: "iso",
    mode: "solid-edges",
    showDimensions: true,
    currentBox: new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5)),
  };

  let cameraAnim = null;
  let rafId = 0;

  controls.addEventListener("start", () => {
    cameraAnim = null;
  });

  function updateShadowFrustum(box) {
    const center = box.getCenter(new THREE.Vector3());
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const radius = Math.max(sphere.radius * 1.45, 1.2);
    dirLight.position.set(center.x + radius * 1.15, center.y + radius * 2.15, center.z + radius * 1.25);
    dirLight.target.position.copy(center);
    dirLight.shadow.camera.left = -radius;
    dirLight.shadow.camera.right = radius;
    dirLight.shadow.camera.top = radius;
    dirLight.shadow.camera.bottom = -radius;
    dirLight.shadow.camera.near = 0.2;
    dirLight.shadow.camera.far = radius * 6;
    dirLight.shadow.camera.updateProjectionMatrix();
  }

  function computeFramedPose(viewKey, box) {
    const dir = (VIEWS[viewKey] || VIEWS.iso).clone();
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());

    const forward = dir.clone().negate();
    const worldUp = Math.abs(forward.y) > 0.99 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(forward, worldUp).normalize();
    const up = new THREE.Vector3().crossVectors(right, forward).normalize();

    const corners = [
      new THREE.Vector3(box.min.x, box.min.y, box.min.z),
      new THREE.Vector3(box.min.x, box.min.y, box.max.z),
      new THREE.Vector3(box.min.x, box.max.y, box.min.z),
      new THREE.Vector3(box.min.x, box.max.y, box.max.z),
      new THREE.Vector3(box.max.x, box.min.y, box.min.z),
      new THREE.Vector3(box.max.x, box.min.y, box.max.z),
      new THREE.Vector3(box.max.x, box.max.y, box.min.z),
      new THREE.Vector3(box.max.x, box.max.y, box.max.z),
    ];

    const vFovRad = THREE.MathUtils.degToRad(camera.fov);
    const tanV = Math.tan(vFovRad / 2);
    const aspect = Math.max(0.4, camera.aspect);
    const tanH = tanV * aspect;
    const margin = window.innerWidth <= 768 ? 1.52 : 1.38;

    let distance = Math.max(size.length() * 0.9, 1.1);
    for (const corner of corners) {
      const offset = corner.clone().sub(center);
      const depth = offset.dot(dir);
      const projX = Math.abs(offset.dot(right));
      const projY = Math.abs(offset.dot(up));
      distance = Math.max(
        distance,
        depth + (margin * projX) / tanH,
        depth + (margin * projY) / tanV,
      );
    }

    // No desktop, compensa visualmente a largura da sidebar à esquerda
    const target = center.clone();
    if (window.innerWidth > 768) {
      const sidebarShift = (140 / window.innerWidth) * distance * tanH * 0.62;
      target.addScaledVector(right, -sidebarShift);
    }

    const position = target.clone().addScaledVector(dir, distance);
    return { position, target, distance };
  }

  function goToView(viewKey, animate = true) {
    state.view = viewKey;
    syncToolbarState();
    const pose = computeFramedPose(viewKey, state.currentBox);
    controls.minDistance = Math.max(0.25, pose.distance * 0.2);
    controls.maxDistance = Math.max(12, pose.distance * 4.5);

    if (!animate) {
      cameraAnim = null;
      camera.position.copy(pose.position);
      controls.target.copy(pose.target);
      controls.update();
      return;
    }

    cameraAnim = {
      startTime: performance.now(),
      duration: 420,
      fromPos: camera.position.clone(),
      toPos: pose.position,
      fromTarget: controls.target.clone(),
      toTarget: pose.target,
    };
  }

  function applyDisplayMode() {
    pieceStage.traverse((node) => {
      if (node.userData.role === "solid") {
        const mat = node.material;
        if (state.mode === "wireframe") {
          mat.wireframe = true;
          mat.transparent = true;
          mat.opacity = 0.28;
          mat.color.setHex(0x38bdf8);
          node.castShadow = false;
        } else {
          mat.wireframe = false;
          mat.transparent = false;
          mat.opacity = 1;
          mat.color.setHex(0xd1d7de);
          node.castShadow = true;
        }
        mat.needsUpdate = true;
      } else if (node.userData.role === "edges") {
        if (state.mode === "solid") {
          node.visible = false;
        } else if (state.mode === "wireframe") {
          node.visible = true;
          node.material.color.setHex(0x38bdf8);
          node.material.opacity = 0.95;
        } else {
          node.visible = true;
          node.material.color.setHex(0x334155);
          node.material.opacity = 0.72;
        }
      }
    });
  }

  function syncToolbarState() {
    viewButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.view === state.view));
    });
    modeButtons.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.mode === state.mode));
    });
    if (btnDimensions) {
      btnDimensions.setAttribute("aria-pressed", String(state.showDimensions));
    }
    const pieceBtns = pieceListEl.querySelectorAll("[data-piece-id]");
    pieceBtns.forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.pieceId === state.pieceId));
    });
  }

  function updateInfoCard(item, section) {
    infoTitle.textContent = item.name;
    infoSpec.textContent = item.specOverride || sectionDimensionText(section);
    infoHint.textContent = item.hint || "";
    if (item.warning) {
      infoWarnText.textContent = item.warning;
      infoWarn.hidden = false;
    } else {
      infoWarnText.textContent = "";
      infoWarn.hidden = true;
    }
  }

  function updateUrlParam(pieceId) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("peca", pieceId);
      window.history.replaceState(null, "", url.toString());
    } catch {
      // Ignora em contextos onde history.replaceState é restrito (ex.: file://)
    }
  }

  function selectPiece(pieceId, { animate = true, syncUrl = true } = {}) {
    const item = CATALOG_BY_ID.get(pieceId) || CATALOG[0];
    state.pieceId = item.id;

    // Descarta todas as geometrias, materiais e texturas de sprites da peça anterior
    disposeObjectTree(pieceStage, sharedTextures);
    disposeObjectTree(dimsStage, sharedTextures);

    let section = null;
    if (item.comparative) {
      const comp = buildComparativeScene(concreteMaps);
      pieceStage.add(comp.piecesGroup);
      dimsStage.add(comp.dimsGroup);
      state.currentBox = comp.box;
    } else {
      section = pieceSection(item.piece);
      if (!section) return;
      const built = buildSectionMeshGroup(section, concreteMaps, { upright: Boolean(item.upright) });
      pieceStage.add(built.group);
      dimsStage.add(buildPieceDimensions(item, section, built.box));
      state.currentBox = built.box;
    }

    dimsStage.visible = state.showDimensions;
    applyDisplayMode();
    updateShadowFrustum(state.currentBox);
    updateInfoCard(item, section);
    syncToolbarState();
    goToView(state.view, animate);

    if (syncUrl) updateUrlParam(item.id);
  }

  function renderSidebar() {
    pieceListEl.textContent = "";
    let lastGroup = null;
    const fragment = document.createDocumentFragment();

    CATALOG.forEach((item) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        const label = document.createElement("span");
        label.className = "piece-group-label";
        label.textContent = item.group;
        label.setAttribute("role", "presentation");
        fragment.appendChild(label);
      }

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "piece-btn";
      btn.dataset.pieceId = item.id;
      btn.setAttribute("aria-pressed", "false");

      const main = document.createElement("span");
      main.className = "piece-btn-main";

      const name = document.createElement("span");
      name.className = "piece-btn-name";
      name.textContent = item.name;

      const dims = document.createElement("span");
      dims.className = "piece-btn-dims";
      dims.textContent = item.shortDims;

      main.append(name, dims);
      btn.appendChild(main);

      if (item.badge) {
        const tag = document.createElement("span");
        tag.className = item.badgeClass ? `piece-btn-tag ${item.badgeClass}` : "piece-btn-tag";
        tag.textContent = item.badge;
        btn.appendChild(tag);
      }

      btn.addEventListener("click", () => {
        selectPiece(item.id, { animate: true, syncUrl: true });
      });

      fragment.appendChild(btn);
    });

    pieceListEl.appendChild(fragment);
  }

  // Eventos dos controles de vista e modo
  viewButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      goToView(btn.dataset.view, true);
    });
  });

  btnReset?.addEventListener("click", () => {
    goToView("iso", true);
  });

  modeButtons.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.mode = btn.dataset.mode;
      applyDisplayMode();
      syncToolbarState();
    });
  });

  btnDimensions?.addEventListener("click", () => {
    state.showDimensions = !state.showDimensions;
    dimsStage.visible = state.showDimensions;
    syncToolbarState();
  });

  // Navegação por teclado na lista de peças e atalhos rápidos
  pieceListEl.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const buttons = Array.from(pieceListEl.querySelectorAll("[data-piece-id]"));
    const index = buttons.indexOf(document.activeElement);
    if (index === -1) return;
    event.preventDefault();
    const nextIndex = (index + (event.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length;
    buttons[nextIndex].focus();
    selectPiece(buttons[nextIndex].dataset.pieceId, { animate: true, syncUrl: true });
  });

  window.addEventListener("keydown", (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const tag = event.target?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    const key = event.key.toLowerCase();
    if (key === "1") goToView("iso", true);
    else if (key === "2") goToView("front", true);
    else if (key === "3") goToView("side", true);
    else if (key === "4") goToView("top", true);
    else if (key === "r") goToView("iso", true);
    else if (key === "c") {
      state.showDimensions = !state.showDimensions;
      dimsStage.visible = state.showDimensions;
      syncToolbarState();
    }
  });

  window.addEventListener("resize", () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  window.addEventListener("beforeunload", () => {
    cancelAnimationFrame(rafId);
    disposeObjectTree(pieceStage, sharedTextures);
    disposeObjectTree(dimsStage, sharedTextures);
    disposeObjectTree(floorGroup, sharedTextures);
    concreteMaps.tone.dispose();
    concreteMaps.relief.dispose();
    dirLight.shadow.map?.dispose();
    controls.dispose();
    renderer.dispose();
  });

  function animate(now) {
    rafId = requestAnimationFrame(animate);
    if (cameraAnim) {
      const t = Math.min(1, (now - cameraAnim.startTime) / cameraAnim.duration);
      const ease = 1 - (1 - t) ** 3;
      camera.position.lerpVectors(cameraAnim.fromPos, cameraAnim.toPos, ease);
      controls.target.lerpVectors(cameraAnim.fromTarget, cameraAnim.toTarget, ease);
      if (t >= 1) cameraAnim = null;
    }
    controls.update();
    renderer.render(scene, camera);
  }

  renderSidebar();

  const requestedId = new URLSearchParams(window.location.search).get("peca")?.trim().toLowerCase();
  const initialId = requestedId && CATALOG_BY_ID.has(requestedId) ? requestedId : "pilar";
  selectPiece(initialId, { animate: false, syncUrl: false });

  // Garante que o botão ativo fique visível no mobile/scroll
  const activeBtn = pieceListEl.querySelector(`[data-piece-id="${initialId}"]`);
  activeBtn?.scrollIntoView({ block: "nearest", inline: "center" });

  rafId = requestAnimationFrame(animate);
}

initCatalog();
