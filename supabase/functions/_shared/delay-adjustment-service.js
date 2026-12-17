/** Registra pelo contrato existente e sincroniza apenas a previsão do pedido. */
export async function saveOrderDelayAdjustment(db, organizationId, record) {
      const { data, error } = await db.rpc("save_delay_adjustment", {
        p_org_id: organizationId,
        p_order_id: record.orderId,
        p_reason: record.reason,
        p_occurred_on: record.occurredOn,
        p_adjusted_forecast_end: record.adjustedForecastEndDate,
        p_recorded_by: record.recordedBy,
      });
      if (error) throw error;
      // A RPC existente altera as unidades e o histórico. Atualiza a previsão do
      // pedido sem alterar o prazo solicitado nem reprogramar etapas iniciadas.
      const forecastResult = await db.from("production_orders").select("forecast_end_date")
        .eq("organization_id", organizationId).eq("order_id", record.orderId).neq("status", "cancelled")
        .order("forecast_end_date", {ascending:false, nullsFirst:false}).limit(1).maybeSingle();
      const updateResult = forecastResult.error ? forecastResult : await db.from("orders")
        .update({forecast_end_date:forecastResult.data?.forecast_end_date || record.adjustedForecastEndDate || null})
        .eq("organization_id", organizationId).eq("id", record.orderId);
      return { adjustment: data, warning: updateResult.error
        ? "Ajuste registrado. Não foi possível atualizar a previsão resumida do pedido; confira o histórico antes de tentar novamente." : null };
}
