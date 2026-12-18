import { CHANNEL_PROFILES } from "./channel-metrics.js";
const PIECE_KIND_LABELS = {
  braco: "Braço",
  pilar: "Pilar",
  viga: "Viga",
  placa: "Placa",
  calha: "Calha",
};

function formatDimension(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(number);
}

function fallbackPieceName(piece, kindLabel) {
  const candidate = [piece.display_name, piece.piece_name, piece.name]
    .map((value) => String(value || "").trim())
    .find((value) => value && !/^\d+$/.test(value));
  return candidate || kindLabel || "Peça";
}

/** Nome legível da peça. O código sequencial continua reservado aos vínculos internos. */
export function formatPieceName(piece = {}) {
  const kind = String(piece.piece_kind || piece.pieceKind || "").toLowerCase();
  const kindLabel = PIECE_KIND_LABELS[kind];
  const x = formatDimension(piece.dimension_x_cm ?? piece.dimensionXcm);
  const y = formatDimension(piece.dimension_y_cm ?? piece.dimensionYcm);
  const z = formatDimension(piece.dimension_z_cm ?? piece.dimensionZcm);
  if (!kindLabel || !x || !y || !z) {
    return fallbackPieceName(piece, kindLabel);
  }
  const profile = piece.custom_fields?.channelGeometry?.profile;
  if (kind === "calha") return `Calha ${CHANNEL_PROFILES[profile] || ""} ${x}×${z}`.replace(/ +/g," ");
  return kind === "placa" ? `${kindLabel} ${x}×${y}×${z}` : `${kindLabel} ${x}×${z}`;
}

/** Seção da peça (ou largura × altura × espessura para placas). */
export function formatPieceSection(piece = {}) {
  const kind = String(piece.piece_kind || piece.pieceKind || "").toLowerCase();
  const x = formatDimension(piece.dimension_x_cm ?? piece.dimensionXcm);
  const y = formatDimension(piece.dimension_y_cm ?? piece.dimensionYcm);
  const z = formatDimension(piece.dimension_z_cm ?? piece.dimensionZcm);
  if (kind === "placa" && x && y && z) return `${x}×${y}×${z}`;
  if (x && z) return `${x}×${z}`;
  return "";
}

/** Complemento que deixa distinguíveis seções iguais com comprimentos diferentes. */
export function formatPieceDetails(piece = {}) {
  const kind = String(piece.piece_kind || piece.pieceKind || "").toLowerCase();
  const x = formatDimension(piece.dimension_x_cm ?? piece.dimensionXcm);
  const y = formatDimension(piece.dimension_y_cm ?? piece.dimensionYcm);
  const z = formatDimension(piece.dimension_z_cm ?? piece.dimensionZcm);
  if (!x || !y || !z) return String(piece.dimensions || "").trim();
  if (kind === "placa") return `Largura ${x} cm · altura ${y} cm · espessura ${z} cm`;
  return `Seção ${x}×${z} cm · comprimento ${y} cm`;
}
