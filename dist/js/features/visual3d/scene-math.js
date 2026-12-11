/* Contas da cena 3D que não dependem do three.js: quadriculado, enquadramento,
 * chanfros, textura do concreto e posição das cotas. Ficam separadas para
 * serem testadas no Node. Medidas em cm, salvo quando o nome diz "cena".
 *
 * Eixos da cena: x = comprimento, y = altura, z = largura.
 */

// Passos redondos do quadriculado, em cm.
const GRID_STEPS = [5, 10, 20, 25, 50, 100, 200];
const GRID_TARGET_CELLS = 12;

/** Lado da célula do quadriculado: o menor passo com até 12 células na maior medida. */
export function gridCellCm(maxCm) {
  const size = Number(maxCm);
  if (!Number.isFinite(size) || !(size > 0)) return GRID_STEPS[0];
  const found = GRID_STEPS.find((step) => size / step <= GRID_TARGET_CELLS);
  if (found) return found;
  let step = GRID_STEPS[GRID_STEPS.length - 1];
  while (size / step > GRID_TARGET_CELLS) step *= 2;
  return step;
}

/**
 * Segmentos do quadriculado no plano do piso (y = 0), centrado na origem.
 * Cada linha é dividida por célula para a opacidade sumir aos poucos nas bordas.
 * Devolve posições [x, z] dos dois pontos de cada segmento, a opacidade de cada
 * ponto e se a linha é principal (a cada 1 m, quando o passo divide 100 cm).
 */
export function gridSegments({ cellCm, cells, scale = 1 } = {}) {
  if (!Number.isFinite(cellCm) || !(cellCm > 0) || !Number.isFinite(scale) || !(scale > 0) || !(cells > 0)) return [];
  const count = Math.min(64, Math.max(1, Math.round(cells)));
  const cell = cellCm * scale;
  const half = count * cell;
  const majorEvery = cellCm < 100 && 100 % cellCm === 0 ? 100 / cellCm : 0;
  const fade = (x, z) => {
    const r = Math.hypot(x, z) / half;
    if (r <= 0.55) return 1;
    if (r >= 1) return 0;
    const t = (r - 0.55) / 0.45;
    return 1 - t * t * (3 - 2 * t);
  };
  const segments = [];
  for (let line = -count; line <= count; line += 1) {
    const major = majorEvery > 0 && line % majorEvery === 0;
    const fixed = line * cell;
    for (let step = -count; step < count; step += 1) {
      const a = step * cell;
      const b = a + cell;
      segments.push({ from: [fixed, a], to: [fixed, b], alpha: [fade(fixed, a), fade(fixed, b)], major });
      segments.push({ from: [a, fixed], to: [b, fixed], alpha: [fade(a, fixed), fade(b, fixed)], major });
    }
  }
  return segments.filter((segment) => segment.alpha[0] > 0 || segment.alpha[1] > 0);
}

function dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function normalize(vector) {
  const length = Math.hypot(...vector);
  return length > 0 ? vector.map((value) => value / length) : [0, 0, 1];
}

/** Base da câmera que olha para a origem a partir de `direction` (eixo y para cima). */
export function cameraBasis(direction) {
  const back = normalize(direction);
  const forward = back.map((value) => -value);
  let right = cross(forward, [0, 1, 0]);
  right = Math.hypot(...right) < 1e-9 ? [1, 0, 0] : normalize(right);
  const up = cross(right, forward);
  return { back, right, up };
}

function safeFovDeg(fovDeg) {
  const value = Number(fovDeg);
  if (!Number.isFinite(value)) return 45;
  return Math.min(179, Math.max(1, value));
}

/**
 * Distância da câmera, vista de `direction` e mirando `target`, para que todos
 * os pontos caibam na tela. Considera a perspectiva: cada ponto precisa caber
 * no campo de visão na profundidade em que está.
 */
