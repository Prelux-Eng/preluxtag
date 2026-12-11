/* Seção transversal das peças para desenho em 3D. Medidas em cm.
 *
 * Toda peça é tratada como um prisma: um contorno 2D (u = largura, v = altura,
 * com u = 0 no eixo da peça e v = 0 no fundo) extrudado pelo comprimento.
 * - pilar, viga, braço: base X × altura Z, comprimento Y;
 * - placa: largura X × espessura Z, altura Y (deitada sobre a bancada);
 * - calha: perfil de channel-metrics.js, comprimento lengthCm.
 * Seção especial não tem contorno no cadastro: desenha o envelope externo e
 * avisa que é aproximado.
 *
 * O braço sai de uma forma fixa (BRAÇO 25×35, 25×52, 30×60): a seção X × Z é
 * constante, como no cálculo de peso do cadastro. O desenho usa o perfil
 * lateral (comprimento × altura) com as pontas cortadas no prumo e os furos da
 * chapa de cumeeira, como no pórtico convencional da especificação ORSE/CEHOP
 * ES00065. Ângulo e furos são ilustrativos até haver o desenho da PRELUX.
 */

const ARC_STEPS = 128;

/** Inclinação ilustrativa do telhado usada no corte de prumo das pontas do braço. */
export const ARM_PLUMB_CUT_DEG = 15;

// Chanfro visual das arestas (cantos chanfrados das formas), em cm.
function edgeChamfer(width, height) {
  const smaller = Math.min(width, height);
  return Math.min(Math.max(smaller * 0.06, 0.5), 2, smaller / 4);
}

function positive(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function nonNegative(value) {
  if (value === null || value === undefined || String(value).trim() === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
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
    const netArea = positive(g.netAreaCm2);
    if (!netArea || netArea > outerTop * outerHeight) return null;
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
    const outerBottom = nonNegative(g.outerBottomWidthCm);
    const innerBottom = nonNegative(g.innerBottomWidthCm);
    if (outerBottom === null || innerBottom === null) return null;
    if (outerBottom > outerTop || innerBottom > innerTop) return null;
    const outerAtInnerBottom = outerTop + ((outerBottom - outerTop) * innerHeight) / outerHeight;
    if (innerBottom >= outerAtInnerBottom) return null;
    outline = openTrapezoid(outerTop, outerBottom, outerHeight, innerTop, innerBottom, innerHeight);
  } else if (g.profile === "u_retangular") {
    outline = openTrapezoid(outerTop, outerTop, outerHeight, innerTop, innerTop, innerHeight);
  } else {
    return null;
  }
  return { outline, length, width: outerTop, height: outerHeight, approximate: false };
}

// Braço: perfil lateral em paralelogramo (área Y × Z, igual ao volume do
// cadastro) e dois furos de parafuso perto da ponta alta, a meia altura.
function armSection(x, y, z) {
  const shift = z * Math.tan((ARM_PLUMB_CUT_DEG * Math.PI) / 180);
  const sideOutline = [[0, 0], [y, 0], [y + shift, z], [shift, z]];
  const holes = y >= 80 && z >= 20
    ? [10, 25].map((edge) => ({ u: y + shift / 2 - edge, v: z / 2, r: 1.1 }))
    : [];
  return {
    kind: "braco", outline: rectangle(x, z), sideOutline, holes,
    length: y, width: x, height: z, approximate: true, chamfer: edgeChamfer(x, z),
  };
}

/**
 * Converte uma peça (registro do banco ou valores do formulário) em
 * { kind, outline, length, width, height, approximate, chamfer } ou null se
 * faltar medida. O braço traz também sideOutline e holes.
 */
export function pieceSection(piece = {}) {
  if (!piece || typeof piece !== "object") return null;
  const kind = String(piece.piece_kind ?? piece.pieceKind ?? piece.kind ?? "").toLowerCase();
  if (kind === "calha") {
    const section = channelSection(piece.custom_fields?.channelGeometry ?? piece.channelGeometry ?? piece.channel_geometry);
    return section ? { kind, ...section } : null;
  }
  const x = positive(piece.dimension_x_cm ?? piece.dimensionXcm ?? piece.x);
  const y = positive(piece.dimension_y_cm ?? piece.dimensionYcm ?? piece.y);
  const z = positive(piece.dimension_z_cm ?? piece.dimensionZcm ?? piece.z);
  if (!x || !y || !z) return null;
  if (kind === "braco") return armSection(x, y, z);
  return {
    kind: kind || "peca", outline: rectangle(x, z), length: y, width: x, height: z,
    approximate: false, chamfer: edgeChamfer(x, z),
  };
}

/** Texto das cotas que acompanha o desenho, na linguagem do cadastro. */
export function sectionDimensionText(section, format = (value) => String(Math.round(value * 1000) / 1000).replace(".", ",")) {
  if (!section) return "";
  if (section.kind === "placa") {
    return `Largura ${format(section.width)} cm · altura ${format(section.length)} cm · espessura ${format(section.height)} cm`;
  }
  return `Base ${format(section.width)} cm · altura ${format(section.height)} cm · comprimento ${format(section.length)} cm`;
}
