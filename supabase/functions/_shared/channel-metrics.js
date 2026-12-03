/* Calhas de seção constante. Medidas em cm; área líquida em cm²; volume em m³.
 * As dimensões internas representam o vazio e nunca entram como concreto.
 * Perfis especiais usam área líquida obtida do desenho, sem inventar espessuras.
 */
import { EngineeringValidationError } from "./engineering-domain.js";

export const CHANNEL_PROFILES = Object.freeze({
  u_retangular: "U retangular",
  trapezoidal: "Trapezoidal",
  v: "V triangular",
  semicircular: "Semicircular",
  semieliptica: "Semielíptica",
  personalizada: "Seção especial por área líquida",
});

export const CHANNEL_FIELDS = Object.freeze({
  lengthCm: "Comprimento (cm)", outerTopWidthCm: "Base externa / largura superior (cm)",
  outerHeightCm: "Altura externa (cm)", innerTopWidthCm: "Largura superior do vão (cm)",
  innerHeightCm: "Profundidade do vão (cm)", outerBottomWidthCm: "Base inferior externa (cm)",
  innerBottomWidthCm: "Base inferior do vão (cm)", outerRadiusCm: "Raio externo (cm)",
  innerRadiusCm: "Raio interno (cm)", netAreaCm2: "Área líquida de concreto do desenho (cm²)",
});

export function channelFieldKeys(profile) {
  if (profile === "semicircular") return ["lengthCm", "outerRadiusCm", "innerRadiusCm"];
  if (profile === "personalizada") return ["lengthCm", "outerTopWidthCm", "outerHeightCm", "netAreaCm2"];
  const keys = ["lengthCm", "outerTopWidthCm", "outerHeightCm", "innerTopWidthCm", "innerHeightCm"];
  return profile === "trapezoidal" ? [...keys, "outerBottomWidthCm", "innerBottomWidthCm"] : keys;
}

export function normalizeChannelGeometry(input) {
  calculateChannelMetrics(input);
  return Object.fromEntries([["profile", input.profile], ...channelFieldKeys(input.profile).map((key) => [key, Number(input[key])])]);
}

function positive(value, label) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 1_000_000) {
    throw new EngineeringValidationError(`${label} deve ser positivo e no máximo 1.000.000.`);
  }
  return number;
}

function nonnegative(value, label) {
  const number = Number(value);
  if (value === null || value === undefined || value === "" || !Number.isFinite(number) || number < 0 || number > 1_000_000) {
    throw new EngineeringValidationError(`${label} deve ser informado e não pode ser negativo.`);
  }
  return number;
}

/** Altura/base externas e internas são tomadas na mesma orientação do desenho. */
export function calculateChannelMetrics(input = {}) {
  const profile = input.profile;
  if (!Object.hasOwn(CHANNEL_PROFILES, profile)) throw new EngineeringValidationError("Selecione um perfil válido de calha.");
  const lengthCm = positive(input.lengthCm, "Comprimento em cm");
  const densityKgM3 = positive(input.concreteDensityKgM3 ?? 2500, "Densidade em kg/m³");
  let areaCm2;
  let outerAreaCm2 = null;
  let innerAreaCm2 = null;
  if (profile === "personalizada") {
    areaCm2 = positive(input.netAreaCm2, "Área líquida de concreto em cm²");
    const envelopeArea = positive(input.outerTopWidthCm, "Base externa") * positive(input.outerHeightCm, "Altura externa");
    if (areaCm2 > envelopeArea) throw new EngineeringValidationError("A área líquida não pode ultrapassar a área externa da seção.");
  } else if (profile === "semicircular") {
    const outerRadius = positive(input.outerRadiusCm, "Raio externo");
    const innerRadius = positive(input.innerRadiusCm, "Raio interno");
    if (innerRadius >= outerRadius) throw new EngineeringValidationError("O raio interno precisa ser menor que o externo.");
    outerAreaCm2 = Math.PI * outerRadius ** 2 / 2;
    innerAreaCm2 = Math.PI * innerRadius ** 2 / 2;
    areaCm2 = outerAreaCm2 - innerAreaCm2;
  } else {
    const outerTop = positive(input.outerTopWidthCm, "Base superior externa");
    const outerHeight = positive(input.outerHeightCm, "Altura externa");
    const innerTop = positive(input.innerTopWidthCm, "Base superior interna");
    const innerHeight = positive(input.innerHeightCm, "Altura interna");
    if (innerTop >= outerTop || innerHeight >= outerHeight) {
      throw new EngineeringValidationError("A base e a altura internas precisam ser menores que as externas.");
    }
    if (profile === "u_retangular") {
      outerAreaCm2 = outerTop * outerHeight;
      innerAreaCm2 = innerTop * innerHeight;
    } else if (profile === "semieliptica") {
      // Largura = eixo completo horizontal; altura = semieixo vertical.
      outerAreaCm2 = Math.PI * outerTop * outerHeight / 4;
      innerAreaCm2 = Math.PI * innerTop * innerHeight / 4;
    } else {
      const outerBottom = profile === "v" ? 0 : nonnegative(input.outerBottomWidthCm, "Base inferior externa");
      const innerBottom = profile === "v" ? 0 : nonnegative(input.innerBottomWidthCm, "Base inferior interna");
      if (outerBottom > outerTop || innerBottom > innerTop) {
        throw new EngineeringValidationError("As bases inferiores não podem ultrapassar as superiores neste perfil. Use seção especial para outro desenho.");
      }
      // O vão é centrado e alinhado ao topo. Testa contenção na cota do seu fundo.
      const outerWidthAtInnerBottom = outerTop + (outerBottom - outerTop) * innerHeight / outerHeight;
      if (innerBottom >= outerWidthAtInnerBottom) {
        throw new EngineeringValidationError("O vazio interno ultrapassa o perfil externo na altura do fundo.");
      }
      outerAreaCm2 = (outerTop + outerBottom) * outerHeight / 2;
      innerAreaCm2 = (innerTop + innerBottom) * innerHeight / 2;
    }
    areaCm2 = outerAreaCm2 - innerAreaCm2;
  }
  const volumeCm3 = areaCm2 * lengthCm;
  const volumeM3 = volumeCm3 / 1_000_000;
  const weightKg = volumeM3 * densityKgM3;
  if (![areaCm2, volumeCm3, volumeM3, weightKg].every((number) => Number.isFinite(number) && number > 0)) {
    throw new EngineeringValidationError("O perfil precisa resultar em volume positivo de concreto.");
  }
  return { profile, areaCm2, outerAreaCm2, innerAreaCm2, lengthCm, volumeCm3, volumeM3, weightKg, densityKgM3 };
}
