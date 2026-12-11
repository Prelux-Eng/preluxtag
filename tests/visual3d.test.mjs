import test from "node:test";
import assert from "node:assert/strict";
import { pieceSection, polygonArea, sectionDimensionText, ARM_PLUMB_CUT_DEG } from "../dist/js/features/visual3d/section.js";
import { escapeXml, isoPoint, polygonPoints, prismFaces, sectionIsoSvg, boxFaces } from "../dist/js/features/visual3d/iso-svg.js";
import { calculateChannelMetrics } from "../dist/js/domain/channel-metrics.js";

const base = { lengthCm: 100, outerTopWidthCm: 40, outerHeightCm: 30, innerTopWidthCm: 30, innerHeightCm: 25 };

function relativeError(actual, expected) {
  return Math.abs(actual - expected) / Math.abs(expected);
}

test("área do contorno de cada calha bate com channel-metrics", () => {
  const exact = [
    { profile: "u_retangular", ...base },
    { profile: "trapezoidal", ...base, outerBottomWidthCm: 30, innerBottomWidthCm: 20 },
    { profile: "v", ...base, outerBottomWidthCm: 0, innerBottomWidthCm: 0 },
  ];
  for (const g of exact) {
    const section = pieceSection({ piece_kind: "calha", channelGeometry: g });
    const expected = calculateChannelMetrics(g).areaCm2;
    assert.ok(relativeError(polygonArea(section.outline), expected) < 1e-6, g.profile);
  }
  const approximate = [
    { profile: "semicircular", lengthCm: 100, outerRadiusCm: 20, innerRadiusCm: 15 },
    { profile: "semieliptica", ...base },
  ];
  for (const g of approximate) {
    const section = pieceSection({ piece_kind: "calha", channelGeometry: g });
    const expected = calculateChannelMetrics(g).areaCm2;
    assert.ok(relativeError(polygonArea(section.outline), expected) < 0.01, g.profile);
  }
});

test("calha personalizada usa o envelope externo e avisa que é aproximada", () => {
  const g = { profile: "personalizada", lengthCm: 100, outerTopWidthCm: 40, outerHeightCm: 30, netAreaCm2: 450 };
  const section = pieceSection({ piece_kind: "calha", channelGeometry: g });
  assert.equal(section.approximate, true);
  assert.equal(polygonArea(section.outline), 40 * 30);
});

test("calha não aproximada marca approximate como falso", () => {
  const section = pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular" } });
  assert.equal(section.approximate, false);
  assert.equal(section.kind, "calha");
  assert.equal(section.length, 100);
  assert.equal(section.width, 40);
  assert.equal(section.height, 30);
});

for (const kind of ["pilar", "viga", "braco"]) {
  test(`peça ${kind} mapeia X para largura, Z para altura e Y para comprimento`, () => {
    const snake = pieceSection({ piece_kind: kind, dimension_x_cm: 30, dimension_y_cm: 200, dimension_z_cm: 40 });
    const camel = pieceSection({ piece_kind: kind, dimensionXcm: 30, dimensionYcm: 200, dimensionZcm: 40 });
    for (const section of [snake, camel]) {
      assert.equal(section.width, 30);
      assert.equal(section.height, 40);
      assert.equal(section.length, 200);
      assert.equal(polygonArea(section.outline), 30 * 40);
      assert.equal(section.approximate, kind === "braco");
    }
  });
}

test("placa mapeia X para largura, Z para espessura e Y para altura", () => {
  const snake = pieceSection({ piece_kind: "placa", dimension_x_cm: 50, dimension_y_cm: 100, dimension_z_cm: 5 });
  const camel = pieceSection({ piece_kind: "placa", dimensionXcm: 50, dimensionYcm: 100, dimensionZcm: 5 });
  for (const section of [snake, camel]) {
    assert.equal(section.width, 50);
    assert.equal(section.height, 5);
    assert.equal(section.length, 100);
    assert.equal(polygonArea(section.outline), 50 * 5);
  }
});

test("texto das cotas muda entre placa e as demais peças", () => {
  const placa = pieceSection({ piece_kind: "placa", dimension_x_cm: 50, dimension_y_cm: 100, dimension_z_cm: 2.5 });
  assert.equal(sectionDimensionText(placa), "Largura 50 cm · altura 100 cm · espessura 2,5 cm");
  const viga = pieceSection({ piece_kind: "viga", dimension_x_cm: 30, dimension_y_cm: 200, dimension_z_cm: 40 });
  assert.equal(sectionDimensionText(viga), "Base 30 cm · altura 40 cm · comprimento 200 cm");
  assert.equal(sectionDimensionText(null), "");
});

