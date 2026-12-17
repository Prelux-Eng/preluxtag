let lastSync=null;
let render=()=>{};
/** Somente respostas concluídas da API avançam a última sincronização. */
export function markSuccessfulSync(date=new Date()) { lastSync=date; render(); }
export function initializeSyncStatus() {
 const element=document.getElementById("syncStatus");
 if(!element) return;
 render=()=>{
  const online=navigator.onLine!==false;
  element.dataset.online=String(online);
  const state=online?"Online":"Offline";
  const detail=lastSync ? "Última sincronização: "+lastSync.toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"medium"}) : "Sem sincronização nesta sessão";
  // No celular o detalhe fica só para leitores de tela e no title; o estado continua visível.
  const stateEl=document.createElement("span"); stateEl.className="sync-state"; stateEl.textContent=state;
  const detailEl=document.createElement("span"); detailEl.className="sync-detail"; detailEl.textContent=" · "+detail;
  element.replaceChildren(stateEl,detailEl);
  element.title=state+" · "+detail;
 };
 window.addEventListener("online",render);
 window.addEventListener("offline",render);
 render();
}
