/*
 * Identificação por unidade nas etiquetas de produção PRELUX.
 * Formato: <SIGLA><UNIDADE> - <SEÇÃO> (ex.: P01 - 30×30, PC02 - 200×100×15).
 */

export const PIECE_KIND_PREFIXES = Object.freeze({
  pilar: "P",
  viga: "V",
  braco: "B",
  calha: "C",
  placa: "PC",
});

function normalizeText(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function formatDimension(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) return "";
  return new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 }).format(number);
}

export function inferPieceKind(record = {}) {
  const direct = normalizeText(record.piece_kind ?? record.pieceKind);
  if (Object.hasOwn(PIECE_KIND_PREFIXES, direct)) return direct;
  const name = normalizeText(record.piece_name ?? record.pieceName ?? record.name);
  if (name.startsWith("pilar")) return "pilar";
  if (name.startsWith("viga")) return "viga";
  if (name.startsWith("braco")) return "braco";
  if (name.startsWith("calha")) return "calha";
  if (name.startsWith("placa")) return "placa";
  return "";
}

export function extractUnitNumber(record = {}) {
  const direct = Number(record.unit_sequence ?? record.unitSequence);
  if (Number.isInteger(direct) && direct > 0) return direct;
  const code = String(record.label_code ?? record.labelCode ?? "").trim();
  const match = /-(\d+)$/.exec(code);
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export function formatLabelSection(record = {}, kind = inferPieceKind(record)) {
  const direct = String(record.piece_section ?? record.pieceSection ?? "").trim();
  if (direct) return direct;

  const x = formatDimension(record.dimension_x_cm ?? record.dimensionXcm);
  const y = formatDimension(record.dimension_y_cm ?? record.dimensionYcm);
  const z = formatDimension(record.dimension_z_cm ?? record.dimensionZcm);
  if (kind === "placa" && x && y && z) return `${x}×${y}×${z}`;
  if (x && z) return `${x}×${z}`;

  const num = "\\d+(?:[.,]\\d+)*";
  const name = String(record.piece_name ?? record.pieceName ?? record.name ?? "").trim();
  const nameTriple = new RegExp(`(${num}\\s*[×xX]\\s*${num}\\s*[×xX]\\s*${num})\\s*$`).exec(name);
  if (kind === "placa" && nameTriple) return nameTriple[1].replace(/\s*[×xX]\s*/g, "×");
  const namePair = new RegExp(`(${num}\\s*[×xX]\\s*${num})\\s*$`).exec(name);
  if (namePair) return namePair[1].replace(/\s*[×xX]\s*/g, "×");

  const details = String(record.piece_dimensions ?? record.pieceDimensions ?? "").trim();
  const sectionMatch = new RegExp(`se[cç][aã]o\\s+(${num}\\s*[×xX]\\s*${num})`, "i").exec(details);
  if (sectionMatch) return sectionMatch[1].replace(/\s*[×xX]\s*/g, "×");
  const plateMatch = new RegExp(
    `largura\\s+(${num})\\s*cm\\s*·\\s*altura\\s+(${num})\\s*cm\\s*·\\s*espessura\\s+(${num})\\s*cm`,
    "i",
  ).exec(details);
  if (plateMatch) return `${plateMatch[1]}×${plateMatch[2]}×${plateMatch[3]}`;

  return "";
}

export function formatProductionLabelId(record = {}) {
  if (!record || typeof record !== "object") return "—";
  const kind = inferPieceKind(record);
  const prefix = PIECE_KIND_PREFIXES[kind] || "";
  const unit = extractUnitNumber(record);
  const unitToken = unit ? String(unit).padStart(2, "0") : "";
  const section = formatLabelSection(record, kind);

  if (prefix) {
    const code = `${prefix}${unitToken}`;
    return section ? `${code} - ${section}` : code;
  }

  const fallbackName = String(record.piece_name ?? record.pieceName ?? record.label_code ?? "").trim();
  if (fallbackName && unitToken) return `${fallbackName} - ${unitToken}`;
  return fallbackName || "—";
}
