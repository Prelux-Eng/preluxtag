/* Desenho isométrico em SVG, sem WebGL. Serve de pôster enquanto o 3D carrega,
 * de alternativa quando o aparelho não tem WebGL e de base para a vista da
 * linha de produção.
 *
 * Mundo: x para a direita-frente, y para a esquerda-frente, z para cima. O
 * observador está na direção (1, 1, 1): faces com normal nessa direção ficam
 * visíveis e a profundidade de um ponto é x + y + z (maior = mais perto).
 */

const COS30 = Math.cos(Math.PI / 6);

export function isoPoint([x, y, z]) {
  return [(x - y) * COS30, (x + y) / 2 - z];
}

function round(value) {
  return Math.round(value * 100) / 100;
}

export function polygonPoints(points3d) {
  return points3d.map((point) => isoPoint(point).map(round).join(",")).join(" ");
}

function signedArea(points) {
  let doubled = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    doubled += x1 * y2 - x2 * y1;
  }
  return doubled / 2;
}

// Luz vinda de cima, um pouco da direita: tons de concreto por orientação.
const LIGHT = [0.35, 0.55, 0.76];
function shadeFactor(normal) {
  const length = Math.hypot(...normal) || 1;
  const lambert = Math.max(0, (normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]) / length);
  return 0.62 + 0.38 * lambert;
}

function shade(normal) {
  const pct = Math.round(shadeFactor(normal) * 100);
  return `color-mix(in srgb, var(--piece3d-concrete, #b9c0c7) ${pct}%, #000)`;
}

/**
 * Faces visíveis de um prisma: contorno (u, v) extrudado ao longo de x.
 * u vira y (largura) e v vira z (altura). Retorna faces ordenadas para pintura.
 */
export function prismFaces(outline, length) {
  if (!Array.isArray(outline) || outline.length < 3 || !(length > 0)) return [];
  // Sentido anti-horário no plano (u, v) para a normal externa ser (dv, -du).
  const ccw = signedArea(outline) > 0 ? outline : [...outline].reverse();
  const faces = [];
  for (let index = 0; index < ccw.length; index += 1) {
    const [u1, v1] = ccw[index];
    const [u2, v2] = ccw[(index + 1) % ccw.length];
    const normal = [0, v2 - v1, -(u2 - u1)];
    if (normal[1] + normal[2] <= 1e-9) continue;
    const points = [[0, u1, v1], [0, u2, v2], [length, u2, v2], [length, u1, v1]];
    faces.push({ points, normal, depth: (length + u1 + u2 + v1 + v2) / 2 });
  }
  // Tampa da ponta (x = comprimento) olha para o observador e fica por cima.
  const cap = ccw.map(([u, v]) => [length, u, v]);
  faces.sort((a, b) => a.depth - b.depth);
  faces.push({ points: cap, normal: [1, 0, 0], depth: Infinity, cap: true });
  return faces;
}

function viewBoxFor(points2d, padding) {
  const xs = points2d.map(([x]) => x);
  const ys = points2d.map(([, y]) => y);
  const minX = Math.min(...xs) - padding;
  const minY = Math.min(...ys) - padding;
  return [minX, minY, Math.max(...xs) - minX + padding, Math.max(...ys) - minY + padding].map(round).join(" ");
}

/** SVG de uma seção (de section.js) em vista isométrica. Vazio sem seção. */
export function sectionIsoSvg(section, { title = "", className = "piece3d-iso" } = {}) {
  if (!section) return "";
  // Peças muito compridas ficam finas demais; o comprimento desenhado é limitado
  // a 6× a maior medida da seção e o texto das cotas mostra o valor real.
  const sectionSize = Math.max(section.width, section.height);
  const drawnLength = Math.min(section.length, sectionSize * 6);
  const faces = section.sideOutline
    ? prismFaces(section.sideOutline.map(([u,v]) => [u * drawnLength / section.length,v]), section.width)
      .map(face => ({...face, points: face.points.map(([x,y,z]) => [y,x,z]), normal:[face.normal[1],face.normal[0],face.normal[2]]}))
    : prismFaces(section.outline, drawnLength);
  const all = faces.flatMap((face) => face.points.map(isoPoint));
  if (!all.length) return "";
  const stroke = Math.max(section.width, section.height, drawnLength) / 260;
  const polygons = faces.map((face) => `<polygon points="${polygonPoints(face.points)}" fill="${shade(face.normal)}" />`).join("");
  const label = title ? `<title>${escapeXml(title)}</title>` : "";
  const broken = drawnLength < section.length ? ' data-shortened="true"' : "";
  return `<svg class="${className}" viewBox="${viewBoxFor(all, sectionSize * 0.25)}" role="img" aria-label="${escapeXml(title || "Vista isométrica da peça")}"${broken} xmlns="http://www.w3.org/2000/svg">${label}<g stroke="var(--piece3d-edge, #3f566a)" stroke-width="${round(stroke)}" stroke-linejoin="round">${polygons}</g></svg>`;
}

/** As três faces visíveis de uma caixa alinhada aos eixos (topo, +x, +y). */
export function boxFaces([x, y, z], [dx, dy, dz]) {
  const X = x + dx;
  const Y = y + dy;
  const Z = z + dz;
  return {
    top: [[x, y, Z], [X, y, Z], [X, Y, Z], [x, Y, Z]],
    right: [[X, y, z], [X, Y, z], [X, Y, Z], [X, y, Z]],
    left: [[x, Y, z], [X, Y, z], [X, Y, Z], [x, Y, Z]],
  };
}

export function escapeXml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}