test("seção devolve null quando falta, zera ou torna negativa uma medida", () => {
  assert.equal(pieceSection({ piece_kind: "pilar", dimension_x_cm: 30, dimension_z_cm: 40 }), null);
  assert.equal(pieceSection({ piece_kind: "pilar", dimension_x_cm: 0, dimension_y_cm: 200, dimension_z_cm: 40 }), null);
  assert.equal(pieceSection({ piece_kind: "viga", dimensionXcm: 30, dimensionYcm: -200, dimensionZcm: 40 }), null);
  assert.equal(pieceSection({ piece_kind: "placa", dimension_x_cm: 50, dimension_y_cm: 100 }), null);
});

test("calha inválida (interno não menor que externo) devolve null", () => {
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular", innerTopWidthCm: 45 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { lengthCm: 100, profile: "semicircular", outerRadiusCm: 15, innerRadiusCm: 20 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular", lengthCm: 0 } }), null);
});

test("retângulo gera 3 faces, a última é a tampa", () => {
  const faces = prismFaces([[-10, 0], [10, 0], [10, 20], [-10, 20]], 100);
  assert.equal(faces.length, 3);
  assert.equal(faces[faces.length - 1].cap, true);
});

test("calha U gera 6 faces visíveis incluindo a tampa", () => {
  const section = pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular" } });
  const faces = prismFaces(section.outline, section.length);
  assert.equal(faces.length, 6);
  assert.equal(faces.filter((face) => face.cap).length, 1);
  assert.equal(faces[faces.length - 1].cap, true);
});

test("faces são ordenadas por profundidade crescente com a tampa por último", () => {
  const section = pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular" } });
  const faces = prismFaces(section.outline, section.length).filter((face) => !face.cap);
  for (let index = 1; index < faces.length; index += 1) {
    assert.ok(faces[index - 1].depth <= faces[index].depth);
  }
});

test("prismFaces recusa contorno inválido ou comprimento não positivo", () => {
  assert.deepEqual(prismFaces([[0, 0], [1, 0]], 10), []);
  assert.deepEqual(prismFaces([[0, 0], [1, 0], [1, 1]], 0), []);
});

test("isoPoint projeta a origem em (0, 0) e o eixo z para cima", () => {
  assert.deepEqual(isoPoint([0, 0, 0]), [0, 0]);
  assert.equal(isoPoint([0, 0, 1])[1], -1);
});

test("polygonPoints gera pares x,y separados por espaço", () => {
  assert.equal(polygonPoints([[0, 0, 0]]), "0,0");
});

test("sectionIsoSvg vazio sem seção", () => {
  assert.equal(sectionIsoSvg(null), "");
});

test("sectionIsoSvg tem role img e aria-label escapado", () => {
  const section = pieceSection({ piece_kind: "pilar", dimension_x_cm: 30, dimension_y_cm: 200, dimension_z_cm: 40 });
  const svg = sectionIsoSvg(section, { title: "<&\">" });
  assert.match(svg, /role="img"/);
  assert.match(svg, /aria-label="&lt;&amp;&quot;&gt;"/);
  assert.match(svg, /<title>&lt;&amp;&quot;&gt;<\/title>/);
});

test("data-shortened aparece só quando o comprimento passa de 6× a maior medida", () => {
  const short = pieceSection({ piece_kind: "pilar", dimension_x_cm: 10, dimension_y_cm: 60, dimension_z_cm: 10 });
  const long = pieceSection({ piece_kind: "pilar", dimension_x_cm: 10, dimension_y_cm: 61, dimension_z_cm: 10 });
  assert.doesNotMatch(sectionIsoSvg(short), /data-shortened/);
  assert.match(sectionIsoSvg(long), /data-shortened="true"/);
});

test("escapeXml escapa &, <, >, aspas duplas e simples", () => {
  assert.equal(escapeXml(`& < > " '`), "&amp; &lt; &gt; &quot; &#39;");
  assert.equal(escapeXml(null), "");
});

test("boxFaces devolve topo, direita e esquerda da caixa", () => {
  const faces = boxFaces([0, 0, 0], [1, 2, 3]);
  assert.equal(faces.top.length, 4);
  assert.equal(faces.right.length, 4);
  assert.equal(faces.left.length, 4);
  assert.deepEqual(faces.top[0], [0, 0, 3]);
});

