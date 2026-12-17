/** Faixas do heatmap: o excesso também inclui uso num dia sem capacidade. */
export function capacityHeat({occupied,available}) {
 return occupied > available ? "capacity-over" : available > 0 && occupied / available >= .75 ? "capacity-high" : "";
}
