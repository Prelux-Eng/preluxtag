/*
 * Módulo de planejamento da produção.
 * Renderiza as visões do calendário e coordena o planejador de pedidos.
 * Acesso remoto passa pelo repositório; navegação, pelo módulo central.
 */
import { calendarUnitsFromScenario, calendarProductionEvents, visibleCalendarUnits } from "./scenario-calendar.js";
import { buildPlanningPrintReport, renderPlanningPrintReport } from "./print-report.js?v=2";

async function waitForPrintImage(image) {
  if (typeof image.decode === "function") {
    await image.decode();
  } else if (!image.complete) {
    await new Promise((resolve, reject) => {
      image.addEventListener("load", resolve, { once: true });
      image.addEventListener("error", () => reject(new Error("Não foi possível carregar o papel timbrado do PDF.")), { once: true });
    });
  }
  if (!image.naturalWidth) throw new Error("Não foi possível carregar o papel timbrado do PDF.");
}

export function initializePlanning({ planningRepository, operationsRepository, navigate }) {
  const $ = (id) => document.getElementById(id);
  // Mensagens breves da aba usam o toast compartilhado no layout principal.
  function showToast(message) {
    const element = $("toast");
    if (!element) return;
    element.textContent = String(message ?? "");
    element.classList.add("show");
    clearTimeout(showToast.timer);
    showToast.timer = window.setTimeout(() => element.classList.remove("show"), 3000);
  }

  // Estado da área: dados carregados, visão selecionada e modais atualmente abertos.
  const state = {
    mode: "month",
    days: [],
    exceptions: [],
    orders: [],
    works: [],
    schedules: [],
    productionOrders: [],
    scenario: null,
    scenarioUnits: null,
    selectedQuoteIds: new Set(),
    simulationError: "",
    scenarioDirty: false,
    simulatingScenario: false,
    scenarioInputKey: "",
    confirmingScenario: false,
    simulationVersion: 0,
    unitPlanningAvailable: false,
    startedOrderIds: [],
    settings: { default_capacity_minutes: 480, rules: [] },
    selectedDate: null,
    editingActivityId: null,
    pendingPlan: null,
    pendingOrderId: null,
    dragContext: null,
    refreshPromise: null,
    refreshPending: false,
    refreshRebuildCalendar: false,
    refreshQuiet: true,
    deferredRefresh: null,
    lastResumeRefreshAt: 0,
  };
  const activeStatuses = new Set(["orcamento", "aprovado", "em_producao", "atrasado"]);
  const terminalStatuses = new Set(["concluido", "entregue", "cancelado"]);
  const activityKindLabels = {
    feriado: "Feriado",
    dia_extra: "Dia extra",
    parada: "Parada",
    manutencao: "Manutenção",
    folga_coletiva: "Folga coletiva",
    personalizada: "Personalizada",
  };

  // Formatação de datas, períodos e textos compartilhada pelas três visões.
  // Datas e rótulos: normalizam os valores usados pelo calendário e pelas listas.
  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]);
  }

  function localToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  }

  function anchorDate() {
    if (!$('planningAnchor').value) $('planningAnchor').value = localToday();
    return $('planningAnchor').value;
  }

  function isoDate(date) {
    return date.toISOString().slice(0, 10);
  }

  function addDays(value, amount) {
    const date = new Date(`${value}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return isoDate(date);
  }

  function dateDistance(start, end) {
    return Math.round((new Date(`${end}T00:00:00.000Z`) - new Date(`${start}T00:00:00.000Z`)) / 86400000);
  }

  function monthBounds(value = anchorDate()) {
    const [year, month] = value.split("-").map(Number);
    return {
      start: `${year}-${String(month).padStart(2, "0")}-01`,
      end: isoDate(new Date(Date.UTC(year, month, 0))),
    };
  }

  function weekBounds(value = anchorDate()) {
    const weekday = new Date(`${value}T00:00:00.000Z`).getUTCDay();
    const mondayOffset = (weekday + 6) % 7;
    const start = addDays(value, -mondayOffset);
    return { start, end: addDays(start, 6) };
  }

  function visibleBounds() {
    return state.mode === "week" ? weekBounds() : monthBounds();
  }

  function formatDateBR(value) {
    const [year, month, day] = String(value || "").split("-");
    return day && month && year ? `${day}/${month}/${year}` : "—";
  }

  function formatOrder(order) {
    const reference = order?.order_number || "Pedido sem número";
    return [reference, order?.work_name, order?.client_name].filter(Boolean).join(" · ");
  }

  function orderById(orderId) {
    return state.orders.find((order) => order.id === orderId) || null;
  }

  function dateSpan(record) {
    const start = record?.start_date || record?.requested_due_date;
    const end = record?.requested_due_date || record?.start_date;
    if (!start || !end) return null;
    return start <= end ? { start, end } : { start: end, end: start };
  }

  function spanContains(record, date) {
    const span = dateSpan(record);
    return Boolean(span && date >= span.start && date <= span.end);
  }

  function spanOverlaps(record, start, end) {
    const span = dateSpan(record);
    return Boolean(span && span.start <= end && span.end >= start);
  }

  function activeCalendarOrders() {
    return state.orders.filter((order) => activeStatuses.has(order.status) && !terminalStatuses.has(order.status));
  }

  function activeCalendarWorks() {
    return state.works.filter((work) => ["planejamento", "ativa"].includes(work.status));
  }

  function orderWindowLabel(order) {
    const span = dateSpan(order);
    const period = span
      ? `${formatDateBR(span.start)}${span.end !== span.start ? ` a ${formatDateBR(span.end)}` : ""}`
      : "sem datas cadastradas";
    return `Pedido · ${formatOrder(order)} · ${period}`;
  }

  function workWindowLabel(work) {
    const span = dateSpan(work);
    const period = span
      ? `${formatDateBR(span.start)}${span.end !== span.start ? ` a ${formatDateBR(span.end)}` : ""}`
      : "sem datas cadastradas";
    return `Obra · ${work.work_number || work.name}${work.work_number ? ` · ${work.name}` : ""} · ${period}`;
  }

  function orderSchedules(orderId) {
    return state.schedules.filter((schedule) => schedule.order_id === orderId);
  }

  function scheduleLabel(schedule) {
    const order = orderById(schedule.order_id);
    const piece = [schedule.piece_name, schedule.piece_dimensions].filter(Boolean).join(" · ");
    return `${formatOrder(order)}${piece ? ` · ${piece}` : ""} · ${schedule.planned_quantity} un.`;
  }

  function getDay(date) {
    return state.days.find((day) => day.date === date) || null;
  }

  function exceptionsForDate(date) {
    return state.exceptions
      .filter((item) => item.start_date <= date && item.end_date >= date)
      .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0));
  }

  function schedulesForDate(date) {
    return state.schedules.filter((schedule) => schedule.work_date === date);
  }

  function productionUnitsForDate(date) {
    return displayUnits().filter((unit) => unit.planned_cast_date === date);
  }

  function displayUnits() {
    return visibleCalendarUnits(state.scenarioUnits, state.productionOrders, state.startedOrderIds);
  }

  function useLegacyScheduleView() {
    // Planos pendentes gerados pelo motor antigo não representam a regra atual.
    // Só fatos já iniciados e a previsão nova entram nas visões.
    return false;
  }

  function capacityStats(date) {
    const day = getDay(date) || { is_working: false, capacity_minutes: 0 };
    const usage = dailyCapacityUsageFor(date);
    const occupied = Number(usage?.minutesUsed ?? productionUnitsForDate(date).reduce((sum, unit) => sum + Number(unit.production_minutes_snapshot || 0), 0));
    const available = day.is_working ? Number(day.capacity_minutes || 0) : 0;
    return { capacityMinutes: available, available, occupied, plannedUnits: productionUnitsForDate(date).length, overCapacity: occupied > available };
  }

  function unitOrder(unit) {
    return unit.order_id || "";
  }

  function unitPieceLabel(unit) {
    return unit.piece_name || "Peça";
  }

  // Formatação de leitura: cálculos e limites continuam vindo do servidor.
  function formatDurationMinutes(value) {
    const minutes = Math.max(0, Math.trunc(Number(value) || 0));
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    if (!hours) return `${remainder} min`;
    return remainder ? `${hours} h ${remainder} min` : `${hours} h`;
  }

  function formatClockTime(value) {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return new Intl.DateTimeFormat("pt-BR", {
      timeZone: state.scenario?.commitContext?.timeZone || "America/Sao_Paulo",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(date);
  }

  function castingTimeRange(unit) {
    const start = formatClockTime(unit.casting_start_at);
    const end = formatClockTime(unit.casting_end_at);
    return start && end ? `${start}–${end}` : "";
  }

  function dailyCapacityUsageFor(date) {
    return state.scenario?.dailyCapacityUsage?.find((entry) => entry.date === date) || null;
  }

  function dailyCapacityTitle(date) {
    const usage = dailyCapacityUsageFor(date);
    if (!usage || Number(usage.minutesUsed) <= 0) return "";
    return `${formatDurationMinutes(usage.minutesUsed)} de ${formatDurationMinutes(usage.capacityMinutes)} de concretagem`;
  }

  function phaseEventsForDate(date) {
    if (useLegacyScheduleView()) {
      return schedulesForDate(date).map((schedule) => ({ kind: "casting", value: schedule, quantity: Number(schedule.planned_quantity) || 0 }));
    }
    return calendarProductionEvents(displayUnits(), date, Boolean(getDay(date)?.is_working));
  }

  function phaseEventLabel(event) {
    const value = event.value;
    const order = orderById(unitOrder(value));
    const company = order?.client_name || value.client_name || "Cliente não informado";
    const reference = order?.order_number || value.order_number || "Pedido";
    const piece = [value.piece_name || "Peça", value.piece_dimensions].filter(Boolean).join(" · ");
    const phase = { preparation: "Preparação", casting: "Concretagem", curing: "Cura", finish: "Acabamento" }[event.kind] || "Produção";
    return company + " · " + phase + " · Pedido " + reference + " · " + piece + (event.quantity > 1 ? " ×" + event.quantity : "");
  }

  function showStatus(id, message, isError = false) {
    const element = $(id);
    element.textContent = message;
    element.classList.toggle("show", Boolean(message));
    element.classList.toggle("error", Boolean(isError));
  }

  // Renderização: transforma os dados do calendário em blocos HTML acessíveis.
  // Apresentação: monta o conteúdo diário e as três visões do calendário.
  function renderDay(date, options = {}) {
    const day = getDay(date) || { is_working: false, capacity_minutes: 0 };
    const stats = capacityStats(date);
    const occupancy = stats.capacityMinutes ? Math.round(stats.occupied / stats.capacityMinutes * 100) : 0;
    const width = Math.min(100, occupancy);
    const occupancyClass = stats.overCapacity ? "over" : occupancy >= 75 ? "high" : "";
    const activities = exceptionsForDate(date);
    const note = activities[0]?.name || day.note || "";
    const todayClass = date === localToday() ? "today" : "";
    const selectedClass = date === state.selectedDate ? "selected" : "";
    const nonWorkingClass = day.is_working ? "" : "non-working";
    const activityLabel = note ? `<span class="calendar-day-activity" title="${escapeHtml(note)}">${escapeHtml(note)}</span>` : "";
    const datePhases = phaseEventsForDate(date);
    const scheduledOrderIds = new Set(datePhases.map((event) => unitOrder(event.value)).filter(Boolean));
    const dateOrders = activeCalendarOrders().filter((order) =>
      spanContains(order, date) && !scheduledOrderIds.has(order.id)
    );
    const dateWorks = activeCalendarWorks().filter((work) => spanContains(work, date));
    const events = [
      ...datePhases,
      ...dateOrders.map((order) => ({ kind: "order", value: order })),
      ...dateWorks.map((work) => ({ kind: "work", value: work })),
    ];
    const eventLimit = options.week ? 8 : 3;
    const eventRows = events.slice(0, eventLimit).map((event) => {
      if (event.kind === "order") {
        return `<span class="calendar-window-event order-window" title="${escapeHtml(orderWindowLabel(event.value))}">${escapeHtml(event.value.client_name || "Cliente não informado")} · Pedido ${escapeHtml(event.value.order_number || "Sem número")}</span>`;
      }
      if (event.kind === "work") {
        const work = event.value;
        return `<span class="calendar-window-event work-window" title="${escapeHtml(workWindowLabel(work))}">Obra · ${escapeHtml(work.work_number || work.name)}</span>`;
      }
      const value = event.value;
      const orderId = unitOrder(value);
      const order = orderById(orderId);
      const isCasting = event.kind === "casting";
      const statusClass = value.status === "in_progress" ? "in-progress" : ["done", "pronta"].includes(value.status) ? "done" : "";
      const className = event.kind === "preparation" ? "preparation-event" : event.kind === "casting" ? "casting-event" : event.kind === "curing" ? "curing-event" : "finish-event";
      const castingRange = isCasting ? castingTimeRange(value) : "";
      const castingMinutes = isCasting ? Number(value.production_minutes_snapshot) || 0 : 0;
      const castingDetails = isCasting && (castingRange || castingMinutes)
        ? ` · concretagem ${castingRange || "em horário cadastrado"}${castingMinutes ? ` · ${formatDurationMinutes(castingMinutes)}` : ""}`
        : "";
      const title = `${phaseEventLabel(event)} · ${formatDateBR(date)}${castingDetails}${value.forecast_kind ? " · previsão sem reserva gravada" : ""}`;
      const label = !useLegacyScheduleView()
        ? `${phaseEventLabel(event)}${isCasting && castingMinutes ? ` · ${castingMinutes} min` : ""}`
        : `${formatOrder(order)} · ${value.piece_name || "produção"} · ${Number(value.planned_quantity)} un.`;
      return `<span class="calendar-event ${className} ${statusClass} ${value.forecast_kind === "quote" ? "quote-forecast" : ""}" title="${escapeHtml(title)}">${escapeHtml(label)}</span>`;
    }).join("");
    const remainingEvents = events.length - eventLimit;
    const positionLabel = day.is_working
      ? `${stats.plannedUnits} peça(s)${stats.overCapacity ? " · capacidade excedida" : ""}`
      : stats.plannedUnits ? `Sem produção · ${stats.plannedUnits} concretagem(ns)` : "Sem produção";
    const capacityUsage = dailyCapacityUsageFor(date);
    const minuteUsage = capacityUsage && Number(capacityUsage.minutesUsed) > 0
      ? `<span class="calendar-day-minutes" title="${escapeHtml(dailyCapacityTitle(date))}">${formatDurationMinutes(capacityUsage.minutesUsed)} de ${formatDurationMinutes(capacityUsage.capacityMinutes)}</span>`
      : "";
    return `<div class="calendar-day ${nonWorkingClass} ${todayClass} ${selectedClass}" role="button" tabindex="0" data-calendar-date="${date}" title="Abrir ajustes de ${formatDateBR(date)}"><span class="calendar-day-head"><span class="calendar-day-number">${Number(date.slice(-2))}</span><span class="calendar-day-status">${day.is_working ? "útil" : "parado"}</span></span><span class="calendar-day-capacity ${stats.overCapacity ? "position-conflict" : ""}">${positionLabel}</span>${minuteUsage}${activityLabel}<span class="calendar-day-occupancy"><i class="${occupancyClass}" style="width:${width}%"></i></span><div class="calendar-events">${eventRows}${remainingEvents > 0 ? `<span class="calendar-event-more">+${remainingEvents} etapas</span>` : ""}</div></div>`;
  }

  function renderMonth() {
    const { start, end } = monthBounds();
    const firstWeekday = (new Date(`${start}T00:00:00.000Z`).getUTCDay() + 6) % 7;
    const daysCount = dateDistance(start, end) + 1;
    const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
    let html = weekdays.map((day) => `<div class="calendar-weekday">${day}</div>`).join("");
    html += Array.from({ length: firstWeekday }, () => '<div class="calendar-empty"></div>').join("");
    for (let offset = 0; offset < daysCount; offset += 1) html += renderDay(addDays(start, offset));
    const trailing = (7 - ((firstWeekday + daysCount) % 7)) % 7;
    html += Array.from({ length: trailing }, () => '<div class="calendar-empty"></div>').join("");
    $('planningCalendarState').className = "calendar-state calendar-month-view";
    $('planningCalendarState').innerHTML = `<div class="calendar-grid">${html}</div>`;
    $('planningCalendarHeading').textContent = new Date(`${start}T00:00:00.000Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" });
  }

  function renderWeek() {
    const { start, end } = weekBounds();
    const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
    let html = weekdays.map((day) => `<div class="calendar-weekday">${day}</div>`).join("");
    for (let offset = 0; offset < 7; offset += 1) html += renderDay(addDays(start, offset), { week: true });
    $('planningCalendarState').className = "calendar-state calendar-week-view";
    $('planningCalendarState').innerHTML = `<div class="calendar-grid">${html}</div>`;
    $('planningCalendarHeading').textContent = `Semana de ${formatDateBR(start)} a ${formatDateBR(end)}`;
  }

  function renderGantt() {
    const { start, end } = monthBounds();
    const count = dateDistance(start, end) + 1;
    const unitsInRange = displayUnits().filter((unit) =>
      (unit.preparation_start_date && unit.preparation_start_date <= end && unit.preparation_end_date >= start)
      ||
      (unit.planned_cast_date >= start && unit.planned_cast_date <= end)
      || (unit.planned_cure_start_date && unit.planned_cure_start_date <= end && unit.planned_cure_end_date >= start)
      || (unit.planned_finish_date >= start && unit.planned_finish_date <= end)
    );
    const ordersWithDates = activeCalendarOrders().filter((order) =>
      spanOverlaps(order, start, end)
      || unitsInRange.some((unit) => unit.order_id === order.id)
      || state.schedules.some((item) => item.order_id === order.id && item.work_date >= start && item.work_date <= end)
    );
    const worksWithDates = activeCalendarWorks().filter((work) => spanOverlaps(work, start, end));
    const template = `--gantt-days:${count}`;
    const headings = Array.from({ length: count }, (_, index) => {
      const date = addDays(start, index);
      const day = getDay(date) || { is_working: false };
      const stats = capacityStats(date);
      const capacity = dailyCapacityTitle(date);
      return `<div class="gantt-cell ${day.is_working ? "" : "off"}" data-calendar-date="${date}" title="${formatDateBR(date)} · ${day.is_working ? `${stats.occupied}/${stats.available} min` : "sem produção"}${capacity ? ` · ${capacity}` : ""}"><span>${Number(date.slice(-2))}</span><small>${day.is_working ? `${stats.occupied}/${stats.available} min` : "—"}</small></div>`;
    }).join("");
    let rows = "";
    const appendRow = (label, getContent, rowClass = "") => {
      rows += `<div class="gantt-label ${rowClass}">${escapeHtml(label)}</div>`;
      for (let index = 0; index < count; index += 1) {
        const date = addDays(start, index);
        const day = getDay(date) || { is_working: false };
        const stats = capacityStats(date);
        rows += `<div class="gantt-cell ${day.is_working ? "" : "off"} ${stats.overCapacity ? "over" : ""}" data-calendar-date="${date}" title="${formatDateBR(date)} · ${day.is_working ? `${stats.occupied}/${stats.available} min` : "sem produção"}">${getContent(date)}</div>`;
      }
    };
    const ganttUnitsFor = (date, kind, positionCode = null) => unitsInRange.filter((unit) => {
      if (kind === "preparation") return getDay(date)?.is_working && unit.preparation_start_date && date >= unit.preparation_start_date && date <= unit.preparation_end_date && (!positionCode || unit.position_code === positionCode);
      if (kind === "casting") return unit.planned_cast_date === date && (!positionCode || unit.position_code === positionCode);
      if (kind === "curing") return unit.planned_cure_start_date && unit.planned_cure_end_date && date >= unit.planned_cure_start_date && date <= unit.planned_cure_end_date;
      return unit.planned_finish_date === date;
    });
    for (const [kind, label, className] of [["preparation", "Preparação", "preparation-work"], ["casting", "Concretagem", "casting-work"]]) {
      appendRow(label, (date) => ganttUnitsFor(date, kind).map((unit) =>
        '<span class="gantt-work ' + className + '" title="' + escapeHtml(phaseEventLabel({ kind, value: unit, quantity: 1 })) + '">' + escapeHtml(phaseEventLabel({ kind, value: unit, quantity: 1 })) + '</span>'
      ).join(""), "phase-label");
    }
    rows += `<div class="gantt-stage-heading">Cura · intervalo corrido</div>`;
    appendRow("Cura", (date) => ganttUnitsFor(date, "curing").map((unit) => {
      const order = orderById(unit.order_id);
      return `<span class="gantt-work curing-work ${unit.forecast_kind === "quote" ? "quote-forecast" : ""}" title="${escapeHtml(order?.order_number || "Pedido")} · ${escapeHtml(unitPieceLabel(unit))} · cura de ${formatDateBR(unit.planned_cure_start_date)} a ${formatDateBR(unit.planned_cure_end_date)}">${escapeHtml(order?.order_number || "Pedido")} · ${escapeHtml(unitPieceLabel(unit))}</span>`;
    }).join(""), "phase-label curing-label");
    rows += `<div class="gantt-stage-heading">Acabamento · primeiro dia útil após a cura</div>`;
    appendRow("Acabamento", (date) => ganttUnitsFor(date, "finish").map((unit) => {
      const order = orderById(unit.order_id);
      return `<span class="gantt-work finish-work ${unit.forecast_kind === "quote" ? "quote-forecast" : ""}" title="${escapeHtml(order?.order_number || "Pedido")} · ${escapeHtml(unitPieceLabel(unit))} · acabamento">${escapeHtml(order?.order_number || "Pedido")} · ${escapeHtml(unitPieceLabel(unit))}</span>`;
    }).join(""), "phase-label finish-label");
    rows += `<div class="gantt-stage-heading">Datas dos pedidos e das obras cadastradas</div>`;
    for (const order of ordersWithDates) {
      appendRow(`Pedido · ${order.order_number || "Sem número"}`, (date) => spanContains(order, date) ? '<span class="gantt-order-window" aria-hidden="true"></span>' : "", "order-label");
    }
    for (const work of worksWithDates) {
      appendRow(`Obra · ${work.work_number || work.name}`, (date) => spanContains(work, date) ? '<span class="gantt-work-window" aria-hidden="true"></span>' : "", "work-label");
    }
    const hasRows = ordersWithDates.length > 0 || worksWithDates.length > 0;
    const hasPhaseEvents = !useLegacyScheduleView() ? unitsInRange.length > 0 : state.schedules.length > 0;
    const empty = hasRows || hasPhaseEvents ? "" : '<div class="gantt-empty">Nenhuma concretagem, etapa, pedido ou obra neste mês.</div>';
    $('planningCalendarState').className = "calendar-state calendar-gantt-view";
    $('planningCalendarState').innerHTML = `<div class="gantt-wrap"><div class="gantt-group"><div class="gantt-resource">Etapas de produção<span>${count} dias · capacidade diária em minutos</span></div><div class="gantt-timeline gantt-head" style="${template}"><div class="gantt-label">Etapa / recurso</div>${headings}</div><div class="gantt-timeline" style="${template}">${rows}${empty}</div></div></div>`;
    $('planningCalendarHeading').textContent = `Gantt · ${new Date(`${start}T00:00:00.000Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" })}`;
  }

  // Indicadores de capacidade e conflitos do intervalo atualmente visível.
  function renderSummary() {
    const workingDays = state.days.filter((day) => day.is_working);
    const availableMinutes = workingDays.reduce((sum, day) => sum + Number(day.capacity_minutes || 0), 0);
    const usedMinutes = workingDays.reduce((sum, day) => sum + capacityStats(day.date).occupied, 0);
    const occupancy = availableMinutes ? Math.round(usedMinutes / availableMinutes * 100) : 0;
    const alertDays = state.days.filter((day) => capacityStats(day.date).overCapacity).length;
    const activeOrders = state.orders.filter((order) => activeStatuses.has(order.status)).length;
    const today = getDay(localToday());
    const todayStats = today ? capacityStats(today.date) : null;
    const bounds = visibleBounds();
    const exceptionCount = state.exceptions.length;
    const eventCount = !useLegacyScheduleView()
      ? displayUnits().filter((unit) => unit.planned_cast_date >= bounds.start && unit.planned_cast_date <= bounds.end).length
      : state.schedules.reduce((sum, schedule) => sum + (Number(schedule.planned_quantity) || 0), 0);
    const datedOrders = activeCalendarOrders().filter((order) => spanOverlaps(order, bounds.start, bounds.end)).length;
    const datedWorks = activeCalendarWorks().filter((work) => spanOverlaps(work, bounds.start, bounds.end)).length;
    $('planningCalendarSummary').textContent = `${workingDays.length} dias úteis · ${eventCount} ${eventCount === 1 ? "concretagem" : "concretagens"} no período · ${datedOrders} pedido${datedOrders === 1 ? "" : "s"} e ${datedWorks} obra${datedWorks === 1 ? "" : "s"} no período · ${exceptionCount} atividade${exceptionCount === 1 ? "" : "s"} de calendário.`;
    $('planningOrdersKpi').textContent = String(activeOrders);
    $('planningOccupancyKpi').textContent = `${occupancy}%`;
    $('planningCapacityKpi').textContent = todayStats ? `${todayStats.occupied}/${todayStats.available} min` : "—";
    $('planningAlertsKpi').textContent = String(alertDays);
  }

  function renderCalendar() {
    renderScenario();
    renderPlanningBacklog();
    if (!state.days.length) {
      $('planningCalendarState').className = "calendar-placeholder";
      $('planningCalendarState').innerHTML = '<div><strong>Calendário sem dados para este período</strong><p>Os dados serão atualizados automaticamente ao abrir Planejamento ou após mudanças nos pedidos.</p></div>';
      return;
    }
    if (state.mode === "week") renderWeek();
    else if (state.mode === "gantt") renderGantt();
    else renderMonth();
    renderSummary();
  }

  // Orçamentos são incluídos somente por escolha explícita. Pedidos aprovados
  // entram automaticamente na fila calculada pelo servidor.
  function scenarioInputKey() {
    return JSON.stringify({
      selectedQuoteIds: [...state.selectedQuoteIds].sort(),
      orders: state.orders,
      productionOrders: state.productionOrders,
      // Ignora campos voláteis como generated_at/updated_at que mudam a cada rebuild-calendar.
      days: state.days.map(({ date, is_working, capacity_minutes, source, exception_id, note }) => ({
        date, is_working, capacity_minutes, source, exception_id, note,
      })),
      exceptions: state.exceptions,
      schedules: state.schedules,
      startedOrderIds: [...state.startedOrderIds].sort(),
      settings: state.settings,
    });
  }

  function approvedQueueSignature() {
    return state.orders
      .filter((order) => ["aprovado", "em_producao", "atrasado"].includes(order.status) && !state.startedOrderIds.includes(order.id))
      .map((order) => `${order.id}:${order.status}:${order.version ?? ""}:${order.planned_end_date ?? ""}`)
      .sort()
      .join("|");
  }

  function invalidateScenario() {
    state.simulationVersion += 1;
    state.scenario = null;
    state.scenarioUnits = null;
    state.scenarioInputKey = "";
    state.simulationError = "";
    state.scenarioDirty = true;
    state.simulatingScenario = false;
  }

  function hasOrdersForSimulation() {
    return state.selectedQuoteIds.size > 0 || state.orders.some((order) =>
      ["aprovado", "em_producao", "atrasado"].includes(order.status)
      && !state.startedOrderIds.includes(order.id)
    );
  }

  function renderScenario() {
    const selector = $('planningScenarioQuotes');
    const focusedQuoteId = selector.contains(document.activeElement) ? document.activeElement.value : null;
    const quotes = state.orders.filter((order) => order.status === "orcamento" && !state.startedOrderIds.includes(order.id));
    selector.innerHTML = quotes.length ? quotes.map((order) =>
      `<label class="scenario-quote"><input type="checkbox" value="${escapeHtml(order.id)}" ${state.selectedQuoteIds.has(order.id) ? "checked" : ""} />${escapeHtml(formatOrder(order))}</label>`
    ).join("") : '<span class="scenario-empty">Nenhum orçamento disponível para simular.</span>';
    if (focusedQuoteId) {
      const replacement = [...selector.querySelectorAll('input[type="checkbox"]')].find((input) => input.value === focusedQuoteId);
      replacement?.focus({ preventScroll: true });
    }
    const result = $('planningScenarioResult');
    const simulateButton = $('planningSimulateBtn');
    const confirmButton = $('planningConfirmBtn');
    simulateButton.disabled = state.simulatingScenario || state.confirmingScenario || !hasOrdersForSimulation();
    simulateButton.textContent = state.simulatingScenario ? "Calculando…" : "Simular produção";
    confirmButton.disabled = state.confirmingScenario || state.simulatingScenario || state.scenarioDirty || Boolean(state.simulationError) || !state.scenario?.orderCount;
    confirmButton.textContent = state.confirmingScenario
      ? "Confirmando fila…"
      : state.selectedQuoteIds.size
        ? "Aprovar orçamentos e confirmar fila"
        : "Confirmar fila aprovada";
    if (state.simulatingScenario) {
      result.innerHTML = '<p class="scenario-empty">Calculando a previsão solicitada…</p>';
      return;
    }
    if (state.simulationError) {
      result.innerHTML = `<p class="scenario-error">${escapeHtml(state.simulationError)}</p>`;
      return;
    }
    if (state.scenarioDirty) {
      result.innerHTML = '<p class="scenario-empty">A seleção ou os dados mudaram. Clique em “Simular produção” para recalcular a previsão.</p>';
      return;
    }
    const scenario = state.scenario;
    if (!scenario) {
      result.innerHTML = '<p class="scenario-empty">A previsão ainda não foi calculada. Clique em “Simular produção” quando quiser consultar a fila.</p>';
      return;
    }
    if (!scenario.orderCount) {
      result.innerHTML = '<p class="scenario-empty">Não há pedidos aprovados nem orçamentos selecionados para confirmar.</p>';
      return;
    }
    const cards = (scenario.orders || []).map((order) => {
      const maximumDays = Number(order.engineeringParameters?.maximumOrderCalendarDays) || 90;
      const quantityWithinLimit = order.maximumQuantityWithinLimit ?? order.maximumQuantityWithin90Days;
      const outcome = order.totalPlannedQuantity !== order.totalRequestedQuantity
        ? `${order.totalPlannedQuantity} de ${order.totalRequestedQuantity} unidades com data`
        : order.overLimitDays ? `${order.overLimitDays} dia(s) além dos ${maximumDays} dias`
          : order.requestedDelayDays ? `${order.requestedDelayDays} dia(s) além do prazo solicitado`
            : "Dentro do prazo";
      const conflicts = (order.conflicts || []).map((issue) => issue.message).slice(0, 2);
      const adjustments = (order.externalAdjustments || []).map((adjustment) =>
        `Ajuste em ${formatDateBR(adjustment.occurredOn)}: ${adjustment.reason} (${adjustment.impactDays > 0 ? "+" : ""}${adjustment.impactDays} dia(s)).`
      );
      const issues = [...conflicts, ...adjustments].join(" ");
      const castingLoad = Number(order.totalProductionMinutes) > 0
        ? ` · ${formatDurationMinutes(order.totalProductionMinutes)} de concretagem`
        : "";
      return `<article class="scenario-order ${order.feasible ? "feasible" : "infeasible"}"><div><strong>${escapeHtml(order.orderNumber || "Pedido")}</strong><span>${order.status === "orcamento" ? "Orçamento · hipótese" : "Fila aprovada · previsão"}${escapeHtml(castingLoad)}</span></div><div><strong>${escapeHtml(order.forecastEndDate ? formatDateBR(order.forecastEndDate) : "Sem data")}</strong><span>Fim do último acabamento</span></div><div><strong>${escapeHtml(outcome)}</strong><span>Limite ${formatDateBR(order.maximumDueDate)} · ${quantityWithinLimit}/${order.totalRequestedQuantity} un. cabem em ${maximumDays} dias</span></div>${issues ? `<small>${escapeHtml(issues)}</small>` : ""}</article>`;
    }).join("");
    const peakCapacityDay = (scenario.dailyCapacityUsage || [])
      .filter((entry) => Number(entry.minutesUsed) > 0 && Number(entry.capacityMinutes) > 0)
      .sort((a, b) => Number(b.minutesUsed) / Number(b.capacityMinutes) - Number(a.minutesUsed) / Number(a.capacityMinutes))[0];
    const peakCapacity = peakCapacityDay
      ? `Pico diário de concretagem: ${formatDurationMinutes(peakCapacityDay.minutesUsed)} de ${formatDurationMinutes(peakCapacityDay.capacityMinutes)} em ${formatDateBR(peakCapacityDay.date)}.`
      : "";
    result.innerHTML = `<p class="scenario-caption">${scenario.orderCount} pedido(s) · ${scenario.totalUnits} unidade(s) programada(s) · ${escapeHtml(peakCapacity)} Unidades sem capacidade permanecem aguardando capacidade.</p><div class="scenario-orders">${cards}</div>`;
  }

  async function simulateSelectedOrders({ preserveWhileLoading = false } = {}) {
    if (state.confirmingScenario) return;
    const version = ++state.simulationVersion;
    const inputKey = scenarioInputKey();
    const selectedIds = [...state.selectedQuoteIds];
    const approved = state.orders.some((order) => ["aprovado", "em_producao", "atrasado"].includes(order.status) && !state.startedOrderIds.includes(order.id));
    state.simulationError = "";
    if (!approved && !selectedIds.length) {
      state.scenario = null;
      state.scenarioUnits = null;
      state.scenarioDirty = false;
      state.simulatingScenario = false;
      state.scenarioInputKey = inputKey;
      renderCalendar();
      return;
    }
    state.simulatingScenario = true;
    if (!preserveWhileLoading || !state.scenario) {
      state.scenarioDirty = true;
      state.scenario = null;
      state.scenarioUnits = null;
    }
    renderCalendar();
    try {
      const response = await planningRepository.simulateProduction(selectedIds);
      if (version !== state.simulationVersion || state.confirmingScenario) return;
      if (inputKey !== scenarioInputKey()) {
        invalidateScenario();
        renderCalendar();
        return;
      }
      state.scenario = response.scenario;
      state.scenarioUnits = calendarUnitsFromScenario(response.scenario, state.orders);
      state.scenarioInputKey = inputKey;
      state.scenarioDirty = false;
    } catch (error) {
      if (version !== state.simulationVersion || state.confirmingScenario) return;
      state.simulationError = error.message || "Não foi possível calcular a simulação.";
      state.scenarioDirty = false;
    } finally {
      if (version === state.simulationVersion) {
        state.simulatingScenario = false;
        renderCalendar();
      }
    }
  }

  function markScenarioForManualRecalculation() {
    invalidateScenario();
    renderCalendar();
  }

  async function confirmProductionScenario() {
    if (state.confirmingScenario || state.simulatingScenario || !state.scenario || state.scenarioDirty || state.simulationError || !state.scenario.orderCount) return;
    state.confirmingScenario = true;
    state.deferredRefresh = null;
    renderScenario();
    let confirmed = false;
    let result = {};
    try {
      const response = await planningRepository.confirmProductionPlan(
        [...state.selectedQuoteIds],
        { queueSignature: approvedQueueSignature() },
      );
      result = response.result || {};
      confirmed = true;
      state.selectedQuoteIds.clear();
      invalidateScenario();
      state.scenarioDirty = false;
    } catch (error) {
      state.simulationError = error.message || "Não foi possível confirmar a fila.";
      showToast(state.simulationError);
      renderCalendar();
    } finally {
      state.confirmingScenario = false;
    }
    if (confirmed) {
      await refreshPlanning({ rebuildCalendar: true, quiet: false });
      $('planningCalendarCard').scrollIntoView({ behavior: "smooth", block: "start" });
      const calendarStatus = state.simulationError ? "Calendário aguardando atualização." : "Calendário atualizado automaticamente.";
      showToast(`${calendarStatus} ${Number(result.scheduledUnitCount || 0)} unidade(s) reservada(s), ${Number(result.waitingUnitCount || 0)} aguardando posição.`);
    } else {
      renderScenario();
    }
  }

  // Pedidos ainda não programados que compõem a fila apresentada acima do calendário.
  // Backlog e prévia: mostram o que ainda precisa ser programado e o resultado
  // calculado antes de qualquer gravação do plano.
  function pendingOrders() {
    return state.orders.filter((order) =>
      activeStatuses.has(order.status)
      && !terminalStatuses.has(order.status)
      && !order.planned_end_date
      && !state.startedOrderIds.includes(order.id)
    );
  }

  function scheduledCountInVisibleRange(orderId) {
    if (!useLegacyScheduleView()) {
      return displayUnits().filter((unit) => unit.order_id === orderId).length;
    }
    return state.schedules
      .filter((schedule) => schedule.order_id === orderId)
      .reduce((sum, schedule) => sum + (Number(schedule.planned_quantity) || 0), 0);
  }

  function renderPlanningBacklog() {
    const list = $('planningBacklogList');
    if (!list) return;
    const pending = pendingOrders();
    const activeOrderWorkIds = new Set(state.orders
      .filter((order) => activeStatuses.has(order.status) && order.work_id)
      .map((order) => order.work_id));
    const waitingWorks = state.works.filter((work) =>
      ["planejamento", "ativa"].includes(work.status) && !activeOrderWorkIds.has(work.id)
    );
    $('planningBacklogCount').textContent = String(pending.length);
    list.innerHTML = pending.length ? pending.map((order) => {
      const visibleScheduled = scheduledCountInVisibleRange(order.id);
      const total = (order.items || []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
      const details = [
        order.status ? `Status: ${order.status}` : "",
        order.start_date ? `Início: ${formatDateBR(order.start_date)}` : "",
        order.requested_due_date ? `Prazo: ${formatDateBR(order.requested_due_date)}` : "",
        visibleScheduled ? `${visibleScheduled}${total ? ` de ${total}` : ""} un. programadas no período visível` : "",
      ].filter(Boolean).join(" · ");
      const explanation = visibleScheduled ? `Programação legada: ${visibleScheduled} unidade(s) aparecem no intervalo selecionado.` : "A previsão é calculada com a fila aprovada; orçamentos entram somente se selecionados.";
      const action = order.status === "orcamento" ? `<button class="btn" type="button" data-simulate-order-id="${escapeHtml(order.id)}">Incluir na simulação</button>` : "";
      return `<article class="planning-backlog-item"><div class="planning-backlog-item-main"><strong>${escapeHtml(formatOrder(order))}</strong><span>${escapeHtml(details || "Sem datas cadastradas")}</span><small>${escapeHtml(explanation)}</small></div>${action}</article>`;
    }).join("") : `<p class="planning-backlog-empty">${state.orders.length ? "Nenhum pedido aguardando programação. Os pedidos ativos já têm data de término ou estão em produção." : "Nenhum pedido ativo cadastrado. Ao salvar um pedido em PEDIDOS, ele aparecerá aqui automaticamente."}</p>`;
    const works = $('planningBacklogWorks');
    works.hidden = !waitingWorks.length;
    works.innerHTML = waitingWorks.length
      ? `<h4>Obras sem pedido de produção</h4>${waitingWorks.map((work) => {
        const details = [work.status === "ativa" ? "Ativa" : "Planejamento", work.start_date ? `Início: ${formatDateBR(work.start_date)}` : "", work.requested_due_date ? `Prazo: ${formatDateBR(work.requested_due_date)}` : ""].filter(Boolean).join(" · ");
        return `<div class="planning-backlog-work"><span><strong>${escapeHtml(work.work_number || work.name)}</strong>${work.work_number ? ` · ${escapeHtml(work.name)}` : ""}</span><span>${escapeHtml(details)} · a obra aparece nas datas do calendário; vincule um pedido para programar as peças</span></div>`;
      }).join("")}`
      : "";
  }

  // Prévia do pedido: seleciona um pedido, calcula a fila e só depois permite confirmar.
  function populateOrderSelect(selectedId = "") {
    const eligible = state.orders.filter((order) => !terminalStatuses.has(order.status) && !state.startedOrderIds.includes(order.id));
    $('planningOrderSelect').innerHTML = eligible.length
      ? eligible.map((order) => `<option value="${escapeHtml(order.id)}">${escapeHtml(formatOrder(order))} · ${escapeHtml(order.status)}</option>`).join("")
      : '<option value="">Nenhum pedido disponível</option>';
    $('planningOrderSelect').disabled = eligible.length === 0;
    if (selectedId && eligible.some((order) => order.id === selectedId)) $('planningOrderSelect').value = selectedId;
    return eligible;
  }

  function resetPlanPreview() {
    state.pendingPlan = null;
    state.pendingOrderId = null;
    $('orderPlanPreview').hidden = true;
    $('orderPlanPreview').innerHTML = "";
    $('infeasibleChoice').hidden = true;
    $('allowInfeasiblePlan').checked = false;
    $('commitOrderPlan').disabled = true;
    showStatus("orderPlanStatus", "");
  }

  function openOrderPlanner(orderId = "", move = null) {
    resetPlanPreview();
    state.dragContext = move;
    const eligible = populateOrderSelect(orderId);
    const selected = orderById($('planningOrderSelect').value) || eligible[0] || null;
    $('planningOrderSelect').disabled = Boolean(move) || eligible.length === 0;
    if (selected) {
      $('planningOrderStart').value = move?.startDate || selected.start_date || localToday();
      $('planningOrderDue').value = move?.dueDate || selected.requested_due_date || "";
    } else {
      $('planningOrderStart').value = localToday();
      $('planningOrderDue').value = "";
    }
    $('orderPlanTitle').textContent = move ? "Reprogramar pedido" : "Planejar pedido";
    $('orderPlanSubtitle').textContent = move
      ? `Movendo uma programação de ${formatDateBR(move.sourceDate)} para ${formatDateBR(move.targetDate)}. Revise o novo plano antes de gravar.`
      : "Defina as datas e confira a capacidade antes de gravar a programação.";
    $('orderPlanModal').hidden = false;
    if (!eligible.length) showStatus("orderPlanStatus", "Não há pedidos disponíveis para planejar.");
    if (move && selected) calculateOrderPlan();
    else setTimeout(() => $('planningOrderSelect').focus(), 0);
  }

  function closeOrderPlanner() {
    $('orderPlanModal').hidden = true;
    state.dragContext = null;
    resetPlanPreview();
  }

  function renderPlan(plan, order) {
    const queueMessages = (plan.queueWarnings || []).flatMap((entry) =>
      (entry.conflicts || []).map((conflict) => `Pedido ${entry.orderNumber || entry.orderId}: ${conflict.message}`)
    ).slice(0, 5);
    const requiresConfirmation = !plan.feasible || queueMessages.length > 0;
    const statusText = plan.feasible
      ? queueMessages.length ? "A fila tem outros pedidos com prazo inviável" : "Cabe no prazo solicitado"
      : "Plano inviável no prazo atual";
    const itemRows = (plan.items || []).map((item) => `<li>${escapeHtml(item.code || item.name || "Item")}: ${Number(item.plannedQuantity || 0)} un. programadas${Number(item.remainingQuantity || 0) ? ` · <strong>${Number(item.remainingQuantity)} un. sem data</strong>` : ""}</li>`).join("");
    const conflictText = [
      ...(plan.conflicts || []).map((conflict) => conflict.message || (conflict.type === "deadline" ? `${Number(conflict.remainingQuantity || 0)} unidades excedem a capacidade até o prazo.` : `Capacidade excedida em ${formatDateBR(conflict.date)}.`)),
      ...queueMessages,
    ].join(" ");
    const previousEnd = order?.planned_end_date ? formatDateBR(order.planned_end_date) : "sem programação";
    const nextEnd = plan.plannedEndDate ? formatDateBR(plan.plannedEndDate) : "sem data calculada";
    const timedUnits = (plan.units || []).filter((unit) => unit.steps?.length);
    const formatLocalTime = (value) => value
      ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }).format(new Date(value))
      : "a definir";
    const phaseRows = timedUnits.slice(0, 8).map((unit) => {
      const casting = unit.steps.find((step) => step.stepKind === "concretagem");
      const curing = unit.steps.find((step) => step.stepKind === "cura");
      const finishing = unit.steps.find((step) => step.stepKind === "acabamento");
      const finishingLabel = finishing?.plannedEndAt
        ? `acabamento até ${formatLocalTime(finishing.plannedEndAt)}`
        : finishing?.plannedStartAt
          ? `acabamento previsto em ${formatLocalTime(finishing.plannedStartAt)}`
          : "acabamento a definir";
      return `<li><strong>Concretagem</strong> ${formatLocalTime(casting?.plannedStartAt)}–${formatLocalTime(casting?.plannedEndAt)} · cura até ${formatLocalTime(curing?.plannedEndAt)} · ${finishingLabel}</li>`;
    }).join("");
    const phasePreview = phaseRows
      ? `<div class="plan-phases"><strong>Etapas do prazo</strong><p>Concretagem, cura e acabamento; a preparação por tipo e seção antecede a concretagem quando necessária.</p><ul>${phaseRows}</ul>${timedUnits.length > 8 ? `<span>Mostrando 8 de ${timedUnits.length} unidades.</span>` : ""}</div>`
      : "";
    const shift = state.dragContext
      ? `<p>Data da atividade: ${formatDateBR(state.dragContext.sourceDate)} → ${formatDateBR(state.dragContext.targetDate)}. Início do pedido: ${formatDateBR(order?.start_date)} → ${formatDateBR(plan.startDate)}; prazo: ${order?.requested_due_date ? formatDateBR(order.requested_due_date) : "sem prazo"} → ${plan.dueDate ? formatDateBR(plan.dueDate) : "sem prazo"}; fim planejado: ${previousEnd} → ${nextEnd}.</p>`
      : `<p>Fim estimado: ${nextEnd}${plan.dueDate ? ` · prazo solicitado ${formatDateBR(plan.dueDate)}` : " · sem prazo solicitado"}.</p>`;
    $('orderPlanPreview').innerHTML = `<h4>${escapeHtml(statusText)}</h4><div class="plan-summary-grid"><div><strong>${Number(plan.totalRequestedQuantity || 0)}</strong><span>unidades solicitadas</span></div><div><strong>${Number(plan.totalPlannedQuantity || 0)}</strong><span>unidades programadas</span></div><div><strong>${escapeHtml(plan.plannedEndDate ? formatDateBR(plan.plannedEndDate) : "—")}</strong><span>fim estimado</span></div></div><p>${escapeHtml(formatOrder(order))}</p>${shift}<ul>${itemRows || "<li>Não há itens para programar neste pedido.</li>"}</ul>${phasePreview}${requiresConfirmation ? `<div class="plan-warning">${escapeHtml(conflictText || "A capacidade não atende ao pedido dentro do período calculado.")} Se confirmar, o sistema gravará as programações possíveis da fila.</div>` : ""}`;
    $('orderPlanPreview').hidden = false;
    $('infeasibleChoice').hidden = !requiresConfirmation;
    $('allowInfeasiblePlan').checked = false;
    $('commitOrderPlan').textContent = requiresConfirmation ? "Confirmar programação da fila" : "Confirmar programação";
    $('commitOrderPlan').disabled = requiresConfirmation;
  }

  async function calculateOrderPlan(event) {
    event?.preventDefault();
    const orderId = $('planningOrderSelect').value;
    const startDate = $('planningOrderStart').value;
    const requestedDueDate = $('planningOrderDue').value || null;
    const button = $('previewOrderPlan');
    if (!orderId) return showStatus("orderPlanStatus", "Selecione um pedido.", true);
    if (!startDate || (requestedDueDate && requestedDueDate < startDate)) return showStatus("orderPlanStatus", "Informe um início e um prazo válido.", true);
    button.disabled = true;
    button.textContent = "Calculando…";
    resetPlanPreview();
    showStatus("orderPlanStatus", "Atualizando as datas do calendário e calculando capacidade e prazo.");
    try {
      const rangeEnd = requestedDueDate || addDays(startDate, 365);
      await planningRepository.rebuildCalendar(startDate, rangeEnd);
      const result = await planningRepository.planOrder({ orderId, startDate, requestedDueDate });
      const plan = result.plan || result;
      if (result.queueWarnings?.length) {
        plan.queueWarnings = result.queueWarnings;
      }
      state.pendingPlan = plan;
      state.pendingOrderId = orderId;
      renderPlan(plan, orderById(orderId));
      showStatus("orderPlanStatus", "Prévia calculada no servidor. Confirme para gravar o novo plano.");
      syncCommitButton();
    } catch (error) {
      const detailPlan = error.details?.schedules ? error.details : error.details?.plan;
      if (detailPlan) {
        state.pendingPlan = detailPlan;
        state.pendingOrderId = orderId;
        renderPlan(detailPlan, orderById(orderId));
        showStatus("orderPlanStatus", error.message || "A prévia encontrou um conflito.", true);
        syncCommitButton();
      } else {
        showStatus("orderPlanStatus", error.message || "Não foi possível calcular o plano.", true);
      }
    } finally {
      button.disabled = false;
      button.textContent = "Calcular prévia";
    }
  }

  function syncCommitButton() {
    const plan = state.pendingPlan;
    const requiresConfirmation = Boolean(plan && (!plan.feasible || plan.queueWarnings?.length));
    $('commitOrderPlan').disabled = !plan || (requiresConfirmation && !$('allowInfeasiblePlan').checked);
  }

  async function commitOrderPlan() {
    const plan = state.pendingPlan;
    const orderId = state.pendingOrderId;
    if (!plan || !orderId) return;
    if ((!plan.feasible || plan.queueWarnings?.length) && !$('allowInfeasiblePlan').checked) return showStatus("orderPlanStatus", "Marque a confirmação para gravar as programações possíveis da fila.", true);
    const button = $('commitOrderPlan');
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Gravando…";
    try {
      await planningRepository.commitOrderPlan({
        orderId,
        startDate: $('planningOrderStart').value,
        requestedDueDate: $('planningOrderDue').value || null,
        allowInfeasible: !plan.feasible || Boolean(plan.queueWarnings?.length),
      });
      closeOrderPlanner();
      await refreshPlanning();
      showToast("Programação do pedido atualizada.");
    } catch (error) {
      showStatus("orderPlanStatus", error.message || "Não foi possível gravar a programação.", true);
    } finally {
      button.textContent = oldText;
      syncCommitButton();
    }
  }

  // Edição de calendário: dia útil, exceções, atividades e configurações semanais.
  // Modais de calendário: exceções de dias, atividades e semana padrão.
  function openCalendarDay(date) {
    state.selectedDate = date;
    const day = getDay(date) || { is_working: false, capacity_minutes: 0 };
    const manual = state.exceptions.find((item) => item.kind === "personalizada" && item.start_date === date && item.end_date === date && Number(item.priority || 0) >= 100);
    $('calendarDayTitle').textContent = `Produção de ${formatDateBR(date)}`;
    $('dayDate').value = date;
    $('dayWorking').checked = Boolean(day.is_working);
    $('dayCapacity').value = day.is_working ? Number(day.capacity_minutes || 0) : 0;
    $('dayNote').value = manual?.notes || "";
    $('restoreCalendarDay').hidden = !manual;
    $('restoreCalendarDay').dataset.activityId = manual?.id || "";
    showStatus("calendarDayStatus", "");
    const events = phaseEventsForDate(date);
    $('calendarDayProduction').innerHTML = '<h4>Produção neste dia</h4>' + (events.length
      ? events.map((event) => '<div class="activity-item"><div class="activity-item-main"><strong>' + escapeHtml(phaseEventLabel(event)) + '</strong><span>' + event.quantity + ' unidade(s)' + (event.value.forecast_kind === 'quote' ? ' · orçamento simulado' : '') + '</span></div></div>').join('')
      : '<p class="form-help">Nenhuma peça programada para este dia.</p>');
    renderDayActivities(date);
    $('calendarDayModal').hidden = false;
    renderCalendar();
  }

  function renderDayActivities(date) {
    const activities = exceptionsForDate(date);
    const container = $('calendarDayActivities');
    if (!activities.length) {
      container.innerHTML = '<p class="form-help">Nenhuma atividade cadastrada para este dia.</p>';
      return;
    }
    container.innerHTML = `<h4>Atividades neste dia</h4>${activities.map((activity) => `<div class="activity-item"><div class="activity-item-main"><strong>${escapeHtml(activity.name)}</strong><span>${escapeHtml(activityKindLabels[activity.kind] || activity.kind)} · ${formatDateBR(activity.start_date)}${activity.end_date !== activity.start_date ? ` até ${formatDateBR(activity.end_date)}` : ""} · ${activity.is_working ? "concretagem liberada pela capacidade do dia" : "sem concretagem"}</span></div><div class="activity-item-actions"><button class="icon-btn" type="button" data-day-action="edit" data-activity-id="${escapeHtml(activity.id)}">Editar</button><button class="icon-btn" type="button" data-day-action="delete" data-activity-id="${escapeHtml(activity.id)}">Excluir</button></div></div>`).join("")}`;
  }

  function closeCalendarDay() {
    $('calendarDayModal').hidden = true;
    showStatus("calendarDayStatus", "");
  }

  function openCalendarActivity(activity = null, presetDate = state.selectedDate) {
    state.editingActivityId = activity?.id || null;
    $('calendarActivityTitle').textContent = activity ? "Editar atividade" : "Nova atividade";
    $('activityName').value = activity?.name || "";
    $('activityKind').value = activity?.kind || "personalizada";
    $('activityStart').value = activity?.start_date || presetDate || visibleBounds().start;
    $('activityEnd').value = activity?.end_date || presetDate || visibleBounds().start;
    $('activityWorking').checked = Boolean(activity?.is_working);
    $('activityCapacity').value = activity?.is_working ? 480 : 0;
    $('activityNotes').value = activity?.notes || "";
    $('deleteCalendarActivity').hidden = !activity;
    showStatus("calendarActivityStatus", "");
    $('calendarActivityModal').hidden = false;
    setTimeout(() => $('activityName').focus(), 0);
  }

  function closeCalendarActivity() {
    $('calendarActivityModal').hidden = true;
    state.editingActivityId = null;
    showStatus("calendarActivityStatus", "");
  }

  async function openCalendarSettings() {
    $('calendarSettingsModal').hidden = false;
    showStatus("calendarSettingsStatus", "Carregando regra semanal…");
    try {
    const result = await planningRepository.getCalendarSettings();
      state.settings = result.settings ? { ...result.settings, rules: result.rules || [] } : state.settings;
      const settings = result.settings || {};
      const rules = new Map((result.rules || []).map((rule) => [Number(rule.weekday), rule]));
      $('defaultCapacityMinutes').value = 480;
      document.querySelectorAll("[data-weekday]").forEach((input) => {
        const weekday = Number(input.dataset.weekday);
        const rule = rules.get(weekday);
        input.checked = rule ? Boolean(rule.is_working) : weekday >= 1 && weekday <= 5;
      });
      showStatus("calendarSettingsStatus", "");
    } catch (error) {
      showStatus("calendarSettingsStatus", error.message || "Não foi possível carregar a regra semanal.", true);
    }
  }

  function closeCalendarSettings() {
    $('calendarSettingsModal').hidden = true;
    showStatus("calendarSettingsStatus", "");
  }

  async function saveCalendarSettings(event) {
    event.preventDefault();
    const defaultCapacityMinutes = 480;
    const rules = [...document.querySelectorAll("[data-weekday]")].map((input) => ({
      weekday: Number(input.dataset.weekday),
      isWorking: input.checked,
      capacityMinutes: input.checked ? 480 : 0,
    }));
    const payload = { defaultCapacityMinutes, rules };
    const button = $('saveCalendarSettings');
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Salvando…";
    try {
      await planningRepository.saveCalendarSettings(payload);
      closeCalendarSettings();
      await refreshPlanning();
      showToast("Semana padrão e horário atualizados.");
    } catch (error) {
      showStatus("calendarSettingsStatus", error.message || "Não foi possível salvar a regra semanal.", true);
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  // Carregamento: evita chamadas duplicadas quando a tela atualiza em sequência.
  function refreshPlanning(options = {}) {
    if (options instanceof Event) options = {};
    const nextOptions = {
      rebuildCalendar: options.rebuildCalendar !== false,
      quiet: options.quiet === true,
    };
    if (state.refreshPromise) {
      state.refreshPending = true;
      state.refreshRebuildCalendar ||= nextOptions.rebuildCalendar;
      state.refreshQuiet &&= nextOptions.quiet;
      return state.refreshPromise;
    }
    state.refreshPromise = (async () => {
      let currentOptions = nextOptions;
      do {
        state.refreshPending = false;
        await refreshPlanningNow(currentOptions);
        currentOptions = {
          rebuildCalendar: state.refreshRebuildCalendar,
          quiet: state.refreshQuiet,
        };
        state.refreshRebuildCalendar = false;
        state.refreshQuiet = true;
      } while (state.refreshPending);
    })().finally(() => { state.refreshPromise = null; });
    return state.refreshPromise;
  }

  async function refreshPlanningNow({ rebuildCalendar = true, quiet = false } = {}) {
    const stateContainer = $('planningCalendarState');
    const config = window.PRELUX_CONFIG || {};
    if (!config.supabaseUrl || !config.supabaseAnonKey) {
      stateContainer.className = "calendar-placeholder";
      stateContainer.innerHTML = '<div><strong>Calendário visual preparado</strong><p>Configure o acesso ao backend para carregar dias úteis, pedidos e programações.</p></div>';
      return;
    }
    const range = visibleBounds();
    if (!quiet || !state.days.length) {
      stateContainer.className = "calendar-placeholder";
      stateContainer.innerHTML = '<div><strong>Carregando calendário…</strong><p>Buscando capacidade, exceções e programações.</p></div>';
    }
    try {
      if (rebuildCalendar) await planningRepository.rebuildCalendar(range.start, range.end);
      const [calendar, planning, settings, operations] = await Promise.all([
        planningRepository.getCalendar(range.start, range.end),
        planningRepository.getPlanningData(range.start, range.end),
        planningRepository.getCalendarSettings(),
        operationsRepository.getOperationsData().catch(() => null),
      ]);
      state.lastResumeRefreshAt = Date.now();
      if (state.confirmingScenario) return;
      state.days = calendar.days || [];
      state.exceptions = calendar.exceptions || [];
      const previousOrdersById = new Map(state.orders.map((order) => [order.id, order]));
      const operationOrders = operations?.orders || [];
      const operationOrderById = new Map(operationOrders.map((order) => [order.id, order]));
      const planningOrders = planning.orders || [];
      const planningOrderIds = new Set(planningOrders.map((order) => order.id));
      state.orders = [
        ...planningOrders.map((order) => {
          const fallbackOrder = operationOrderById.get(order.id) || (!operations ? previousOrdersById.get(order.id) : null) || {};
          return { ...fallbackOrder, ...order, work_id: order.work_id || fallbackOrder.work_id, work_name: order.work_name || fallbackOrder.work_name || "", client_name: order.client_name || fallbackOrder.client_name || "" };
        }),
        ...(operations ? operationOrders : state.orders).filter((order) => !planningOrderIds.has(order.id)),
      ];
      if (operations) state.works = operations.works || [];
      state.schedules = planning.schedules || [];
      state.unitPlanningAvailable = Array.isArray(planning.productionOrders);
      state.productionOrders = planning.productionOrders || [];
      state.startedOrderIds = planning.startedOrderIds || [];
      state.settings = settings.settings ? { ...settings.settings, rules: settings.rules || [] } : state.settings;
      const previousScenarioInputKey = state.scenarioInputKey;
      state.selectedQuoteIds = new Set([...state.selectedQuoteIds].filter((id) =>
        state.orders.some((order) => order.id === id && order.status === "orcamento")
      ));
      const nextScenarioInputKey = scenarioInputKey();
      const inputsChanged = Boolean(previousScenarioInputKey) && previousScenarioInputKey !== nextScenarioInputKey;
      const scenarioAlreadyValid = Boolean(state.scenario) && !state.scenarioDirty && !state.simulationError && state.scenarioInputKey === nextScenarioInputKey;
      if (inputsChanged) {
        invalidateScenario();
      }
      renderCalendar();
      // Só re-simula quando ainda não há cenário válido para estes dados ou quando os dados realmente mudaram.
      if (!scenarioAlreadyValid && (!quiet || inputsChanged || !state.scenario)) {
        await simulateSelectedOrders({ preserveWhileLoading: quiet && Boolean(state.scenario) });
      }
    } catch (error) {
      if (quiet && state.days.length) return;
      state.scenario = null;
      state.scenarioUnits = null;
      state.simulationError = error.message || "Não foi possível carregar o planejamento.";
      state.scenarioDirty = false;
      renderScenario();
      stateContainer.className = "calendar-placeholder";
      stateContainer.innerHTML = `<div><strong>Não foi possível carregar o calendário</strong><p>${escapeHtml(error.message || "Verifique a configuração da API.")}</p></div>`;
      $('planningBacklogCount').textContent = "—";
      $('planningBacklogList').innerHTML = `<p class="planning-backlog-empty">Não foi possível carregar os pedidos do cadastro: ${escapeHtml(error.message || "a próxima tentativa será automática")}</p>`;
      $('planningBacklogWorks').hidden = true;
      showToast("Falha ao atualizar o calendário.");
    }
  }

  async function saveCalendarDay(event) {
    event.preventDefault();
    const date = $('dayDate').value;
    if (!date) return;
    const button = $('saveCalendarDay');
    const oldText = button.textContent;
    button.disabled = true;
    button.textContent = "Salvando…";
    try {
      await planningRepository.saveCalendarDay({
        id: $('restoreCalendarDay').dataset.activityId || undefined,
        startDate: date,
        endDate: date,
        name: $('dayNote').value.trim() || `Ajuste manual de ${formatDateBR(date)}`,
        isWorking: $('dayWorking').checked,
        capacityMinutes: $('dayWorking').checked ? Number($('dayCapacity').value) : 0,
        notes: $('dayNote').value.trim(),
      });
      closeCalendarDay();
      await refreshPlanning();
      showToast("Ajuste do dia salvo.");
    } catch (error) {
      showStatus("calendarDayStatus", error.message || "Não foi possível salvar o ajuste.", true);
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  async function saveCalendarActivity(event) {
    event.preventDefault();
    const startDate = $('activityStart').value;
    const endDate = $('activityEnd').value;
    if (!startDate || !endDate || endDate < startDate) return showStatus("calendarActivityStatus", "Informe um período válido.", true);
    const button = $('saveCalendarActivity');
    const oldText = button.textContent;
    const wasEditing = Boolean(state.editingActivityId);
    button.disabled = true;
    button.textContent = "Salvando…";
    try {
      await planningRepository.saveCalendarActivity({
        id: state.editingActivityId || undefined,
        name: $('activityName').value.trim(),
        kind: $('activityKind').value,
        startDate,
        endDate,
        isWorking: $('activityWorking').checked,
        capacityMinutes: $('activityWorking').checked ? 480 : 0,
        notes: $('activityNotes').value.trim(),
      });
      closeCalendarActivity();
      await refreshPlanning();
      showToast(wasEditing ? "Atividade atualizada." : "Atividade adicionada.");
    } catch (error) {
      showStatus("calendarActivityStatus", error.message || "Não foi possível salvar a atividade.", true);
    } finally {
      button.disabled = false;
      button.textContent = oldText;
    }
  }

  async function deleteCalendarActivity(id, closeDay = false) {
    if (!id || !confirm("Excluir esta atividade do calendário?")) return;
    try {
      const bounds = visibleBounds();
      await planningRepository.deleteCalendarActivity(id, bounds.start, bounds.end);
      if (closeDay) closeCalendarDay();
      else closeCalendarActivity();
      await refreshPlanning();
      showToast("Atividade excluída.");
    } catch (error) {
      showToast(error.message || "Não foi possível excluir a atividade.");
    }
  }

  // Controles de navegação e eventos DOM conectados uma única vez na inicialização.
  // Interações: navegação entre períodos, seleção de modo e reagendamento por arraste.
  function changePeriod(direction) {
    const date = new Date(`${anchorDate()}T00:00:00.000Z`);
    if (state.mode === "week") date.setUTCDate(date.getUTCDate() + direction * 7);
    // Dia 1 antes de somar meses: 31/01 + 1 mês não pode virar 03/03.
    else date.setUTCMonth(date.getUTCMonth() + direction, 1);
    $('planningAnchor').value = isoDate(date);
    refreshPlanning();
  }

  function setCalendarMode(mode) {
    state.mode = mode;
    document.querySelectorAll("[data-calendar-mode]").forEach((button) => {
      button.setAttribute("aria-pressed", String(button.dataset.calendarMode === mode));
    });
    refreshPlanning();
  }

  function handleCalendarClick(event) {
    const orderEvent = event.target.closest("[data-order-event]");
    if (orderEvent) {
      event.preventDefault();
      showToast("Consulte a previsão no cenário acima. A confirmação da nova fila estará disponível após a integração de produção.");
      return;
    }
    const activityButton = event.target.closest("[data-day-action]");
    if (activityButton) {
      const activity = state.exceptions.find((item) => item.id === activityButton.dataset.activityId);
      if (activityButton.dataset.dayAction === "edit" && activity) {
        closeCalendarDay();
        openCalendarActivity(activity);
      } else if (activityButton.dataset.dayAction === "delete") deleteCalendarActivity(activity?.id, true);
      return;
    }
    const day = event.target.closest("[data-calendar-date]");
    if (day) openCalendarDay(day.dataset.calendarDate);
  }

  function handleDragStart(event) {
    const item = event.target.closest('[data-order-event][draggable="true"]');
    if (!item) return;
    const { orderEvent, workDate } = item.dataset;
    const payload = JSON.stringify({ orderId: orderEvent, sourceDate: workDate });
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", payload);
  }

  function handleDragOver(event) {
    const day = event.target.closest("[data-calendar-date]");
    if (!day) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    day.classList.add("drag-over");
  }

  function handleDragLeave(event) {
    const day = event.target.closest("[data-calendar-date]");
    if (day && !day.contains(event.relatedTarget)) day.classList.remove("drag-over");
  }

  async function handleDrop(event) {
    const day = event.target.closest("[data-calendar-date]");
    if (!day) return;
    event.preventDefault();
    day.classList.remove("drag-over");
    let dropped;
    try { dropped = JSON.parse(event.dataTransfer.getData("text/plain")); } catch { return; }
    if (!dropped.orderId || !dropped.sourceDate || dropped.sourceDate === day.dataset.calendarDate) return;
    const order = orderById(dropped.orderId);
    if (!order) return showToast("O pedido não está disponível neste período.");
    if (state.startedOrderIds.includes(dropped.orderId)) return showToast("Este pedido já tem produção iniciada ou concluída e não pode ser replanejado.");
    const delta = dateDistance(dropped.sourceDate, day.dataset.calendarDate);
    const newStart = addDays(order.start_date, delta);
    const newDue = order.requested_due_date ? addDays(order.requested_due_date, delta) : "";
    openOrderPlanner(dropped.orderId, {
      sourceDate: dropped.sourceDate,
      targetDate: day.dataset.calendarDate,
      startDate: newStart,
      dueDate: newDue,
    });
  }

  // Eventos da tela ficam reunidos no final; as funções acima não registram
  // ouvintes até que esta área seja inicializada pelo ponto de entrada.
  document.querySelectorAll("[data-calendar-mode]").forEach((button) => button.addEventListener("click", () => setCalendarMode(button.dataset.calendarMode)));
  $('planningAnchor').value = localToday();
  $('planningPdfBtn').addEventListener("click", async () => {
    const button = $('planningPdfBtn');
    button.disabled = true;
    button.textContent = "Preparando calendário…";
    try {
      // Atualiza a fila antes de imprimir para não exportar datas de uma
      // simulação antiga ou de um mês que ficou aberto na tela.
      await refreshPlanning();
      if (state.simulationError) throw new Error(state.simulationError);
      const productionPeriods = state.startedOrderIds.length
        ? (await planningRepository.getPlanningPeriods(state.startedOrderIds)).periods
        : [];
      const report = buildPlanningPrintReport({
        orders: state.orders,
        scenarioOrders: state.scenario?.orders || [],
        startedOrderIds: state.startedOrderIds,
        productionPeriods,
      });
      if (!report.months.length) {
        showToast("Ainda não há datas de produção para montar o calendário em PDF.");
        return;
      }
      const generatedAt = new Intl.DateTimeFormat("pt-BR", {
        dateStyle: "short", timeStyle: "short",
      }).format(new Date());
      $('planningPrintReport').innerHTML = renderPlanningPrintReport(report, { generatedAt });
      await Promise.all([...$('planningPrintReport').querySelectorAll(".planning-print-page-background")].map(waitForPrintImage));
      const previousTitle = document.title;
      const restorePrintView = () => {
        document.body.classList.remove("planning-report-print");
        document.title = previousTitle;
        window.removeEventListener("afterprint", restorePrintView);
      };
      document.title = "PRELUX - Calendário de produção";
      document.body.classList.add("planning-report-print");
      window.addEventListener("afterprint", restorePrintView, { once: true });
      try {
        window.print();
      } catch (error) {
        restorePrintView();
        throw error;
      }
    } catch (error) {
      showToast(error.message || "Não foi possível gerar o calendário em PDF.");
    } finally {
      button.disabled = false;
      button.textContent = "Calendário em PDF";
    }
  });
  $('planningAnchor').addEventListener("change", refreshPlanning);
  $('planningPrevious').addEventListener("click", () => changePeriod(-1));
  $('planningNextPeriod').addEventListener("click", () => changePeriod(1));
  $('planningNextBtn').addEventListener("click", () => {
    navigate("pedidos");
    window.dispatchEvent(new CustomEvent("prelux:labels:select"));
  });
  $('planningActivityBtn').addEventListener("click", () => openCalendarActivity());
  $('planningSettingsBtn').addEventListener("click", openCalendarSettings);
  $('planningOrderBtn').addEventListener("click", () => $('planningScenario').scrollIntoView({ behavior: "smooth", block: "start" }));
  $('planningSimulateBtn').addEventListener("click", simulateSelectedOrders);
  $('planningConfirmBtn').addEventListener("click", confirmProductionScenario);
  $('planningScenarioQuotes').addEventListener("change", (event) => {
    if (!event.target.matches('input[type="checkbox"]')) return;
    if (event.target.checked) state.selectedQuoteIds.add(event.target.value);
    else state.selectedQuoteIds.delete(event.target.value);
    markScenarioForManualRecalculation();
  });
  $('planningBacklogList').addEventListener("click", (event) => {
    const button = event.target.closest("[data-simulate-order-id]");
    if (!button) return;
    state.selectedQuoteIds.add(button.dataset.simulateOrderId);
    markScenarioForManualRecalculation();
    $('planningScenario').scrollIntoView({ behavior: "smooth", block: "start" });
  });
  $('planningCalendarState').addEventListener("click", handleCalendarClick);
  $('planningCalendarState').addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("[data-calendar-date]")) {
      event.preventDefault();
      openCalendarDay(event.target.dataset.calendarDate);
    }
  });
  // A gravação e o arraste do plano antigo ficam inativos até a confirmação
  // transacional do motor novo. As visões desta etapa são somente leitura.
  $('planningOrderSelect').addEventListener("change", () => {
    const order = orderById($('planningOrderSelect').value);
    resetPlanPreview();
    if (order) {
      $('planningOrderStart').value = order.start_date || localToday();
      $('planningOrderDue').value = order.requested_due_date || "";
    }
  });
  function planningViewIsActive() {
    return !$('planningView').hidden && document.visibilityState === "visible";
  }

  function planningInteractionIsActive() {
    const active = document.activeElement;
    const editingField = active && $('planningView').contains(active) && active.matches("input, select, textarea");
    const openDialog = ["calendarDayModal", "calendarActivityModal", "calendarSettingsModal", "orderPlanModal"]
      .some((id) => !$(id).hidden);
    return Boolean(
      editingField
      || openDialog
      || state.confirmingScenario
      || state.simulatingScenario
      || state.selectedQuoteIds.size > 0,
    );
  }

  function requestPlanningRefresh(options = {}) {
    if (!planningViewIsActive()) return;
    if (planningInteractionIsActive()) {
      state.deferredRefresh = options;
      return;
    }
    refreshPlanning(options);
  }

  function refreshPlanningOnResume() {
    if (!planningViewIsActive() || planningInteractionIsActive()) return;
    if (Date.now() - state.lastResumeRefreshAt < 5_000) return;
    state.lastResumeRefreshAt = Date.now();
    refreshPlanning({ rebuildCalendar: false, quiet: true });
  }

  $('planningView').addEventListener("focusout", () => {
    window.setTimeout(() => {
      if (!state.deferredRefresh || planningInteractionIsActive()) return;
      const options = state.deferredRefresh;
      state.deferredRefresh = null;
      requestPlanningRefresh(options);
    }, 0);
  });
  window.addEventListener("prelux:operations:changed", () => {
    if (state.confirmingScenario) {
      state.deferredRefresh = { rebuildCalendar: false, quiet: true };
      return;
    }
    invalidateScenario();
    renderCalendar();
    requestPlanningRefresh({ rebuildCalendar: false, quiet: true });
  });
  // A navegação sinaliza a abertura da aba; atualizamos o calendário nesse momento.
  window.addEventListener("prelux:planning:open", () => refreshPlanning());
  window.setInterval(() => {
    if (!planningViewIsActive() || planningInteractionIsActive()) return;
    refreshPlanning({ rebuildCalendar: false, quiet: true });
  }, 30_000);
  window.addEventListener("focus", refreshPlanningOnResume);
  document.addEventListener("visibilitychange", refreshPlanningOnResume);
  function bindBackdropClose(modalId, onClose) {
    const backdrop = $(modalId);
    let downOnBackdrop = false;
    let upOnBackdrop = false;
    backdrop.addEventListener("pointerdown", (event) => {
      downOnBackdrop = event.target === backdrop;
      upOnBackdrop = false;
    });
    backdrop.addEventListener("pointerup", (event) => {
      upOnBackdrop = event.target === backdrop;
    });
    backdrop.addEventListener("click", (event) => {
      const shouldClose = downOnBackdrop && upOnBackdrop && event.target === backdrop;
      downOnBackdrop = false;
      upOnBackdrop = false;
      if (shouldClose) onClose();
    });
  }
  $('closeCalendarDay').addEventListener("click", closeCalendarDay);
  $('cancelCalendarDay').addEventListener("click", closeCalendarDay);
  bindBackdropClose("calendarDayModal", closeCalendarDay);
  $('calendarDayForm').addEventListener("submit", saveCalendarDay);
  $('restoreCalendarDay').addEventListener("click", () => deleteCalendarActivity($('restoreCalendarDay').dataset.activityId, true));
  $('closeCalendarActivity').addEventListener("click", closeCalendarActivity);
  $('cancelCalendarActivity').addEventListener("click", closeCalendarActivity);
  bindBackdropClose("calendarActivityModal", closeCalendarActivity);
  $('calendarActivityForm').addEventListener("submit", saveCalendarActivity);
  $('deleteCalendarActivity').addEventListener("click", () => deleteCalendarActivity(state.editingActivityId));
  $('calendarDayActivities').addEventListener("click", handleCalendarClick);
  $('activityWorking').addEventListener("change", () => { $('activityCapacity').value = $('activityWorking').checked ? 480 : 0; });
  $('closeCalendarSettings').addEventListener("click", closeCalendarSettings);
  $('cancelCalendarSettings').addEventListener("click", closeCalendarSettings);
  bindBackdropClose("calendarSettingsModal", closeCalendarSettings);
  $('calendarSettingsForm').addEventListener("submit", saveCalendarSettings);
}
