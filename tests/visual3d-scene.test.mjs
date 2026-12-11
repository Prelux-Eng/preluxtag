import test from "node:test";
import assert from "node:assert/strict";
import {
  cameraBasis, chamferPolygon, concreteTexture, dimensionGap, dimensionLayout, dimensionModes, fitDistance, fitView,
  gridCellCm, gridSegments, profileCorners, sameDimensionModes,
} from "../dist/js/features/visual3d/scene-math.js";
import { polygonArea } from "../dist/js/features/visual3d/section.js";

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const near = (actual, expected, eps = 1e-9) => Math.abs(actual - expected) <= eps;

function assertPoint(actual, expected) {
  assert.equal(actual.length, expected.length);
  actual.forEach((value, index) => assert.ok(near(value, expected[index]), `${actual} ≠ ${expected}`));
}

// Posição na tela (de -1 a 1) de um ponto visto pela câmera de fitView.
function project(point, target, distance, direction, fovDeg, aspect) {
  const { back, right, up } = cameraBasis(direction);
  const offset = point.map((value, axis) => value - target[axis]);
  const depth = distance - dot(offset, back);
  const tanV = Math.tan((fovDeg * Math.PI) / 360);
  return [dot(offset, right) / (depth * tanV * aspect), dot(offset, up) / (depth * tanV)];
}

test("quadriculado usa passo redondo com até 12 células na maior medida", () => {
  assert.equal(gridCellCm(60), 5);
  assert.equal(gridCellCm(200), 20);
  assert.equal(gridCellCm(300), 25);
  assert.equal(gridCellCm(400), 50);
  assert.equal(gridCellCm(1200), 100);
  assert.equal(gridCellCm(5000), 800);
  assert.equal(gridCellCm(0), 5);
  assert.equal(gridCellCm("abc"), 5);
});

test("quadriculado some nas bordas e marca as linhas de 1 m", () => {
  const segments = gridSegments({ cellCm: 25, cells: 8, scale: 0.5 });
  const half = 8 * 25 * 0.5;
  for (const { from, to, alpha } of segments) {
    for (const [x, z] of [from, to]) assert.ok(Math.abs(x) <= half && Math.abs(z) <= half);
    for (const value of alpha) assert.ok(value >= 0 && value <= 1);
    assert.ok(alpha[0] > 0 || alpha[1] > 0);
  }
  assert.ok(segments.some(({ from, alpha }) => from[0] === 0 && from[1] === 0 && alpha[0] === 1));
  // 4 células de 25 cm = 1 m: linhas principais em x = 0 e ±50 (cena); as de ±100 já sumiram.
  const majorX = new Set(segments.filter((segment) => segment.major && segment.from[0] === segment.to[0]).map((segment) => segment.from[0]));
  assert.deepEqual([...majorX].sort((a, b) => a - b), [-50, 0, 50]);
});

test("base da câmera é ortonormal e não vira de cabeça para baixo", () => {
  for (const direction of [[0.85, 0.95, 1.4], [0, 0, 1], [1, 0, 0], [0, 1, 0.0001], [0, 1, 0]]) {
    const { back, right, up } = cameraBasis(direction);
    for (const vector of [back, right, up]) assert.ok(near(Math.hypot(...vector), 1));
    assert.ok(near(dot(back, right), 0) && near(dot(back, up), 0) && near(dot(right, up), 0));
    assert.ok(up[1] >= 0);
  }
});

test("enquadramento põe todos os pontos na tela com folga e centraliza o conjunto", () => {
  const points = [];
  for (const x of [-50, 50]) for (const y of [-4, 4]) for (const z of [-3, 3]) points.push([x, y, z]);
  points.push([50, -4, 12], [-50, -4, 12]); // cota do comprimento à frente: conjunto assimétrico
  const views = [[[0.85, 0.95, 1.4], 32, 1.5], [[0, 0, 1], 12, 1.5], [[1, 0, 0], 12, 0.8], [[0, 1, 0.0001], 12, 1]];
  for (const [direction, fovDeg, aspect] of views) {
    const margin = 1.1;
    const { target, distance } = fitView(points, direction, { fovDeg, aspect, margin });
    const screen = points.map((point) => project(point, target, distance, direction, fovDeg, aspect));
    const reach = Math.max(...screen.map(([x, y]) => Math.max(Math.abs(x), Math.abs(y))));
    assert.ok(reach <= 1 / margin + 1e-9, `${direction}: ${reach}`);
    assert.ok(reach > 1 / margin - 1e-3, `${direction}: enquadramento folgado demais (${reach})`);
    const xs = screen.map(([x]) => x);
    const ys = screen.map(([, y]) => y);
    assert.ok(Math.abs(Math.min(...xs) + Math.max(...xs)) < 0.01, `${direction}: x descentralizado`);
    assert.ok(Math.abs(Math.min(...ys) + Math.max(...ys)) < 0.01, `${direction}: y descentralizado`);
  }
});

