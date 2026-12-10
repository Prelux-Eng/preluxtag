import test from "node:test";
import assert from "node:assert/strict";
import { productionLineSvg } from "../dist/js/features/visual3d/production-line.js";

const units = (n, tone = "") => Array.from({ length: n }, (_, i) => ({ tone, title: `Peça ${i + 1}` }));
const count = (text, re) => (text.match(re) || []).length;

test("uma estação por item, na ordem recebida", () => {
  const svg = productionLineSvg([
    { key: "a", label: "A", units: [] },
    { key: "b", label: "B", units: [] },
    { key: "c", label: "C", units: [] },
  ]);
  const keys = [...svg.matchAll(/data-line-station="([^"]*)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["a", "b", "c"]);
  assert.match(svg, /^<svg class="production-line-svg"/);
});

test("aria-label com singular, plural e atrasadas", () => {
  const svg = productionLineSvg([
    { key: "a", label: "Cura", units: units(1) },
    { key: "b", label: "Preparação", units: units(3), late: 1 },
    { key: "c", label: "Inspeção", units: units(2), late: 2 },
    { key: "d", label: "Prontas" },
  ]);
  assert.match(svg, /aria-label="Cura: 1 peça"/);
  assert.match(svg, /aria-label="Preparação: 3 peças, 1 atrasada"/);
  assert.match(svg, /aria-label="Inspeção: 2 peças, 2 atrasadas"/);
  assert.match(svg, /aria-label="Prontas: 0 peças"/);
  assert.match(svg, /<text class="line-count"[^>]*>3 peças, 1 atrasada<\/text>/);
});

test("mais de 18 peças mostram +N e no máximo 18 blocos", () => {
  const svg = productionLineSvg([{ key: "a", label: "A", units: units(25) }]);
  assert.equal(count(svg, /class="line-unit /g), 18);
  assert.match(svg, /class="line-more"[^>]*>\+7</);
  const exact = productionLineSvg([{ key: "a", label: "A", units: units(18) }]);
  assert.equal(count(exact, /class="line-unit /g), 18);
  assert.doesNotMatch(exact, /line-more/);
});

test("escapa <, & e aspas em títulos e rótulos", () => {
  const svg = productionLineSvg(
    [{ key: 'k"1', label: 'A & <B> "x"', units: [{ tone: "bad", title: 'P<1> & "q"' }] }],
    { title: 'L & "t" <x>' },
  );
  assert.doesNotMatch(svg, /<B>|<1>|<x>/);
  assert.match(svg, /A &amp; &lt;B&gt; &quot;x&quot;/);
  assert.match(svg, /P&lt;1&gt; &amp; &quot;q&quot;/);
  assert.match(svg, /data-line-station="k&quot;1"/);
  assert.match(svg, /aria-label="L &amp; &quot;t&quot; &lt;x&gt;"/);
});

test("classes de tom, com vazio virando tone-none", () => {
  const svg = productionLineSvg([{
    key: "a",
    label: "A",
    units: [
      { tone: "bad", title: "1" },
      { tone: "warn", title: "2" },
      { tone: "good", title: "3" },
      { tone: "", title: "4" },
    ],
  }]);
  for (const tone of ["bad", "warn", "good", "none"]) {
    assert.equal(count(svg, new RegExp(`class="line-unit tone-${tone}"`, "g")), 1);
  }
  assert.equal(count(svg, /class="line-unit-top"/g), 4);
  assert.equal(count(svg, /class="line-unit-left"/g), 4);
  assert.equal(count(svg, /class="line-unit-right"/g), 4);
});

test("sem estações devolve string vazia", () => {
  assert.equal(productionLineSvg([]), "");
  assert.equal(productionLineSvg(undefined), "");
});

test("viewBox tem 4 números finitos e largura/altura positivas", () => {
  const svg = productionLineSvg([
    { key: "a", label: "A", units: units(5) },
    { key: "b", label: "B", units: units(30) },
  ]);
  const box = svg.match(/viewBox="([^"]+)"/)[1].split(" ").map(Number);
  assert.equal(box.length, 4);
  assert.ok(box.every(Number.isFinite));
  assert.ok(box[2] > 0 && box[3] > 0);
});
