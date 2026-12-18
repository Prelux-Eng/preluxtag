import test from "node:test";
import assert from "node:assert/strict";
import { formatProductionLabelId } from "../dist/js/domain/label-identity.js";
import { formatPieceSection } from "../supabase/functions/_shared/piece-naming.js";

test("formata ID por unidade e seção para todos os tipos de peça", () => {
  assert.equal(formatProductionLabelId({
    piece_kind: "pilar",
    unit_sequence: 1,
    piece_section: "30×30",
    piece_name: "Pilar 30×30",
  }), "P01 - 30×30");

  assert.equal(formatProductionLabelId({
    piece_kind: "viga",
    unit_sequence: 2,
    piece_section: "20×40",
    piece_name: "Viga 20×40",
  }), "V02 - 20×40");

  assert.equal(formatProductionLabelId({
    piece_kind: "braco",
    unit_sequence: 7,
    piece_section: "30×25",
    piece_name: "Braço 30×25",
  }), "B07 - 30×25");

  assert.equal(formatProductionLabelId({
    piece_kind: "calha",
    unit_sequence: 12,
    piece_section: "40×30",
    piece_name: "Calha U retangular 40×30",
  }), "C12 - 40×30");

  assert.equal(formatProductionLabelId({
    piece_kind: "placa",
    unit_sequence: 3,
    piece_section: "200×100×15",
    piece_name: "Placa 200×100×15",
  }), "PC03 - 200×100×15");
});

test("funciona com fallback quando o backend envia apenas piece_name, piece_dimensions e label_code", () => {
  assert.equal(formatProductionLabelId({
    unit_sequence: 1,
    piece_name: "Pilar 30×30",
    piece_dimensions: "Seção 30×30 cm · comprimento 500 cm",
  }), "P01 - 30×30");

  assert.equal(formatProductionLabelId({
    unit_sequence: 4,
    piece_name: "Calha Trapezoidal 45,5×30",
    piece_dimensions: "Seção 45,5×30 cm · comprimento 300 cm",
  }), "C04 - 45,5×30");

  assert.equal(formatProductionLabelId({
    unit_sequence: 100,
    piece_name: "Placa 200×100×15",
    piece_dimensions: "Largura 200 cm · altura 100 cm · espessura 15 cm",
  }), "PC100 - 200×100×15");

  assert.equal(formatProductionLabelId({
    label_code: "9077876951-I01-BRA-005",
    piece_name: "Braço 30×25",
  }), "B05 - 30×25");
});

test("mantém fallback seguro para peças legadas sem tipo reconhecido", () => {
  assert.equal(formatProductionLabelId({
    unit_sequence: 2,
    piece_name: "Peça especial",
  }), "Peça especial - 02");

  assert.equal(formatProductionLabelId({
    piece_kind: "pilar",
    unit_sequence: 1,
  }), "P01");
});

test("formatPieceSection formata seção de peças lineares e placas", () => {
  assert.equal(formatPieceSection({ piece_kind: "pilar", dimension_x_cm: 30, dimension_y_cm: 500, dimension_z_cm: 30 }), "30×30");
  assert.equal(formatPieceSection({ piece_kind: "placa", dimension_x_cm: 200, dimension_y_cm: 100, dimension_z_cm: 15 }), "200×100×15");
  assert.equal(formatPieceSection({ piece_kind: "calha", dimension_x_cm: 40.5, dimension_y_cm: 300, dimension_z_cm: 30 }), "40,5×30");
});
