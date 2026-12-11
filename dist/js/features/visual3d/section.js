/* Seção transversal das peças para desenho em 3D. Medidas em cm.
 *
 * Toda peça é tratada como um prisma: um contorno 2D (u = largura, v = altura,
 * com u = 0 no eixo da peça e v = 0 no fundo) extrudado pelo comprimento.
 * - pilar, viga, braço: base X × altura Z, comprimento Y;
 * - placa: largura X × espessura Z, altura Y (deitada sobre a bancada);
 * - calha: perfil de channel-metrics.js, comprimento lengthCm.
 * Seção especial não tem contorno no cadastro: desenha o envelope externo e
 * avisa que é aproximado.
 */

const ARC_STEPS = 128;

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function rectangle(width, height) {
  const half = width / 2;
  return [[-half, 0], [half, 0], [half, height], [-half, height]];
}

// Remove pontos repetidos seguidos (perfil V tem base zero).
function dedupe(points) {
  const out = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (!last || Math.abs(last[0] - point[0]) > 1e-9 || Math.abs(last[1] - point[1]) > 1e-9) out.push(point);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (out.length > 1 && Math.abs(first[0] - last[0]) < 1e-9 && Math.abs(first[1] - last[1]) < 1e-9) out.pop();
  return out;
}

// Contorno externo trapezoidal com o vão alinhado ao topo e centrado.
function openTrapezoid(outerTop, outerBottom, outerHeight, innerTop, innerBottom, innerHeight) {
  const floor = outerHeight - innerHeight;
  return dedupe([
    [-outerBottom / 2, 0], [outerBottom / 2, 0], [outerTop / 2, outerHeight],
    [innerTop / 2, outerHeight], [innerBottom / 2, floor], [-innerBottom / 2, floor],
    [-innerTop / 2, outerHeight], [-outerTop / 2, outerHeight],
  ]);
}

// Meia elipse aberta para cima: semieixo horizontal a, vertical b, centro no topo.
function openHalfEllipse(outerA, outerB, innerA, innerB) {
  const top = outerB;
  const outer = [];
  const inner = [];
  for (let step = 0; step <= ARC_STEPS; step += 1) {
    const angle = Math.PI + Math.PI * step / ARC_STEPS;
    outer.push([outerA * Math.cos(angle), top + outerB * Math.sin(angle)]);
    inner.push([innerA * Math.cos(angle), top + innerB * Math.sin(angle)]);
  }
  return dedupe([...outer, ...inner.reverse()]);
}

/** Área de um polígono simples (fórmula do laço), sempre positiva. */
export function polygonArea(points) {
  let doubled = 0;
  for (let index = 0; index < points.length; index += 1) {
    const [x1, y1] = points[index];
    const [x2, y2] = points[(index + 1) % points.length];
    doubled += x1 * y2 - x2 * y1;
  }
  return Math.abs(doubled) / 2;
}

function channelSection(geometry) {
  const g = geometry || {};
  const length = positive(g.lengthCm);
  if (!length) return null;
  if (g.profile === "semicircular") {
    const outer = positive(g.outerRadiusCm);
    const inner = positive(g.innerRadiusCm);
    if (!outer || !inner || inner >= outer) return null;
    return { outline: openHalfEllipse(outer, outer, inner, inner), length, width: outer * 2, height: outer, approximate: false };
  }
  const outerTop = positive(g.outerTopWidthCm);
  const outerHeight = positive(g.outerHeightCm);
  if (!outerTop || !outerHeight) return null;
  if (g.profile === "personalizada") {
    return { outline: rectangle(outerTop, outerHeight), length, width: outerTop, height: outerHeight, approximate: true };
  }
  const innerTop = positive(g.innerTopWidthCm);
  const innerHeight = positive(g.innerHeightCm);
  if (!innerTop || !innerHeight || innerTop >= outerTop || innerHeight >= outerHeight) return null;
  let outline;
  if (g.profile === "semieliptica") {
    outline = openHalfEllipse(outerTop / 2, outerHeight, innerTop / 2, innerHeight);
  } else if (g.profile === "v") {
    outline = openTrapezoid(outerTop, 0, outerHeight, innerTop, 0, innerHeight);
  } else if (g.profile === "trapezoidal") {
    const outerBottom = Number(g.outerBottomWidthCm);
    const innerBottom = Number(g.innerBottomWidthCm);
    if (!Number.isFinite(outerBottom) || !Number.isFinite(innerBottom) || outerBottom < 0 || innerBottom < 0) return null;
    outline = openTrapezoid(outerTop, outerBottom, outerHeight, innerTop, innerBottom, innerHeight);
  } else if (g.profile === "u_retangular") {
    outline = openTrapezoid(outerTop, outerTop, outerHeight, innerTop, innerTop, innerHeight);
  } else {
    return null;
  }
  return { outline, length, width: outerTop, height: outerHeight, approximate: false };
}

/**
 * Converte uma peça (registro do banco ou valores do formulário) em
 * { kind, outline, length, width, height, approximate } ou null se faltar medida.
 */
export function pieceSection(piece = {}) {
  const kind = String(piece.piece_kind ?? piece.pieceKind ?? piece.kind ?? "").toLowerCase();
  if (kind === "calha") {
    const section = channelSection(piece.custom_fields?.channelGeometry ?? piece.channelGeometry ?? piece.channel_geometry);
    return section ? { kind, ...section } : null;
  }
  const x = positive(piece.dimension_x_cm ?? piece.dimensionXcm ?? piece.x);
  const y = positive(piece.dimension_y_cm ?? piece.dimensionYcm ?? piece.y);
  const z = positive(piece.dimension_z_cm ?? piece.dimensionZcm ?? piece.z);
  if (!x || !y || !z) return null;
  if (kind === "braco") {
    // Illustrative roof arm, not a manufacturing profile. Catalog X/Y/Z remain unchanged.
    const sideOutline = [[0,0],[y*0.16,0],[y,z*0.64],[y,z],[y*0.16,z*0.72],[0,z*0.72]];
    return { kind, outline: rectangle(x,z), sideOutline, length:y, width:x, height:z, approximate:true };
  }
  return { kind: kind || "peca", outline: rectangle(x, z), length: y, width: x, height: z, approximate: false };
}

/** Texto das cotas que acompanha o desenho, na linguagem do cadastro. */
export function sectionDimensionText(section, format = (value) => String(Math.round(value * 1000) / 1000).replace(".", ",")) {
  if (!section) return "";
  if (section.kind === "placa") {
    return `Largura ${format(section.width)} cm · altura ${format(section.length)} cm · espessura ${format(section.height)} cm`;
  }
  return `Base ${format(section.width)} cm · altura ${format(section.height)} cm · comprimento ${format(section.length)} cm`;
}