export function fitDistance(points, direction, { fovDeg, aspect = 1, margin = 1.1, target = [0, 0, 0] } = {}) {
  if (!points?.length) return 0;
  const { back, right, up } = cameraBasis(direction);
  const tanV = Math.tan((safeFovDeg(fovDeg) * Math.PI) / 360);
  const tanH = tanV * (Number.isFinite(aspect) && aspect > 0 ? aspect : 1);
  let distance = 0;
  for (const point of points) {
    const offset = [point[0] - target[0], point[1] - target[1], point[2] - target[2]];
    const depth = dot(offset, back);
    distance = Math.max(
      distance,
      depth + (margin * Math.abs(dot(offset, right))) / tanH,
      depth + (margin * Math.abs(dot(offset, up))) / tanV,
    );
  }
  return distance;
}

/**
 * Alvo e distância que enquadram os pontos e centralizam o conjunto na tela.
 * O alvo anda só no plano da tela, então a peça continua no meio da órbita.
 */
export function fitView(points, direction, options = {}) {
  if (!points?.length) return { target: [0, 0, 0], distance: 0 };
  const { back, right, up } = cameraBasis(direction);
  const tanV = Math.tan((safeFovDeg(options.fovDeg) * Math.PI) / 360);
  const tanH = tanV * (Number.isFinite(options.aspect) && options.aspect > 0 ? options.aspect : 1);
  let target = [0, 0, 0];
  for (let pass = 0; pass < 8; pass += 1) {
    const distance = fitDistance(points, direction, { ...options, target });
    if (!(distance > 0)) break;
    const low = { x: Infinity, y: Infinity, depthX: 1, depthY: 1 };
    const high = { x: -Infinity, y: -Infinity, depthX: 1, depthY: 1 };
    for (const point of points) {
      const offset = [point[0] - target[0], point[1] - target[1], point[2] - target[2]];
      const depth = distance - dot(offset, back);
      if (!(depth > 1e-9)) continue;
      const x = dot(offset, right) / (depth * tanH);
      const y = dot(offset, up) / (depth * tanV);
      if (x < low.x) Object.assign(low, { x, depthX: depth });
      if (x > high.x) Object.assign(high, { x, depthX: depth });
      if (y < low.y) Object.assign(low, { y, depthY: depth });
      if (y > high.y) Object.assign(high, { y, depthY: depth });
    }
    if (!Number.isFinite(low.x) || !Number.isFinite(high.x) || !Number.isFinite(low.y) || !Number.isFinite(high.y)) break;
    const centerX = (low.x + high.x) / 2;
    const centerY = (low.y + high.y) / 2;
    if (Math.abs(centerX) < 1e-5 && Math.abs(centerY) < 1e-5) break;
    // Mover o alvo (e a câmera junto) por s desloca cada ponto na tela por
    // s / (profundidade · tan): o ponto longe anda menos que o perto.
    const shiftRight = (2 * centerX * tanH) / (1 / low.depthX + 1 / high.depthX);
    const shiftUp = (2 * centerY * tanV) / (1 / low.depthY + 1 / high.depthY);
    target = target.map((value, axis) => value + right[axis] * shiftRight + up[axis] * shiftUp);
  }
  return { target, distance: fitDistance(points, direction, { ...options, target }) };
}

/**
 * Chanfra cada canto de um polígono convexo, cortando `size` ao longo das duas
 * arestas. O corte nunca passa de um terço da aresta. Mantém o sentido dos pontos.
 */
export function chamferPolygon(points, size) {
  if (!Array.isArray(points) || points.length < 3 || !(size > 0)) {
    return Array.isArray(points) ? points.map((point) => [...point]) : [];
  }
  const out = [];
  const total = points.length;
  for (let index = 0; index < total; index += 1) {
    const current = points[index];
    const previous = points[(index - 1 + total) % total];
    const next = points[(index + 1) % total];
    const toPrevious = [previous[0] - current[0], previous[1] - current[1]];
    const toNext = [next[0] - current[0], next[1] - current[1]];
    const lengthPrevious = Math.hypot(...toPrevious);
    const lengthNext = Math.hypot(...toNext);
    if (lengthPrevious <= 1e-9 || lengthNext <= 1e-9) {
      out.push([...current]);
      continue;
    }
    const cut = Math.min(size, lengthPrevious / 3, lengthNext / 3);
    out.push([current[0] + (toPrevious[0] / lengthPrevious) * cut, current[1] + (toPrevious[1] / lengthPrevious) * cut]);
    out.push([current[0] + (toNext[0] / lengthNext) * cut, current[1] + (toNext[1] / lengthNext) * cut]);
  }
  return out;
}

