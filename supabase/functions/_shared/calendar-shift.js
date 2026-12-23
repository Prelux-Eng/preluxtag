/*
 * Adia a produção já iniciada quando o calendário perde dias ou capacidade.
 *
 * Regras combinadas com a fábrica:
 * - etapas concluídas ficam como estão;
 * - a etapa em andamento continua e termina depois, pelo número de dias perdidos;
 * - as etapas seguintes vão para os próximos dias úteis com capacidade;
 * - nenhuma etapa é antecipada.
 *
 * O módulo é puro: recebe o calendário novo, as unidades dos pedidos iniciados e
 * a carga fixa de outros pedidos, e devolve as novas datas e horários. Os
 * horários seguem as mesmas regras do gatilho validate_production_order_step.
 */
import { addDays } from "./date-utils.js";
import { dateInTimeZone, zonedDateTimeToUtc } from "./production-phases.js";

export class CalendarShiftError extends Error {
  constructor(message, status = 422) {
    super(message);
    this.name = "CalendarShiftError";
    this.status = status;
  }
}

const FINISHED_UNIT = new Set(["done", "pronta"]);
const INACTIVE_UNIT = new Set(["cancelled", "scrapped"]);

function brDate(date) {
  const [year, month, day] = String(date).split("-");
  return `${day}/${month}/${year}`;
}

function addMinutes(instant, minutes) {
  return new Date(Date.parse(instant) + minutes * 60_000).toISOString();
}

function sameInstant(left, right) {
  if (!left || !right) return left === right;
  return Date.parse(left) === Date.parse(right);
}

function calendarIndex(calendarDays) {
  const byDate = new Map();
  let lastDate = null;
  for (const day of calendarDays || []) {
    const capacity = Number(day.capacity_minutes ?? day.capacityMinutes ?? 0);
    const working = Boolean(day.is_working ?? day.isWorking) && Number.isInteger(capacity) && capacity > 0;
    byDate.set(day.date, { working, capacity: working ? capacity : 0 });
    if (!lastDate || day.date > lastDate) lastDate = day.date;
  }
  const isWorking = (date) => byDate.get(date)?.working === true;
  const capacityOf = (date) => byDate.get(date)?.capacity ?? 0;
  const firstWorkingOnOrAfter = (date) => {
    if (!lastDate) return null;
    for (let current = date; current <= lastDate; current = addDays(current, 1)) {
      if (isWorking(current)) return current;
    }
    return null;
  };
  // Conta o próprio dia inicial, se for útil: o n-ésimo dia útil a partir dele.
  const nthWorkingFrom = (date, count) => {
    let found = 0;
    if (!lastDate) return null;
    for (let current = date; current <= lastDate; current = addDays(current, 1)) {
      if (isWorking(current)) found += 1;
      if (found === count) return current;
    }
    return null;
  };
  const workingAfter = (date, count) => nthWorkingFrom(addDays(date, 1), count);
  const countWorking = (start, end) => {
    let found = 0;
    for (let current = start; current <= end; current = addDays(current, 1)) {
      if (isWorking(current)) found += 1;
    }
    return found;
  };
  const has = (date) => byDate.has(date);
  return { has, isWorking, capacityOf, firstWorkingOnOrAfter, nthWorkingFrom, workingAfter, countWorking, lastDate };
}

function activeStep(unit, kind) {
  return (unit.steps || []).find((step) => step.stepKind === kind && step.status !== "cancelled") || null;
}

function castingIsFixed(unit) {
  const casting = activeStep(unit, "concretagem");
  return FINISHED_UNIT.has(unit.status) || !casting || casting.status === "done" || !casting.plannedStartAt;
}

/**
 * Calcula o adiamento das unidades de pedidos com produção iniciada.
 *
 * @param {object} input
 * @param {Array} input.calendarDays calendário já com a atividade nova.
 * @param {Array} input.units unidades dos pedidos iniciados, com as etapas.
 * @param {Array} input.fixedLoads minutos de concretagem de outros pedidos que não mudam.
 * @param {string} input.timeZone fuso da fábrica.
 * @param {Set<string>|null} input.changedDates dias que a atividade altera. Só as
 *   etapas nesses dias, e as que dependem delas, mudam; sem a lista, todos contam.
 */