test("chanfro corta os cantos, limita o corte a um terço da aresta e mantém o sentido", () => {
  const rectangle = [[0, 0], [30, 0], [30, 40], [0, 40]];
  const cut = chamferPolygon(rectangle, 2);
  assert.equal(cut.length, 8);
  assert.ok(near(polygonArea(cut), 30 * 40 - 2 * 2 * 2));
  const signed = (points) => points.reduce((sum, [x1, y1], index) => {
    const [x2, y2] = points[(index + 1) % points.length];
    return sum + x1 * y2 - x2 * y1;
  }, 0);
  assert.ok(signed(cut) > 0 && signed(rectangle) > 0);
  // Aresta de 3 cm: o corte para em 1 cm mesmo pedindo 5.
  const thin = chamferPolygon([[0, 0], [3, 0], [3, 40], [0, 40]], 5);
  assert.ok(near(polygonArea(thin), 3 * 40 - 2 * 1 * 1));
  // Sem chanfro devolve uma cópia.
  const copy = chamferPolygon(rectangle, 0);
  assert.deepEqual(copy, rectangle);
  assert.notEqual(copy, rectangle);
  assert.notEqual(copy[0], rectangle[0]);
});

test("textura do concreto sai sempre igual para a mesma semente e emenda sem costura", () => {
  const a = concreteTexture(128, 7);
  const b = concreteTexture(128, 7);
  const c = concreteTexture(128, 8);
  assert.equal(a.size, 128);
  assert.equal(a.tone.length, 128 * 128);
  assert.equal(a.relief.length, 128 * 128);
  assert.deepEqual(a.tone, b.tone);
  assert.deepEqual(a.relief, b.relief);
  assert.notDeepEqual(a.relief, c.relief);
  // A diferença na emenda (última coluna → primeira, última linha → primeira)
  // é do mesmo tamanho que entre vizinhos no meio da textura.
  const { size, tone } = a;
  const at = (x, y) => tone[y * size + x];
  let seamX = 0;
  let seamY = 0;
  let inside = 0;
  for (let i = 0; i < size; i += 1) {
    seamX += Math.abs(at(size - 1, i) - at(0, i));
    seamY += Math.abs(at(i, size - 1) - at(i, 0));
    inside += Math.abs(at(size / 2, i) - at(size / 2 + 1, i));
  }
  assert.ok(seamX < inside * 2.5 + size, `costura vertical: ${seamX} contra ${inside}`);
  assert.ok(seamY < inside * 2.5 + size, `costura horizontal: ${seamY} contra ${inside}`);
});

test("cotas mudam de lado e de afastamento conforme a vista", () => {
  const perspective = dimensionModes([0.85, 0.95, 1.4]);
  assert.deepEqual(perspective, { side: { x: 1, z: 1 }, length: "floor", height: "x", width: "above" });
  assert.deepEqual(dimensionModes([0, 0, 1]), { side: { x: 1, z: 1 }, length: "below", height: "x", width: "above" });
  assert.deepEqual(dimensionModes([1, 0, 0]), { side: { x: 1, z: 1 }, length: "below", height: "z", width: "above" });
  assert.deepEqual(dimensionModes([0, 1, 0.0001]), { side: { x: 1, z: 1 }, length: "floor", height: "x", width: "beyond" });
  assert.deepEqual(dimensionModes([-1, 0.5, -1]).side, { x: -1, z: -1 });
  assert.ok(sameDimensionModes(perspective, dimensionModes([0.8, 0.9, 1.5])));
  assert.ok(!sameDimensionModes(perspective, dimensionModes([-0.85, 0.95, 1.4])));
  assert.ok(!sameDimensionModes(null, perspective));
});

test("afastamento das cotas acompanha o tamanho aparente da peça", () => {
  const extents = [100, 8, 6];
  assert.ok(near(dimensionGap(extents, [1, 0, 0]), 8 * 0.065)); // de ponta: aparece 8 × 6
  assert.ok(near(dimensionGap(extents, [0, 0, 1]), 100 * 0.065)); // de lado: o comprimento inteiro
  assert.ok(near(dimensionGap(extents, [0, 0, 5], 0.1), 10));
});

