/* Linha de produção em vista isométrica (SVG puro, sem DOM).
 * Cada estação é uma plataforma sobre uma esteira; as peças viram blocos
 * empilhados (grade 3 × 3, até 2 camadas). Estilo todo por classes CSS.
 */
import { boxFaces, escapeXml, isoPoint, polygonPoints } from "./iso-svg.js";

const PAD = 110;
const PAD_H = 6;
const SPACING = 130; // distância entre plataformas, para não se tocarem
const UNIT = 22;
const UNIT_H = 14;
const CELL = 30;
const GRID_OFFSET = 10;
const PER_LAYER = 9;
const MAX_UNITS = PER_LAYER * 2;
const BELT_HALF = 30;
const MARGIN = 12;

const TONES = new Set(["bad", "warn", "good"]);

function round(value) {
  return Math.round(value * 100) / 100;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

function countText(total, late) {
  const base = plural(total, "peça", "peças");
  return late > 0 ? `${base}, ${plural(late, "atrasada", "atrasadas")}` : base;
}

function toNumber(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function textEl(className, x, y, text, bounds, size) {
  const sx = round(x);
  const sy = round(y);
  const half = (String(text).length * size * 0.55) / 2;
  bounds.push([sx - half, sy - size], [sx + half, sy + 4]);
  return `<text class="${className}" x="${sx}" y="${sy}" text-anchor="middle">${escapeXml(text)}</text>`;
}

function unitSvg(unit, index, origin, bounds) {
  const layer = Math.floor(index / PER_LAYER);
  const cell = index % PER_LAYER;
  const x = origin[0] + GRID_OFFSET + (cell % 3) * CELL;
  const y = origin[1] + GRID_OFFSET + Math.floor(cell / 3) * CELL;
  const z = PAD_H + layer * UNIT_H;
  const faces = boxFaces([x, y, z], [UNIT, UNIT, UNIT_H]);
  const tone = TONES.has(unit?.tone) ? unit.tone : "none";
  for (const face of Object.values(faces)) bounds.push(...face.map(isoPoint));
  return {
    depth: x + y + z,
    markup: `<g class="line-unit tone-${tone}"><title>${escapeXml(unit?.title)}</title>`
      + `<polygon class="line-unit-left" points="${polygonPoints(faces.left)}" />`
      + `<polygon class="line-unit-right" points="${polygonPoints(faces.right)}" />`
      + `<polygon class="line-unit-top" points="${polygonPoints(faces.top)}" /></g>`,
  };
}

function stationSvg(station, index, bounds) {
  const origin = [index * SPACING, -index * SPACING, 0];
  const units = Array.isArray(station?.units) ? station.units : [];
  const total = units.length;
  const late = toNumber(station?.late);
  const label = String(station?.label ?? "");
  const summary = `${label}: ${countText(total, late)}`;

  const pad = boxFaces(origin, [PAD, PAD, PAD_H]);
  for (const face of Object.values(pad)) bounds.push(...face.map(isoPoint));

  const drawn = units
    .slice(0, MAX_UNITS)
    .map((unit, i) => unitSvg(unit, i, origin, bounds))
    .sort((a, b) => a.depth - b.depth)
    .map((item) => item.markup)
    .join("");

  const [centerX] = isoPoint([origin[0] + PAD / 2, origin[1] + PAD / 2, 0]);
  const frontY = isoPoint([origin[0] + PAD, origin[1] + PAD, 0])[1];
  let extra = "";
  if (total > MAX_UNITS) {
    const [moreX, moreY] = isoPoint([origin[0] + PAD, origin[1], PAD_H + 2 * UNIT_H + 10]);
    extra = textEl("line-more", moreX + 4, moreY, `+${total - MAX_UNITS}`, bounds, 14);
  }
  const labels = textEl("line-label", centerX, frontY + 22, label, bounds, 13)
    + textEl("line-count", centerX, frontY + 40, countText(total, late), bounds, 12);

  return {
    depth: origin[0] + origin[1],
    markup: `<g class="line-station" data-line-station="${escapeXml(station?.key)}" role="button" tabindex="0" aria-label="${escapeXml(summary)}">`
      + `<title>${escapeXml(summary)}</title>`
      + `<polygon class="line-pad-side" points="${polygonPoints(pad.left)}" />`
      + `<polygon class="line-pad-side" points="${polygonPoints(pad.right)}" />`
      + `<polygon class="line-pad-top" points="${polygonPoints(pad.top)}" />`
      + `${drawn}${extra}${labels}</g>`,
  };
}

/**
 * SVG da linha de produção. `stations` em ordem física, da esquerda para a
 * direita. Sem estações devolve string vazia.
 */
export function productionLineSvg(stations, { title = "Linha de produção" } = {}) {
  if (!Array.isArray(stations) || stations.length === 0) return "";
  const bounds = [];

  // Esteira: faixa plana ao longo da linha que passa pelo centro das plataformas.
  const x0 = -25;
  const x1 = (stations.length - 1) * SPACING + PAD + 25;
  const mid = PAD;
  const belt = [
    [x0, mid - BELT_HALF - x0, 1], [x1, mid - BELT_HALF - x1, 1],
    [x1, mid + BELT_HALF - x1, 1], [x0, mid + BELT_HALF - x0, 1],
  ];
  bounds.push(...belt.map(isoPoint));

  const items = stations
    .map((station, index) => stationSvg(station, index, bounds))
    .sort((a, b) => a.depth - b.depth);

  const xs = bounds.map(([x]) => x);
  const ys = bounds.map(([, y]) => y);
  const minX = Math.min(...xs) - MARGIN;
  const minY = Math.min(...ys) - MARGIN;
  const width = Math.max(...xs) + MARGIN - minX;
  const height = Math.max(...ys) + MARGIN - minY;
  const viewBox = [minX, minY, width, height].map(round).join(" ");
  const safeTitle = escapeXml(title);

  return `<svg class="production-line-svg" role="group" aria-label="${safeTitle}" viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg">`
    + `<title>${safeTitle}</title>`
    + `<polygon class="line-belt" points="${polygonPoints(belt)}" />`
    + items.map((item) => item.markup).join("")
    + "</svg>";
}