test("braço mantém a seção da forma fixa: perfil com área Y × Z e pontas no prumo", () => {
  const s = pieceSection({ piece_kind: "braco", dimension_x_cm: 25, dimension_y_cm: 300, dimension_z_cm: 52 });
  const shift = 52 * Math.tan((ARM_PLUMB_CUT_DEG * Math.PI) / 180);
  assert.equal(s.approximate, true);
  assert.equal(polygonArea(s.outline), 25 * 52);
  // O volume do desenho é o do cadastro: área lateral Y × Z vezes a base X.
  assert.ok(relativeError(polygonArea(s.sideOutline), 300 * 52) < 1e-9);
  const [a, b, c, d] = s.sideOutline;
  assert.deepEqual(a, [0, 0]);
  assert.deepEqual(b, [300, 0]);
  assert.equal(c[1], 52);
  assert.equal(d[1], 52);
  // Topo do mesmo tamanho que o fundo e as duas pontas paralelas.
  assert.ok(Math.abs(c[0] - d[0] - 300) < 1e-9);
  assert.ok(Math.abs(c[0] - b[0] - (d[0] - a[0])) < 1e-9);
  assert.ok(Math.abs(d[0] - shift) < 1e-9);
  assert.ok(s.chamfer > 0);
  assert.ok(sectionIsoSvg(s).includes("<polygon"));
});

test("furos do braço ficam dentro do perfil, perto da ponta da cumeeira", () => {
  const s = pieceSection({ piece_kind: "braco", x: 25, y: 400, z: 35 });
  const tan = Math.tan((ARM_PLUMB_CUT_DEG * Math.PI) / 180);
  assert.equal(s.holes.length, 2);
  for (const { u, v, r } of s.holes) {
    assert.ok(v - r > 0 && v + r < 35);
    // Na altura do furo, o perfil vai de v·tg(15°) até 400 + v·tg(15°).
    assert.ok(u - r > v * tan && u + r < 400 + v * tan);
    assert.ok(u > 400 / 2);
  }
  // Braço curto ou baixo demais não leva furo.
  assert.deepEqual(pieceSection({ piece_kind: "braco", x: 25, y: 60, z: 35 }).holes, []);
  assert.deepEqual(pieceSection({ piece_kind: "braco", x: 25, y: 400, z: 15 }).holes, []);
});

test("pilar, viga e placa têm chanfro e calha não", () => {
  for (const kind of ["pilar", "viga", "placa"]) {
    const section = pieceSection({ piece_kind: kind, x: 30, y: 200, z: 40 });
    assert.ok(section.chamfer > 0 && section.chamfer <= 2, kind);
  }
  const thin = pieceSection({ piece_kind: "placa", x: 100, y: 200, z: 1.2 });
  assert.ok(thin.chamfer <= 1.2 / 4);
  const calha = pieceSection({ piece_kind: "calha", channelGeometry: { ...base, profile: "u_retangular" } });
  assert.equal(calha.chamfer, undefined);
});

test("pieceSection devolve null para entrada nula ou indefinida", () => {
  assert.equal(pieceSection(null), null);
  assert.equal(pieceSection(undefined), null);
});

test("calha trapezoidal recusa base nula ou vazia, alargada para baixo ou com paredes cruzadas", () => {
  const trap = { ...base, profile: "trapezoidal", outerBottomWidthCm: 30, innerBottomWidthCm: 20 };
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: null } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: "" } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, innerBottomWidthCm: null } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, innerBottomWidthCm: "" } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: 45 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: 35, innerBottomWidthCm: 32 } }), null);
  // No fundo da calha (altura interna 25 de 30), a largura externa é 40 + (10 - 40) * 25 / 30 = 15 cm.
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: 10, innerBottomWidthCm: 20 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...trap, outerBottomWidthCm: 10, innerBottomWidthCm: 15 } }), null);
});

test("calha personalizada recusa área líquida ausente, não positiva ou maior que o envelope", () => {
  const custom = { profile: "personalizada", lengthCm: 100, outerTopWidthCm: 40, outerHeightCm: 30 };
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: custom }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...custom, netAreaCm2: 0 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...custom, netAreaCm2: -50 } }), null);
  assert.equal(pieceSection({ piece_kind: "calha", channelGeometry: { ...custom, netAreaCm2: 40 * 30 + 1 } }), null);
});

test("sectionIsoSvg emite variáveis CSS de concreto e borda para seguir o tema", () => {
  const section = pieceSection({ piece_kind: "pilar", dimension_x_cm: 30, dimension_y_cm: 200, dimension_z_cm: 40 });
  const svg = sectionIsoSvg(section);
  assert.match(svg, /var\(--piece3d-concrete/);
  assert.match(svg, /var\(--piece3d-edge/);
});