export function planCalendarShifts({
  calendarDays,
  units = [],
  fixedLoads = [],
  timeZone = "America/Sao_Paulo",
  changedDates = null,
}) {
  const calendar = calendarIndex(calendarDays);
  const isChanged = (date) => !changedDates || changedDates.has(date);
  const rangeChanged = (start, end) => {
    if (!changedDates) return true;
    for (let date = start; date <= end; date = addDays(date, 1)) if (changedDates.has(date)) return true;
    return false;
  };
  const used = new Map();
  const reserve = (date, minutes) => used.set(date, (used.get(date) || 0) + minutes);
  for (const load of fixedLoads) {
    const minutes = Number(load.minutes);
    if (load.date && Number.isFinite(minutes) && minutes > 0) reserve(load.date, minutes);
  }

  const active = units.filter((unit) => !INACTIVE_UNIT.has(unit.status));
  const fixedUnits = active.filter(castingIsFixed);
  const movable = active.filter((unit) => !castingIsFixed(unit));
  for (const unit of fixedUnits) reserve(unit.castDate, Number(unit.productionMinutes) || 0);

  // Concretagem já feita não muda de dia: o calendário não pode tirar a capacidade dela.
  for (const [date, minutes] of used) {
    if (isChanged(date) && calendar.has(date) && minutes > calendar.capacityOf(date)) {
      throw new CalendarShiftError(
        `O dia ${brDate(date)} já tem ${minutes} minutos de concretagem concluída ou fixa. ` +
        "Ajuste a atividade para manter essa capacidade.",
      );
    }
  }

  // Preparação compartilhada por tipo e seção do pedido.
  const preparationByGroup = new Map();
  for (const unit of active) {
    const preparation = activeStep(unit, "preparacao");
    if (!preparation || !preparation.plannedStartAt || !preparation.plannedEndAt) continue;
    const groupKey = `${unit.orderId}|${unit.preparationGroupKey || unit.id}`;
    const startDate = dateInTimeZone(preparation.plannedStartAt, timeZone);
    const endDate = dateInTimeZone(preparation.plannedEndAt, timeZone);
    if (preparation.status === "done") {
      preparationByGroup.set(groupKey, { unit, step: preparation, readyAfter: null, change: null });
      continue;
    }
    let newStart = startDate;
    let newEnd = endDate;
    let change = null;
    if (rangeChanged(startDate, endDate)) {
      const workdays = Number(unit.preparationWorkdays);
      if (!Number.isInteger(workdays) || workdays < 1) {
        throw new CalendarShiftError("Uma preparação em produção não tem o prazo em dias úteis registrado.", 500);
      }
      const counted = calendar.countWorking(startDate, endDate);
      const windowValid = calendar.isWorking(startDate) && calendar.isWorking(endDate) && counted >= workdays;
      if (!windowValid) {
        // Em andamento ou não, a preparação continua do mesmo dia (ou do próximo
        // dia útil) e termina quando completar os dias úteis previstos.
        newStart = calendar.firstWorkingOnOrAfter(startDate);
        newEnd = newStart ? calendar.nthWorkingFrom(newStart, workdays) : null;
        if (!newStart || !newEnd) {
          throw new CalendarShiftError(
            `O calendário não tem ${workdays} dias úteis para terminar a preparação do pedido ${unit.orderNumber || ""}.`.replace(" .", "."),
          );
        }
      }
      // Um dia extra dentro da janela não antecipa a preparação: ela fica como está.
      if (!windowValid || counted === workdays) {
        const plannedStartAt = zonedDateTimeToUtc(newStart, unit.castStartTime, timeZone);
        const plannedEndAt = addMinutes(zonedDateTimeToUtc(newEnd, unit.castStartTime, timeZone), calendar.capacityOf(newEnd));
        if (newStart !== startDate || newEnd !== endDate || !sameInstant(plannedEndAt, preparation.plannedEndAt)) {
          change = { id: preparation.id, stepKind: "preparacao", plannedStartAt, plannedEndAt, durationMinutes: null };
        }
      }
    }
    preparationByGroup.set(groupKey, { unit, step: preparation, readyAfter: newEnd, change });
  }

  const earliestCast = (unit) => {
    const preparation = preparationByGroup.get(`${unit.orderId}|${unit.preparationGroupKey || unit.id}`);
    if (!preparation?.readyAfter || preparation.readyAfter < unit.castDate) return unit.castDate;
    return calendar.workingAfter(preparation.readyAfter, 1) || null;
  };

  // Primeiro ficam no lugar as unidades cujo dia continua válido; depois as
  // deslocadas ocupam o próximo dia útil com capacidade, na ordem original.
  // Dia que a atividade não altera continua valendo como está gravado.
  const ordered = movable
    .map((unit, index) => ({ unit, index }))
    .sort((left, right) => left.unit.castDate.localeCompare(right.unit.castDate)
      || String(left.unit.orderId).localeCompare(String(right.unit.orderId))
      || left.index - right.index)
    .map((entry) => entry.unit);
  const castDateByUnit = new Map(fixedUnits.map((unit) => [unit.id, unit.castDate]));
  const displaced = [];
  for (const unit of ordered) {
    const minutes = Number(unit.productionMinutes);
    const earliest = earliestCast(unit);
    const fits = calendar.isWorking(unit.castDate)
      && (used.get(unit.castDate) || 0) + minutes <= calendar.capacityOf(unit.castDate);
    if (earliest === unit.castDate && (!isChanged(unit.castDate) || fits)) {
      reserve(unit.castDate, minutes);
      castDateByUnit.set(unit.id, unit.castDate);
    } else {
      displaced.push({ unit, earliest });
    }
  }
  for (const { unit, earliest } of displaced) {
    const minutes = Number(unit.productionMinutes);
    let date = earliest ? calendar.firstWorkingOnOrAfter(earliest) : null;
    while (date && (used.get(date) || 0) + minutes > calendar.capacityOf(date)) {
      date = calendar.firstWorkingOnOrAfter(addDays(date, 1));
    }
    if (!date) {
      throw new CalendarShiftError(
        `Não há dia útil com capacidade para a concretagem de ${minutes} minutos do pedido ${unit.orderNumber || ""} ` +
        `depois de ${brDate(earliest || unit.castDate)}.`,
      );
    }
    reserve(date, minutes);
    castDateByUnit.set(unit.id, date);
  }

  const changes = [];
  for (const unit of active) {
    // Peça pronta não muda; ela só ocupa a capacidade do dia em que foi concretada.
    if (FINISHED_UNIT.has(unit.status)) continue;
    const castDate = castDateByUnit.get(unit.id) ?? unit.castDate;
    const castMoved = castDate !== unit.castDate;
    const curingDays = Number(unit.curingDays);
    const steps = [];
    const casting = activeStep(unit, "concretagem");
    const curing = activeStep(unit, "cura");
    const finishing = activeStep(unit, "acabamento");
    const preparation = preparationByGroup.get(`${unit.orderId}|${unit.preparationGroupKey || unit.id}`);
    if (preparation?.unit.id === unit.id && preparation.change) steps.push(preparation.change);

    if (castMoved) {
      const minutes = Number(unit.productionMinutes);
      const plannedStartAt = zonedDateTimeToUtc(castDate, unit.castStartTime, timeZone);
      const plannedEndAt = addMinutes(plannedStartAt, minutes);
      steps.push({ id: casting.id, stepKind: "concretagem", plannedStartAt, plannedEndAt, durationMinutes: minutes });
      if (curing && curing.status !== "done") {
        const duration = curingDays * 1440;
        steps.push({ id: curing.id, stepKind: "cura", plannedStartAt: plannedEndAt, plannedEndAt: addMinutes(plannedEndAt, duration), durationMinutes: duration });
      }
    }

    let finishDate = unit.finishDate;
    if (finishing && finishing.status !== "done" && finishing.plannedStartAt && (castMoved || isChanged(unit.finishDate))) {
      const required = calendar.workingAfter(addDays(castDate, curingDays), Number(unit.finishingWorkdays) || 1);
      const floor = required && required > unit.finishDate ? required : unit.finishDate;
      finishDate = required ? calendar.firstWorkingOnOrAfter(floor) : null;
      if (!finishDate) {
        throw new CalendarShiftError(`O calendário não alcança o acabamento do pedido ${unit.orderNumber || ""}.`.replace(" .", "."));
      }
      const capacity = calendar.capacityOf(finishDate);
      if (finishDate !== unit.finishDate || Number(finishing.durationMinutes) !== capacity) {
        const plannedStartAt = zonedDateTimeToUtc(finishDate, unit.castStartTime, timeZone);
        steps.push({ id: finishing.id, stepKind: "acabamento", plannedStartAt, plannedEndAt: addMinutes(plannedStartAt, capacity), durationMinutes: capacity });
      }
    }

    if (steps.length || castMoved || finishDate !== unit.finishDate) {
      changes.push({
        unitId: unit.id,
        orderId: unit.orderId,
        previousCastDate: unit.castDate,
        previousFinishDate: unit.finishDate,
        castDate,
        finishDate,
        cureStartDate: addDays(castDate, 1),
        cureEndDate: addDays(castDate, curingDays),
        steps,
      });
    }
  }

  const changeByUnit = new Map(changes.map((change) => [change.unitId, change]));
  const orders = new Map();
  for (const unit of active) {
    const entry = orders.get(unit.orderId) || {
      orderId: unit.orderId,
      orderNumber: unit.orderNumber || null,
      previousEndDate: null,
      plannedEndDate: null,
      shiftedUnitCount: 0,
    };
    const change = changeByUnit.get(unit.id);
    const finishDate = change?.finishDate ?? unit.finishDate;
    if (!entry.previousEndDate || unit.finishDate > entry.previousEndDate) entry.previousEndDate = unit.finishDate;
    if (!entry.plannedEndDate || finishDate > entry.plannedEndDate) entry.plannedEndDate = finishDate;
    if (change) entry.shiftedUnitCount += 1;
    orders.set(unit.orderId, entry);
  }

  return {
    changes,
    castDateByUnit,
    orders: [...orders.values()].filter((order) => order.shiftedUnitCount > 0),
  };
}