// Gerador pseudoaleatório com semente (mulberry32): a textura sai sempre igual.
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smooth = (t) => t * t * (3 - 2 * t);

// Ruído de valor periódico: `cells` células por lado, emenda sem costura.
function valueNoise(size, cells, random) {
  const lattice = Float32Array.from({ length: cells * cells }, () => random());
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const gy = (y / size) * cells;
    const y0 = Math.floor(gy);
    const y1 = (y0 + 1) % cells;
    const ty = smooth(gy - y0);
    for (let x = 0; x < size; x += 1) {
      const gx = (x / size) * cells;
      const x0 = Math.floor(gx);
      const x1 = (x0 + 1) % cells;
      const tx = smooth(gx - x0);
      const top = lattice[y0 * cells + x0] + (lattice[y0 * cells + x1] - lattice[y0 * cells + x0]) * tx;
      const bottom = lattice[y1 * cells + x0] + (lattice[y1 * cells + x1] - lattice[y1 * cells + x0]) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

const clampByte = (value) => Math.max(0, Math.min(255, Math.round(value)));

/**
 * Textura periódica do concreto, `size` × `size`, valores de 0 a 255.
 * - tone: manchas suaves que variam o tom da peça;
 * - relief: grão fino e poros, usado como relevo.
 * Grão e poros têm o mesmo tamanho no ladrilho com qualquer `size`: uma
 * textura maior só deixa o relevo mais liso quando a peça é vista de perto.
 */
export function concreteTexture(size = 512, seed = 1729) {
  const random = seededRandom(seed);
  const area = size * size;
  const detail = size / 256; // pixels da textura por pixel da textura-base de 256
  const blotch = new Float32Array(area);
  [[4, 0.45], [8, 0.27], [16, 0.17], [32, 0.11]].forEach(([cells, weight]) => {
    valueNoise(size, cells, random).forEach((value, index) => { blotch[index] += value * weight; });
  });
  const grain = valueNoise(size, Math.max(2, Math.round(128 * Math.min(1, size / 256))), random);
  const tone = new Uint8Array(area);
  const relief = new Uint8Array(area);
  for (let index = 0; index < area; index += 1) {
    tone[index] = clampByte(255 * (0.84 + 0.16 * blotch[index] + 0.04 * (grain[index] - 0.5)));
    relief[index] = clampByte(255 * (0.5 + 0.38 * grain[index] + 0.12 * blotch[index]));
  }
  // Poros (bolhas de ar na superfície): pequenas depressões um pouco mais escuras.
  const pores = Math.round((area * 0.0011) / (detail * detail));
  for (let pore = 0; pore < pores; pore += 1) {
    const cx = random() * size;
    const cy = random() * size;
    const radius = (0.7 + random() * 1.5) * detail;
    const reach = Math.ceil(radius + 1);
    for (let dy = -reach; dy <= reach; dy += 1) {
      for (let dx = -reach; dx <= reach; dx += 1) {
        const px = Math.floor(cx) + dx;
        const py = Math.floor(cy) + dy;
        const distance = Math.hypot(px + 0.5 - cx, py + 0.5 - cy);
        if (distance > radius) continue;
        const depth = 1 - distance / radius;
        const index = ((py % size) + size) % size * size + ((px % size) + size) % size;
        relief[index] = clampByte(relief[index] * (1 - 0.75 * depth));
        tone[index] = clampByte(tone[index] * (1 - 0.18 * depth));
      }
    }
  }
  return { size, tone, relief };
}

/**
 * Como afastar cada cota para ela aparecer fora da peça, vista de `direction`:
 * - length: "floor" (no piso, à frente) ou "below" (abaixo, em vista baixa);
 * - height: "x" (além da ponta) ou "z" (ao lado da face, olhando a ponta);
 * - width: "above" (sobre a ponta) ou "beyond" (além da ponta, vista de cima).
 * Também diz de que lado ficam: a ponta (x) e a face (z) que a câmera vê.
 */
export function dimensionModes(direction) {
  const [x, y, z] = normalize(direction);
  return {
    side: { x: x < 0 ? -1 : 1, z: z < 0 ? -1 : 1 },
    length: Math.abs(y) < 0.3 ? "below" : "floor",
    height: Math.abs(x) > Math.abs(z) ? "z" : "x",
    width: Math.abs(y) > 0.75 ? "beyond" : "above",
  };
}

/**
 * Afastamento das cotas: uma fração do maior tamanho aparente da caixa vista
 * de `direction`. Assim a cota fica na mesma distância na tela em qualquer vista.
 * `extents` são as medidas da caixa nos eixos x, y e z (unidades da cena).
 */
export function dimensionGap(extents, direction, ratio = 0.065) {
  const view = normalize(direction);
  const apparent = Math.max(...extents.map((extent, axis) => extent * Math.sqrt(Math.max(0, 1 - view[axis] ** 2))));
  return apparent * ratio;
}

/** Verdadeiro quando os dois arranjos de cota são iguais. */
export function sameDimensionModes(a, b) {
  return Boolean(a && b) && a.side.x === b.side.x && a.side.z === b.side.z
    && a.length === b.length && a.height === b.height && a.width === b.width;
}

/**
 * Linhas e âncoras dos rótulos das cotas, em unidades da cena, no lado voltado
 * para a câmera.
 * - corners: cantos do perfil lateral (plano x-y) { bl, br, tl, tr } em [x, y];
 * - halfWidth: metade da largura (eixo z);
 * - modes: lado e afastamento de cada cota (ver dimensionModes);
 * - gap: afastamento das linhas de cota em relação à peça.
 * Cada cota traz o eixo que mede, para a cena esconder a que ficar de ponta
 * para a câmera.
 */
export function dimensionLayout({ bl, br, tl, tr }, halfWidth, modes, gap) {
  const sx = modes?.side?.x < 0 ? -1 : 1;
  const sz = modes?.side?.z < 0 ? -1 : 1;
  const minY = Math.min(bl[1], br[1]);
  const maxY = Math.max(tl[1], tr[1]);
  const face = sz * halfWidth;
  const reach = gap * 1.3;
  const tick = gap * 0.28;
  const bottom = sx > 0 ? br : bl;
  const top = sx > 0 ? tr : tl;
  const xEnd = sx > 0 ? Math.max(br[0], tr[0]) : Math.min(bl[0], tl[0]);

  // Comprimento: no piso à frente da face, ou abaixo da peça em vista baixa.
  let length;
  if (modes?.length === "below") {
    const yLength = minY - gap;
    length = {
      key: "length",
      axis: [1, 0, 0],
      at: [(bl[0] + br[0]) / 2, yLength, face],
      segments: [
        [[bl[0], minY, face], [bl[0], minY - reach, face]],
        [[br[0], minY, face], [br[0], minY - reach, face]],
        [[bl[0], yLength, face], [br[0], yLength, face]],
        ...[bl[0], br[0]].map((x) => [[x - tick, yLength - tick, face], [x + tick, yLength + tick, face]]),
      ],
    };
  } else {
    const zLength = face + sz * gap;
    length = {
      key: "length",
      axis: [1, 0, 0],
      at: [(bl[0] + br[0]) / 2, minY, zLength],
      segments: [
        [[bl[0], minY, face], [bl[0], minY, face + sz * reach]],
        [[br[0], minY, face], [br[0], minY, face + sz * reach]],
        [[bl[0], minY, zLength], [br[0], minY, zLength]],
        ...[bl[0], br[0]].map((x) => [[x - tick, minY, zLength - sz * tick], [x + tick, minY, zLength + sz * tick]]),
      ],
    };
  }

  // Altura: além da ponta, ou ao lado da face quando a câmera olha a ponta.
  let height;
  if (modes?.height === "z") {
    const zHeight = face + sz * gap;
    height = {
      key: "height",
      axis: [0, 1, 0],
      at: [xEnd, (minY + maxY) / 2, zHeight],
      segments: [
        [[bottom[0], minY, face], [xEnd, minY, face + sz * reach]],
        [[top[0], maxY, face], [xEnd, maxY, face + sz * reach]],
        [[xEnd, minY, zHeight], [xEnd, maxY, zHeight]],
        ...[minY, maxY].map((y) => [[xEnd, y - tick, zHeight - sz * tick], [xEnd, y + tick, zHeight + sz * tick]]),
      ],
    };
  } else {
    const xHeight = xEnd + sx * gap;
    height = {
      key: "height",
      axis: [0, 1, 0],
      at: [xHeight, (minY + maxY) / 2, face],
      segments: [
        [[bottom[0], minY, face], [xEnd + sx * reach, minY, face]],
        [[top[0], maxY, face], [xEnd + sx * reach, maxY, face]],
        [[xHeight, minY, face], [xHeight, maxY, face]],
        ...[minY, maxY].map((y) => [[xHeight - sx * tick, y - tick, face], [xHeight + sx * tick, y + tick, face]]),
      ],
    };
  }

  // Largura: sobre a ponta, ou além dela quando a câmera olha de cima.
  let width;
  if (modes?.width === "beyond") {
    const xWidth = xEnd + sx * gap;
    width = {
      key: "width",
      axis: [0, 0, 1],
      at: [xWidth, maxY, 0],
      segments: [
        [[top[0], maxY, -halfWidth], [xEnd + sx * reach, maxY, -halfWidth]],
        [[top[0], maxY, halfWidth], [xEnd + sx * reach, maxY, halfWidth]],
        [[xWidth, maxY, -halfWidth], [xWidth, maxY, halfWidth]],
        ...[-halfWidth, halfWidth].map((z) => [[xWidth - sx * tick, maxY, z - tick], [xWidth + sx * tick, maxY, z + tick]]),
      ],
    };
  } else {
    const yWidth = maxY + gap;
    width = {
      key: "width",
      axis: [0, 0, 1],
      at: [top[0], yWidth, 0],
      segments: [
        [[top[0], maxY, -halfWidth], [top[0], maxY + reach, -halfWidth]],
        [[top[0], maxY, halfWidth], [top[0], maxY + reach, halfWidth]],
        [[top[0], yWidth, -halfWidth], [top[0], yWidth, halfWidth]],
        ...[-halfWidth, halfWidth].map((z) => [[top[0], yWidth - tick, z - tick], [top[0], yWidth + tick, z + tick]]),
      ],
    };
  }

  return { dims: [length, height, width], modes: { ...modes, side: { x: sx, z: sz } } };
}

/** Cantos do perfil lateral (plano x-y) de um contorno qualquer. */
export function profileCorners(points) {
  if (!points?.length) {
    return { bl: [0, 0], br: [0, 0], tl: [0, 0], tr: [0, 0] };
  }
  const ys = points.map(([, y]) => y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const tolerance = Math.max(1e-12, Math.abs(maxY - minY)) * 1e-6;
  const near = (value, target) => Math.abs(value - target) <= tolerance;
  const bottom = points.filter(([, y]) => near(y, minY)).map(([x]) => x);
  const top = points.filter(([, y]) => near(y, maxY)).map(([x]) => x);
  return {
    bl: [Math.min(...bottom), minY],
    br: [Math.max(...bottom), minY],
    tl: [Math.min(...top), maxY],
    tr: [Math.max(...top), maxY],
  };
}
