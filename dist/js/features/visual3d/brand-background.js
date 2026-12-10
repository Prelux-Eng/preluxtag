/* Fundo 3D da marca: a logo PRELUX original, vetorizada do PNG da etiqueta
 * (assets/prelux-logo-shapes.json), extrudada em three.js atrás do conteúdo.
 *
 * Sutil e econômico: no máximo ~30 quadros por segundo, pausa com a aba oculta,
 * fica parado com prefers-reduced-motion, some na impressão e não desenha nada
 * sem WebGL, com economia de dados ou com localStorage["prelux-fundo-3d"] = "off".
 * O three.js é o mesmo da pré-visualização das peças e carrega depois do app.
 */
const SHAPES_URL = "./assets/prelux-logo-shapes.json";
const STORAGE_KEY = "prelux-fundo-3d";
const FRAME_MS = 1000 / 30;

let started = false;

function webglAvailable() {
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function disabledByUser() {
  try {
    return localStorage.getItem(STORAGE_KEY) === "off";
  } catch {
    return false;
  }
}

function cssColor(element, name, fallback) {
  const value = getComputedStyle(element).getPropertyValue(name).trim();
  return value || fallback;
}

/** Monta o fundo quando o navegador estiver livre. Chamadas repetidas são ignoradas. */
export function initializeBrandBackground({ root = document.body } = {}) {
  if (started || !root) return;
  started = true;
  if (disabledByUser() || navigator.connection?.saveData || !webglAvailable()) return;
  const run = () => { start(root).catch(() => {}); };
  if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 2500 });
  else window.setTimeout(run, 1200);
}

async function start(root) {
  const [THREE, logo] = await Promise.all([
    import("three"),
    fetch(SHAPES_URL).then((response) => {
      if (!response.ok) throw new Error("Logo vetorizada indisponível.");
      return response.json();
    }),
  ]);

  const canvas = document.createElement("canvas");
  canvas.className = "brand-bg";
  canvas.setAttribute("aria-hidden", "true");
  root.prepend(canvas);

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 1, 20000);
  const face = new THREE.MeshStandardMaterial({ roughness: 0.36, metalness: 0.28 });
  const side = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.18 });

  // Cada forma do PNG vira um prisma; a profundidade acompanha a altura da
  // forma para o texto pequeno não ficar mais grosso que as letras grandes.
  const logoGroup = new THREE.Group();
  for (const item of logo.shapes) {
    const shape = new THREE.Shape(item.outer.map(([x, y]) => new THREE.Vector2(x, -y)));
    for (const hole of item.holes) shape.holes.push(new THREE.Path(hole.map(([x, y]) => new THREE.Vector2(x, -y))));
    const ys = item.outer.map(([, y]) => y);
    const height = Math.max(...ys) - Math.min(...ys);
    const depth = Math.min(16, Math.max(4, height * 0.3));
    const geometry = new THREE.ExtrudeGeometry(shape, {
      depth,
      bevelEnabled: true,
      bevelThickness: Math.min(1.8, depth * 0.18),
      bevelSize: Math.min(0.8, height * 0.02),
      bevelSegments: 2,
      curveSegments: 1,
    });
    geometry.translate(0, 0, -depth / 2);
    logoGroup.add(new THREE.Mesh(geometry, [face, side]));
  }
  const box = new THREE.Box3().setFromObject(logoGroup);
  const center = box.getCenter(new THREE.Vector3());
  logoGroup.position.sub(center);
  const pivot = new THREE.Group();
  pivot.add(logoGroup);
  scene.add(pivot);

  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x223344, 1.4);
  const key = new THREE.DirectionalLight(0xffffff, 2.4);
  key.position.set(-320, 420, 620);
  const rim = new THREE.DirectionalLight(0x9fd0ff, 1.2);
  rim.position.set(520, -160, -300);
  scene.add(hemisphere, key, rim);

  function applyTheme() {
    face.color.set(cssColor(root, "--brand-bg-face", "#045ca7"));
    side.color.set(cssColor(root, "--brand-bg-side", "#03447c"));
    face.emissive.set(cssColor(root, "--brand-bg-glow", "#000000"));
  }

  // Centraliza a logo na área de conteúdo (sem o menu lateral) e ajusta a distância.
  const logoWidth = box.max.x - box.min.x;
  const logoHeight = box.max.y - box.min.y;
  function layout() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    renderer.setSize(width, height, false);
    const sidebar = document.querySelector(".sidebar");
    const sideWidth = sidebar && getComputedStyle(sidebar).position !== "static" && sidebar.getBoundingClientRect().height >= height * 0.9
      ? sidebar.getBoundingClientRect().width
      : 0;
    const contentWidth = Math.max(320, width - sideWidth);
    camera.aspect = width / height;
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const byWidth = (logoWidth * width) / (Math.min(0.78 * contentWidth, 1180) * 2 * tan * camera.aspect);
    const byHeight = (logoHeight * height) / (0.5 * height * 2 * tan);
    camera.position.set(0, 0, Math.max(byWidth, byHeight));
    camera.lookAt(0, 0, 0);
    // Desloca o enquadramento para o centro da área de conteúdo.
    camera.setViewOffset(width, height, -sideWidth / 2, 0, width, height);
    camera.updateProjectionMatrix();
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  window.addEventListener("pointermove", (event) => {
    pointer.tx = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (event.clientY / window.innerHeight) * 2 - 1;
  }, { passive: true });

  function pose(time) {
    if (reducedMotion.matches) {
      pivot.rotation.set(-0.12, -0.32, 0);
      pivot.position.y = 0;
      return;
    }
    pointer.x += (pointer.tx - pointer.x) * 0.04;
    pointer.y += (pointer.ty - pointer.y) * 0.04;
    pivot.rotation.y = Math.sin(time * 0.00018) * 0.42 + pointer.x * 0.12;
    pivot.rotation.x = -0.1 + Math.sin(time * 0.00013) * 0.06 + pointer.y * 0.06;
    pivot.position.y = Math.sin(time * 0.0004) * 6;
  }

  const render = (time = performance.now()) => {
    pose(time);
    renderer.render(scene, camera);
  };

  let frame = 0;
  let last = 0;
  function loop(time) {
    frame = 0;
    if (document.hidden || reducedMotion.matches) return;
    if (time - last >= FRAME_MS) {
      last = time;
      render(time);
    }
    frame = window.requestAnimationFrame(loop);
  }
  function play() {
    if (!frame && !document.hidden && !reducedMotion.matches) frame = window.requestAnimationFrame(loop);
    else render();
  }

  applyTheme();
  layout();
  render();
  play();
  canvas.classList.add("is-ready");

  window.addEventListener("resize", () => { layout(); render(); }, { passive: true });
  document.addEventListener("visibilitychange", play);
  reducedMotion.addEventListener?.("change", play);
  document.addEventListener("prelux:themechange", () => { applyTheme(); render(); });
}