test("cotas ficam fora da peça, no lado que a câmera vê", () => {
  const corners = { bl: [-50, -4], br: [50, -4], tl: [-50, 4], tr: [50, 4] };
  const gap = 2;
  const outside = ([x, y, z]) => Math.abs(x) > 50 || Math.abs(y) > 4 || Math.abs(z) > 3;
  const layout = (direction) => Object.fromEntries(
    dimensionLayout(corners, 3, dimensionModes(direction), gap).dims.map((dim) => [dim.key, dim]),
  );

  const front = layout([0.85, 0.95, 1.4]);
  assert.deepEqual(Object.keys(front).sort(), ["height", "length", "width"]);
  assert.deepEqual(front.length.axis, [1, 0, 0]);
  assert.deepEqual(front.height.axis, [0, 1, 0]);
  assert.deepEqual(front.width.axis, [0, 0, 1]);
  assertPoint(front.length.at, [0, -4, 3 + gap]); // no piso, à frente da face
  assertPoint(front.height.at, [50 + gap, 0, 3]); // além da ponta
  assertPoint(front.width.at, [50, 4 + gap, 0]); // sobre a ponta

  const back = layout([-1, 0.5, -1]);
  assertPoint(back.length.at, [0, -4, -3 - gap]);
  assertPoint(back.height.at, [-50 - gap, 0, -3]);

  assertPoint(layout([0, 0, 1]).length.at, [0, -4 - gap, 3]); // lateral: abaixo da peça
  assertPoint(layout([1, 0, 0]).height.at, [50, 0, 3 + gap]); // seção: ao lado da face
  assertPoint(layout([0, 1, 0.0001]).width.at, [50 + gap, 4, 0]); // de cima: além da ponta

  for (const direction of [[0.85, 0.95, 1.4], [-1, 0.5, -1], [0, 0, 1], [1, 0, 0], [0, 1, 0.0001]]) {
    for (const dim of Object.values(layout(direction))) {
      assert.ok(outside(dim.at), `${dim.key} dentro da peça na vista ${direction}`);
      // A linha de cota (3ª linha) fica toda fora da peça.
      dim.segments[2].forEach((point) => assert.ok(outside(point), `${dim.key} cruza a peça`));
    }
  }
});

test("cantos do perfil lateral seguem as pontas cortadas do braço", () => {
  const corners = profileCorners([[0, 0], [300, 0], [314, 52], [14, 52]]);
  assert.deepEqual(corners, { bl: [0, 0], br: [300, 0], tl: [14, 52], tr: [314, 52] });
  // A cota de altura sai além da ponta mais longa (o topo, no corte de prumo).
  const height = dimensionLayout(corners, 12.5, dimensionModes([0.85, 0.95, 1.4]), 2).dims.find((dim) => dim.key === "height");
  assertPoint(height.at, [316, 26, 12.5]);
});

test("fitView e fitDistance lidam com nuvem vazia, ponto único e pontos colineares ao eixo da câmera sem NaN", () => {
  assert.equal(fitDistance([], [0.85, 0.95, 1.4]), 0);
  assert.deepEqual(fitView([], [0.85, 0.95, 1.4]), { target: [0, 0, 0], distance: 0 });

  for (const [points, direction] of [
    [[[0, 0, 0]], [0.85, 0.95, 1.4]],
    [[[15, -4, 8]], [0.85, 0.95, 1.4]],
    [[[0, 0, -10], [0, 0, 10]], [0, 0, 1]],
    [[[1, 1, 1], [3, 3, 3]], [1, 1, 1]],
  ]) {
    const distance = fitDistance(points, direction, { fovDeg: 32, aspect: 1.5, margin: 1.1 });
    assert.ok(Number.isFinite(distance) && distance >= 0, `fitDistance inválido: ${distance}`);
    const view = fitView(points, direction, { fovDeg: 32, aspect: 1.5, margin: 1.1 });
    assert.ok(Number.isFinite(view.distance) && view.distance >= 0, `fitView.distance inválido: ${view.distance}`);
    assert.equal(view.target.length, 3);
    assert.ok(view.target.every(Number.isFinite), `fitView.target com NaN: ${view.target}`);
  }
});

test("chamferPolygon ignora vértices consecutivos duplicados sem gerar NaN", () => {
  const withDupes = [[0, 0], [0, 0], [30, 0], [30, 40], [30, 40], [0, 40]];
  const cut = chamferPolygon(withDupes, 2);
  assert.equal(cut.length, 8);
  for (const [x, y] of cut) {
    assert.ok(Number.isFinite(x) && Number.isFinite(y), `vértice inválido: ${x}, ${y}`);
  }
  assert.ok(near(polygonArea(cut), 30 * 40 - 4));
});

test("quadriculado escala o passo acima de 200 cm para peças gigantes e devolve vazio com parâmetros não positivos", () => {
  assert.equal(gridCellCm(5000), 800);
  assert.equal(gridCellCm(10000), 1600);
  assert.deepEqual(gridSegments({ cellCm: 0, cells: 8, scale: 1 }), []);
  assert.deepEqual(gridSegments({ cellCm: -25, cells: 8, scale: 1 }), []);
  assert.deepEqual(gridSegments({ cellCm: 25, cells: 0, scale: 1 }), []);
  assert.deepEqual(gridSegments({ cellCm: 25, cells: -4, scale: 1 }), []);
  assert.deepEqual(gridSegments({ cellCm: 25, cells: 8, scale: 0 }), []);
  assert.deepEqual(gridSegments({ cellCm: 25, cells: 8, scale: -0.5 }), []);
  assert.deepEqual(gridSegments({}), []);
});

test("profileCorners devolve cantos finitos em zero quando o contorno está vazio", () => {
  for (const empty of [[], null, undefined]) {
    const corners = profileCorners(empty);
    assert.deepEqual(corners, { bl: [0, 0], br: [0, 0], tl: [0, 0], tr: [0, 0] });
    for (const point of Object.values(corners)) {
      assert.ok(point.every(Number.isFinite));
    }
  }
});
