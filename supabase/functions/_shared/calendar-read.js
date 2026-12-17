import { buildCalendarDays } from "./calendar.js";
/** Calcula dias a partir das regras atuais sem persistir durante leitura/polling. */
export async function readCalendar(db, organizationId, startDate, endDate) {
  const [{ data: settings, error: settingsError }, { data: rules, error: rulesError }, { data: exceptions, error: exceptionsError }, { data: capacity, error: capacityError }] = await Promise.all([
    db.from("calendar_settings").select("default_capacity_minutes, planning_horizon_days").eq("organization_id", organizationId).maybeSingle(),
    db.from("calendar_working_rules").select("weekday, is_working, capacity_minutes").eq("organization_id", organizationId),
    db.from("calendar_exceptions").select("id, name, kind, start_date, end_date, is_working, capacity_minutes, priority, notes, is_active, created_at, updated_at").eq("organization_id", organizationId).eq("is_active", true).lte("start_date", endDate).gte("end_date", startDate).order("start_date").order("priority", { ascending: false }),
    db.from("v_capacity_daily").select("date, is_working, capacity_minutes, planned_minutes, actual_quantity, occupancy_percent").eq("organization_id", organizationId).gte("date", startDate).lte("date", endDate).order("date"),
  ]);
  if (settingsError) throw settingsError;
  if (rulesError) throw rulesError;
  if (exceptionsError) throw exceptionsError;
  if (capacityError) throw capacityError;
  const days = buildCalendarDays({startDate,endDate,settings:settings || {},rules:rules || [],exceptions:exceptions || []});
  const usage = new Map((capacity || []).map(row=>[row.date,row]));
  return { days, exceptions: exceptions || [], capacity: days.map(day=>{
    const row=usage.get(day.date) || {planned_minutes:0,actual_quantity:0};
    return {...row,date:day.date,is_working:day.is_working,capacity_minutes:day.capacity_minutes,
      occupancy_percent:day.capacity_minutes ? Number(row.planned_minutes || 0)/day.capacity_minutes*100 : 0};
  }) };
}
