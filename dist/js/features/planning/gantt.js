import { escapeHtml } from "../../core/html.js";
import { addDays, dateDistance, formatDateBR } from "../../core/dates.js";
import { calendarProductionEvents } from "./scenario-calendar.js";
import { capacityHeat } from "./capacity.js";
export function renderGanttView({ start, end, displayUnits, activeCalendarOrders, activeCalendarWorks, spanOverlaps, spanContains, getDay, capacityStats, dailyCapacityTitle, phaseEventLabel, phaseEventShortLabel = phaseEventLabel, forecastClass }) {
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
    );
    const worksWithDates = activeCalendarWorks().filter((work) => spanOverlaps(work, start, end));
    const template = `--gantt-days:${count}`;
    const headings = Array.from({ length: count }, (_, index) => {
      const date = addDays(start, index);
      const day = getDay(date) || { is_working: false };
      const stats = capacityStats(date);
      const capacity = dailyCapacityTitle(date);
      return `<div class="gantt-cell ${capacityHeat(stats)} ${day.is_working ? "" : "off"}" data-calendar-date="${date}" title="${formatDateBR(date)} · ${day.is_working ? `${stats.occupied}/${stats.available} min` : "sem produção"}${capacity ? ` · ${capacity}` : ""}"><span>${Number(date.slice(-2))}</span><small>${day.is_working ? `${stats.occupied}/${stats.available}` : "—"}</small></div>`;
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
    const eventsByDate = new Map(Array.from({length:count},(_,i)=>{const date=addDays(start,i); return [date,calendarProductionEvents(unitsInRange,date,Boolean(getDay(date)?.is_working))];}));
    for (const [kind,label,className] of [["preparation","Preparação","preparation-work"],["casting","Concretagem","casting-work"],["curing","Cura · dias corridos","curing-work"],["finish","Acabamento","finish-work"]]) {
      appendRow(label,date=>eventsByDate.get(date).filter(event=>event.kind===kind).map(event=>
        '<span class="gantt-work '+className+' '+forecastClass(event.value)+'" title="'+escapeHtml(phaseEventLabel(event))+'">'+escapeHtml(phaseEventShortLabel(event))+'</span>'
      ).join(""),"phase-label");
    }
    rows += `<div class="gantt-stage-heading">Datas dos pedidos e das obras cadastradas</div>`;
    for (const order of ordersWithDates) {
      appendRow(`Pedido · ${order.order_number || "Sem número"}`, (date) => spanContains(order, date) ? '<span class="gantt-order-window" aria-hidden="true"></span>' : "", "order-label");
    }
    for (const work of worksWithDates) {
      appendRow(`Obra · ${work.work_number || work.name}`, (date) => spanContains(work, date) ? '<span class="gantt-work-window" aria-hidden="true"></span>' : "", "work-label");
    }
    const hasRows = ordersWithDates.length > 0 || worksWithDates.length > 0;
    const hasPhaseEvents = unitsInRange.length > 0;
    const empty = hasRows || hasPhaseEvents ? "" : '<div class="gantt-empty">Nenhuma concretagem, etapa, pedido ou obra neste mês.</div>';
    return { html: `<div class="gantt-wrap"><div class="gantt-group"><div class="gantt-resource">Etapas de produção<span>${count} dias · capacidade diária em minutos</span></div><div class="gantt-timeline gantt-head" style="${template}"><div class="gantt-label">Etapa / recurso</div>${headings}</div><div class="gantt-timeline" style="${template}">${rows}${empty}</div></div></div>`,
    title: `Gantt · ${new Date(`${start}T00:00:00.000Z`).toLocaleDateString("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).replace(/^./u, letter => letter.toLocaleUpperCase("pt-BR"))}` };
  }
