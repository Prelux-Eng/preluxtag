import { escapeHtml } from "../../core/html.js";
import { formatDateBR as dateBR } from "../../core/dates.js";
import { delayAdjustmentHistory } from "./delay-adjustments.js";
export function renderOrderPlanning(order, units, {localDateKey, productionStepLabels, stepLabel, statusLabel, badge, timeZone, adjustments}) {
    const days = new Map();
    for (const unit of units) {
      for (const step of unit.steps || []) {
        if (step.status === "cancelled") continue;
        const key = step.planned_start_at ? localDateKey(step.planned_start_at) : "";
        if (!days.has(key)) days.set(key, new Map());
        const phases = days.get(key);
        if (!phases.has(step.step_kind)) phases.set(step.step_kind, { steps: [], units: new Set() });
        const phase = phases.get(step.step_kind);
        phase.steps.push(step);
        phase.units.add(unit.id);
      }
    }
    const phaseOrder = Object.keys(productionStepLabels);
    const time = (value) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone });
    const dayHtml = [...days.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b))).map((key) => {
      const rows = [...days.get(key).entries()].sort(([a], [b]) => phaseOrder.indexOf(a) - phaseOrder.indexOf(b)).map(([kind, phase]) => {
        const starts = phase.steps.map((step) => step.planned_start_at).filter(Boolean).sort();
        const ends = phase.steps.map((step) => step.planned_end_at || step.planned_start_at).filter(Boolean).sort();
        const endDate = ends.length ? ends[ends.length - 1] : "";
        const period = starts.length
          ? `${time(starts[0])} – ${endDate ? (localDateKey(endDate) !== key ? `${new Date(endDate).toLocaleDateString("pt-BR", {timeZone})} ` : "") + time(endDate) : "—"}`
          : "Sem horário planejado";
        const counts = new Map();
        phase.steps.forEach((step) => counts.set(step.status, (counts.get(step.status) || 0) + 1));
        const overall = phase.steps.every((step) => step.status === "done") ? "done" : phase.steps.some((step) => step.status === "in_progress") ? "in_progress" : "planned";
        const breakdown = [...counts.entries()].map(([status, count]) => `${count} ${statusLabel(status).toLocaleLowerCase("pt-BR")}`).join(" · ");
        return `<tr><td>${escapeHtml(stepLabel(kind))}</td><td>${phase.units.size}</td><td>${escapeHtml(period)}</td><td>${badge(overall)}<span class="muted">${escapeHtml(breakdown)}</span></td></tr>`;
      }).join("");
      return `<section class="order-section"><h4>${key ? dateBR(key) : "Sem data planejada"}</h4><div class="table-wrap"><table class="operations-table"><thead><tr><th>Etapa</th><th>Unidades</th><th>Horário</th><th>Situação</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }).join("");
    return `<div class="operations-list-head"><div><h3>Etapas planejadas</h3><p>Etapas das unidades deste pedido, agrupadas por data.</p></div><div class="actions">${!["concluido", "entregue", "cancelado"].includes(order.status) && days.size ? '<button class="btn" type="button" data-adjust-deadline>Ajustar prazo</button>' : ""}<button class="btn" type="button" data-order-planning>Ver no calendário</button></div></div>
      ${delayAdjustmentHistory(adjustments.filter(item=>item.order_id===order.id))}
      ${dayHtml || `<p class="order-empty">Nenhuma etapa planejada. Confirme o pedido no Planejamento para gerar as etapas.</p>`}`;
  }

