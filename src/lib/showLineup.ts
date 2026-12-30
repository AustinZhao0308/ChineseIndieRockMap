type Stop = {id?:string; label?:string; guestBandIds?:string[]};
type Group = {day:string; stopId?:string; bandIds:string[]};
export function splitLineup(groups:Group[], stops:Stop[]) {
  if(!stops.length) return groups;
  // Unscoped legacy groups cover the whole tour, except explicit day lists.
  const indexed = stops.length > 1 && groups.length===stops.length && groups.every(g=>!g.stopId);
  return stops.map((s,i)=>{
    const applicable=groups.filter((g,j)=>g.stopId ? g.stopId===s.id : !indexed || i===j);
    return {day:s.label || '演出阵容',bandIds:[...new Set([...applicable.flatMap(g=>g.bandIds),...s.guestBandIds||[]])]};
  });
}
export function saveLineup(groups:Group[],stops:Stop[]) {
  return stops.map((s,i)=>({day:stops.length>1?s.label:'演出阵容',stopId:s.id,bandIds:[...new Set(groups[i]?.bandIds||[])]}));
}
