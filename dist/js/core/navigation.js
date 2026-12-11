/*
 * Navega entre Pedidos, Produzir, Planejamento, Engenharia, Projetos, Cadastros e Etiquetas.
 * Pedidos, Produzir, Engenharia, Projetos e Cadastros compartilham o módulo de operações.
 * O topo mostra o grupo da página (ou o caminho "Pedidos › número" na página do pedido).
 * Em telas estreitas o menu vira uma faixa que rola para os lados (scroll-strip.js),
 * e a aba aberta é trazida para o centro dela.
 */
import { installScrollStrips, refreshScrollStrips, revealInScrollStrip } from "./scroll-strip.js";

export function initializeNavigation() {
  const tabs = [...document.querySelectorAll(".nav [role=tab][data-view]")];
  const tabList = tabs[0]?.closest("[role=tablist]");
  const compactNavigation = window.matchMedia("(max-width: 1100px)");
  installScrollStrips();
  const updateOrientation = () => {
    tabList?.setAttribute("aria-orientation", compactNavigation.matches ? "horizontal" : "vertical");
    refreshScrollStrips(tabList?.closest(".sidebar") || document);
    revealInScrollStrip(tabs.find((tab) => tab.classList.contains("active")), { animate: false });
  };
  const operationsPanel = document.getElementById("operationsView");
  const operationStages = {
    pedidos: "orders",
    engenharia: "engineering",
    projeto: "projects",
    produzir: "produzir",
    cadastros: "cadastros",
  };
  const panels = {
    ...Object.fromEntries(Object.keys(operationStages).map((view) => [view, operationsPanel])),
    planejamento: document.getElementById("planningView"),
    etiquetas: document.getElementById("etiquetasView"),
  };
  const pageTitles = {
    pedidos: "Pedidos",
    engenharia: "Engenharia",
    projeto: "Projetos",
    produzir: "Produzir",
    planejamento: "Planejamento",
    cadastros: "Obras e peças",
    etiquetas: "Etiquetas",
  };
  const pageGroups = {
    pedidos: "Operação",
    produzir: "Operação",
    planejamento: "Operação",
    engenharia: "Engenharia",
    projeto: "Engenharia",
    cadastros: "Cadastros",
    etiquetas: "Saída",
  };
  const openEvents = {
    planejamento: "prelux:planning:open",
    etiquetas: "prelux:labels:open",
    ...Object.fromEntries(Object.keys(operationStages).map((view) => [view, "prelux:operations:open"])),
  };
  const crumb = document.getElementById("topbarCrumb");
  const titleElement = document.getElementById("pageTitle");
  let currentView = "pedidos";
  // Número do pedido aberto na página do pedido (null fora dela).
  let orderLabel = null;

  function renderTopbar() {
    const title = pageTitles[currentView];
    if (orderLabel && currentView === "pedidos") {
      if (crumb) {
        crumb.innerHTML = '<button type="button" class="crumb-link" data-crumb-home>Pedidos</button><span class="crumb-sep" aria-hidden="true">›</span><span class="crumb-current" aria-current="page"></span>';
        crumb.querySelector(".crumb-current").textContent = orderLabel;
      }
      titleElement.textContent = orderLabel;
      document.title = "PRELUX · " + orderLabel;
    } else {
      if (crumb) {
        crumb.innerHTML = '<span class="topbar-group"></span>';
        crumb.querySelector(".topbar-group").textContent = pageGroups[currentView] || "";
      }
      titleElement.textContent = title;
      document.title = "PRELUX · " + title;
    }
  }

  updateOrientation();
  compactNavigation.addEventListener("change", updateOrientation);

  function activate(view, { focusTab = false, detail } = {}) {
    if (!panels[view] || !tabs.some((tab) => tab.dataset.view === view)) return;
    tabs.forEach((tab) => {
      const selected = tab.dataset.view === view;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
      if (selected && focusTab) tab.focus();
    });
    const selectedPanel = panels[view];
    new Set(Object.values(panels)).forEach((panel) => { panel.hidden = panel !== selectedPanel; });
    const title = pageTitles[view];
    const selectedTab = tabs.find((tab) => tab.dataset.view === view);
    revealInScrollStrip(selectedTab);
    selectedPanel.setAttribute("aria-labelledby", selectedTab.id);
    selectedPanel.setAttribute("aria-label", title);
    currentView = view;
    orderLabel = null;
    // Sair de Pedidos limpa a rota do pedido (#/pedidos/<id>).
    if (view !== "pedidos" && /^#\/pedidos/.test(location.hash)) {
      history.replaceState(null, "", location.pathname + location.search);
    }
    renderTopbar();
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (openEvents[view]) {
      const eventDetail = operationStages[view]
        ? { ...(detail || {}), stage: operationStages[view] }
        : detail;
      const options = eventDetail === undefined ? undefined : { detail: eventDetail };
      window.dispatchEvent(new CustomEvent(openEvents[view], options));
    }
  }

  // A página do pedido informa o número para o topo e o título da aba.
  window.addEventListener("prelux:header:order", (event) => {
    orderLabel = event.detail?.label || null;
    renderTopbar();
  });
  crumb?.addEventListener("click", (event) => {
    if (event.target.closest("[data-crumb-home]")) activate("pedidos");
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => activate(tab.dataset.view));
    tab.addEventListener("keydown", (event) => {
      const currentIndex = tabs.indexOf(tab);
      let nextIndex = currentIndex;
      if (event.key === "ArrowDown" || event.key === "ArrowRight") nextIndex = (currentIndex + 1) % tabs.length;
      else if (event.key === "ArrowUp" || event.key === "ArrowLeft") nextIndex = (currentIndex - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") nextIndex = 0;
      else if (event.key === "End") nextIndex = tabs.length - 1;
      else return;
      event.preventDefault();
      activate(tabs[nextIndex].dataset.view, { focusTab: true });
    });
  });

  return Object.freeze({ open: (view, options) => activate(view, options) });
}
