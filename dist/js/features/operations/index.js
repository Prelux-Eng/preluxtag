/*
 * Área PEDIDOS.
 * Apresenta o fluxo Pedido → Engenharia → Projeto → Produzir e mantém Cadastro
 * (obras, peças, formas e posições) como subtópico da entrada dos pedidos.
 */
import { CHANNEL_PROFILES, CHANNEL_FIELDS, channelFieldKeys, normalizeChannelGeometry, calculateChannelMetrics } from "../../domain/channel-metrics.js";
import { nextProductionStep, productionReversal } from "../../domain/production-progress.js";
import { showPiecePreview, disposePiecePreview, openPiece3dModal } from "../visual3d/piece-viewer.js";
import { productionLineSvg } from "../visual3d/production-line.js";
import { pieceSection } from "../visual3d/section.js";
import { installScrollStrips, refreshScrollStrips, scrollStripArrowsHtml } from "../../core/scroll-strip.js";

export function initializeOperations({ operationsRepository, listPieceMoldOptions, navigate }) {
  const $ = (id) => document.getElementById(id);
  // Estado temporário da tela; os registros definitivos permanecem no Supabase.
  const state = { data: null, tab: "orders", cadastroOpen: false, loading: false, refreshPromise: null, refreshPending: false, lastResumeRefreshAt: 0, query: "", productionView: "board", supportsStage4: false, supportsFabio2: false, orderId: null, orderTab: "itens", announcedOrderLabel: null, bootRoute: true };
  // Abas da página do pedido (rota #/pedidos/<id>/<aba>).
  const orderTabs = [
    ["itens", "Itens"],
    ["engenharia", "Engenharia"],
    ["projeto", "Projeto"],
    ["producao", "Produção"],
    ["planejamento", "Planejamento"],
  ];
  const cadastroTabs = [
    ["works", "Obras"],
    ["pieces", "Peças"],
  ];
  const flowStages = [
    ["orders", "Pedido"],
    ["engineering", "Engenharia"],
    ["projects", "Projeto"],
    ["produzir", "Produzir"],
  ];

  function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]);
  }

  function toast(message) {
    const element = $("toast");
    if (!element) return;
    element.textContent = message;
    element.classList.add("show");
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => element.classList.remove("show"), 3000);
  }

  function today() {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function addDays(value, amount) {
    if (!value) return "";
    const date = new Date(`${value}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + amount);
    return date.toISOString().slice(0, 10);
  }

  function dateBR(value) {
    if (!value) return "—";
    const [year, month, day] = String(value).slice(0, 10).split("-");
    return `${day}/${month}/${year}`;
  }

  // Traduz os códigos persistidos pelo banco em rótulos legíveis na interface.
  function statusLabel(value) {
    const labels = {
      planejamento: "Planejamento", ativa: "Ativa", concluida: "Concluída", cancelada: "Cancelada",
      orcamento: "Orçamento", aprovado: "Aprovado", em_producao: "Em produção", concluido: "Concluído",
      entregue: "Entregue", atrasado: "Atrasado", cancelado: "Cancelado", ativo: "Ativo",
      manutencao: "Manutenção", bloqueado: "Bloqueado", retirado: "Retirado", planejada: "Planejada",
      disponivel: "Disponível", em_preparacao: "Em preparação", em_manutencao: "Em manutenção",
      em_andamento: "Em andamento", aguardando_aprovacao: "Aguardando aprovação", aprovada: "Aprovada",
      reprovada: "Reprovada", planned: "Planejada", in_progress: "Em andamento", done: "Concluída",
      cancelled: "Cancelada", pronta: "Pronta",
    };
    return labels[value] || value || "—";
  }

  function badge(value) {
    const tone = ["ativa", "concluida", "concluido", "pronta", "aprovado", "em_producao", "entregue", "ativo", "aprovada", "done", "disponivel"].includes(value)
      ? "good"
      : ["atrasado", "manutencao", "em_manutencao", "em_preparacao", "aguardando_aprovacao", "em_andamento", "in_progress"].includes(value)
        ? "warn"
        : ["cancelada", "cancelado", "bloqueado", "retirado", "reprovada", "cancelled"].includes(value)
          ? "bad" : "";
    return `<span class="ops-badge ${tone}">${escapeHtml(statusLabel(value))}</span>`;
  }

  function showStatus(message, error = false) {
    const element = $("operationsStatus");
    if (!element) return;
    element.textContent = message;
    element.classList.toggle("error", error);
    element.hidden = !error && !/carregando|atualizando/i.test(message);
  }

  // Monta a estrutura da aba e registra os eventos delegados da interface.
  function shell() {
    $("operationsView").innerHTML = `
      <section class="operations-hero" id="operationsHero">
        <img class="operations-hero-art" src="assets/prelux-fabrica.png" alt="" aria-hidden="true" decoding="async" fetchpriority="low" />
        <div class="operations-hero-copy">
          <h2>Do pedido à produção</h2>
          <p>Registre pedidos e peças; acompanhe o planejamento e a fabricação.</p>
          <div class="operations-hero-actions">
            <button class="btn hero-catalog-button" id="operationsOpenCadastro" type="button"><img src="assets/icone-cadastro-claro.png" alt="" aria-hidden="true" />Obras e peças</button>
          </div>
        </div>
      </section>
      <div class="toolbar operations-toolbar" id="operationsMetricsToolbar">
        <h2 id="operationsSectionHeading">Indicadores</h2>
        <div class="actions"><a class="btn" id="operationsCatalog3d" href="catalogo-3d.html" hidden>Catálogo 3D (1:1)</a><button class="btn primary" id="operationsNew" type="button">Novo pedido</button></div>
      </div>
      <div class="metric-grid" id="operationsMetrics">
        <div class="card metric-card"><small>Obras ativas</small><strong id="operationsWorksMetric">—</strong></div>
        <div class="card metric-card"><small>Pedidos abertos</small><strong id="operationsOrdersMetric">—</strong></div>
        <div class="card metric-card"><small>Tipos de peça</small><strong id="operationsPiecesMetric">—</strong></div>
      </div>
      <div class="operations-status" id="operationsStatus">Carregando cadastros.</div>
      <div class="order-page" id="orderPage" hidden></div>
      <section class="card operations-panel" id="operationsDataPanel">
        <div class="operations-section-heading" id="operationsCadastroHeading" hidden><div><h3>Cadastro</h3><p>Obras e peças com dimensões, volume e peso.</p></div><button class="btn" id="operationsReturnToOrders" type="button">Ir para Pedidos</button></div>
        <nav class="operations-tabs" id="operationsTabs" aria-label="Cadastro dentro da área Pedidos" hidden></nav>
        <div id="operationsTable"></div>
      </section>
      <div class="modal-backdrop operations-modal" id="operationsModal" hidden>
        <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="operationsModalTitle">
          <div class="modal-head"><div><h3 id="operationsModalTitle">Novo cadastro</h3><p id="operationsModalSubtitle"></p></div><button class="close-btn" id="operationsModalClose" type="button" aria-label="Fechar">×</button></div>
          <form id="operationsForm"><div class="operations-modal-body" id="operationsModalBody"></div><div class="ops-modal-status" id="operationsModalStatus"></div><div class="ops-modal-actions"><button class="btn" id="operationsModalCancel" type="button">Cancelar</button><button class="btn primary" id="operationsModalSave" type="submit">Salvar cadastro</button></div></form>
        </div>
      </div>`;
    renderTabs();
    $("operationsNew").addEventListener("click", () => openNew());
    // Obras e peças agora é uma página própria do menu (Cadastros).
    $("operationsOpenCadastro").addEventListener("click", () => navigate("cadastros"));
    $("operationsReturnToOrders").addEventListener("click", () => navigate("pedidos"));
    $("operationsTabs").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-operations-tab]");
      if (!button) return;
      state.tab = button.dataset.operationsTab;
      state.cadastroOpen = true;
      renderTabs();
      renderTable();
    });
    $("operationsTable").addEventListener("click", handleTableClick);
    $("orderPage").addEventListener("click", handleOrderPageClick);
    $("orderPage").addEventListener("keydown", handleOrderTabKeydown);
    $("operationsTable").addEventListener("keydown", handleProductionStation);
    $("orderPage").addEventListener("keydown", handleProductionStation);
    $("operationsModalClose").addEventListener("click", closeModal);
    $("operationsModalCancel").addEventListener("click", closeModal);
    $("operationsModal").addEventListener("click", (event) => { if (event.target.id === "operationsModal") closeModal(); });
    $("operationsForm").addEventListener("submit", submitForm);
    $("operationsModalBody").addEventListener("change", (event) => {
      if (event.target.matches("[data-channel-profile]")) { updateChannelPanel(event.target.dataset.channelProfile); return; }
      if (event.target.id === "moldFormKind") updateMoldChannelFields();
      if (event.target.id === "allocationResourceKind") updateAllocationFields();
      if (event.target.id === "preparationStartDate" || event.target.id === "preparationMoldId") updatePreparationEnd();
      if (event.target.id === "orderWorkId") syncOrderClientHelp();
      if (event.target.id === "registrationWorkMode") updateRegistrationWorkMode();
      if (event.target.id === "registrationExistingWorkId") syncRegistrationExistingWork();
      if (event.target.id === "registrationPieceKind") { updateRegistrationMoldFields(); updateRegistrationMetrics({ preview: false }); }
      if (event.target.matches("[data-item-piece]") && $("orderProjectSections")) refreshOrderProjectSections();
      if (event.target.id === "pieceKind") { updatePieceMoldFields(); updatePieceMetrics({ preview: false }); updatePieceName(); }
      if (event.target.id === "pieceMoldPair") syncPieceMoldPair();
      if (event.target.id === "projectOrderId") refreshProjectSectionsForOrder();
    });
    $("operationsModalBody").addEventListener("input", (event) => {
      if (event.target.matches("[data-channel-value]")) { refreshChannelMetrics(event.target.dataset.channelValue); return; }
      if (["dimensionXcm", "dimensionYcm", "dimensionZcm"].includes(event.target.id)) { updatePieceMetrics({ preview: false }); updatePieceName(); }
      if (["registrationDimensionX", "registrationDimensionY", "registrationDimensionZ"].includes(event.target.id)) {
        updateRegistrationMetrics({ preview: false });
        updateRegistrationPositionHint();
        updateRegistrationPieceName();
      }
      if (event.target.matches("[data-item-quantity]") && $("orderProjectSections")) refreshOrderProjectSections();
    });
    $("operationsModalBody").addEventListener("click", (event) => {
      if (event.target.id === "addOrderItem") { addOrderItemRow(); refreshOrderProjectSections(); }
      if (event.target.id === "registrationSaveItem") saveRegistrationItem();
      if (event.target.closest("[data-remove-order-item]")) { event.target.closest(".ops-item-row")?.remove(); refreshOrderProjectSections(); }
      if (event.target.id === "addProjectSection") addProjectSection();
      if (event.target.id === "addOrderProjectSection") addProjectSection();
      if (event.target.closest("[data-add-project-item]")) addProjectItem(event.target.closest(".ops-project-section"));
      if (event.target.closest("[data-remove-project-section]")) event.target.closest(".ops-project-section")?.remove();
      if (event.target.closest("[data-remove-project-item]")) event.target.closest(".ops-project-item-row")?.remove();
    });
  }

  // Resumo, tabelas e indicadores: recebem dados normalizados do repositório.
  function renderTabs() {
    $("operationsTabs").innerHTML = cadastroTabs.map(([key, label]) =>
      `<button type="button" data-operations-tab="${key}" aria-pressed="${key === state.tab}">${label}</button>`
    ).join("");
    $("operationsCadastroHeading").hidden = !state.cadastroOpen;
    $("operationsTabs").hidden = !state.cadastroOpen;
    const showOrderOverview = state.tab === "orders" && !state.cadastroOpen;
    // Com um pedido aberto, a página do pedido substitui lista, indicadores e hero.
    const onOrderPage = showOrderOverview && Boolean(state.orderId);
    $("orderPage").hidden = !onOrderPage;
    $("operationsDataPanel").hidden = onOrderPage;
    $("operationsHero").hidden = !showOrderOverview || onOrderPage;
    const sectionHeadings = {
      works: "Obras",
      orders: "Indicadores",
      engineering: "Análise de engenharia",
      projects: "Projetos",
      produzir: "Produção",
      pieces: "Tipos de peça",
      molds: "Formas",
      positions: "Posições",
    };
    $("operationsSectionHeading").textContent = sectionHeadings[state.tab] || "Operação";
    $("operationsMetrics").hidden = !showOrderOverview || onOrderPage;
    $("operationsMetricsToolbar").hidden = onOrderPage;
    const labels = { works: "Nova obra", orders: "Novo pedido", engineering: "Novo pedido", projects: "Novo projeto", produzir: "Produção", pieces: "Nova peça", molds: "Nova forma", positions: "Gerenciar posições" };
    $("operationsNew").textContent = labels[state.tab] || "Novo pedido";
    $("operationsNew").hidden = ["engineering", "produzir", "positions"].includes(state.tab);
    $("operationsCatalog3d").hidden = state.tab !== "pieces";
  }

  function metric(id, value) { $(id).textContent = String(value); }

  function renderMetrics() {
    const data = state.data;
    if (!data) return;
    metric("operationsWorksMetric", data.works.length);
    metric("operationsOrdersMetric", data.orders.filter((order) => !["concluido", "entregue", "cancelado"].includes(order.status)).length);
    metric("operationsPiecesMetric", data.pieceTypes.length);


  }

  function tableHeader(title, description, placeholder, headers) {
    return `<div class="operations-list-head"><div><h3>${title}</h3><p>${description}</p></div><input class="search" id="operationsSearch" value="${escapeHtml(state.query)}" placeholder="${placeholder}" aria-label="Pesquisar ${title.toLowerCase()}" /></div><div class="table-wrap"><table class="operations-table"><thead><tr>${headers.map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody id="operationsRows"></tbody></table></div>`;
  }

  function actionButton(action, id, label) {
    const danger = ["delete-record", "withdraw-unit"].includes(action) ? " ops-delete-button" : "";
    return `<button class="icon-btn${danger}" type="button" data-ops-action="${action}" data-id="${escapeHtml(id)}">${label}</button>`;
  }

  function formatNumber(value, digits = 2) {
    const number = Number(value);
    return Number.isFinite(number) ? new Intl.NumberFormat("pt-BR", { maximumFractionDigits: digits }).format(number) : "—";
  }

  function formatProductionDuration(minutes) {
    const total = Number(minutes);
    if (!Number.isFinite(total) || total <= 0) return "0 min";
    const hours = Math.floor(total / 60);
    const remainder = Math.round(total % 60);
    return [hours ? `${hours} h` : "", remainder ? `${remainder} min` : ""].filter(Boolean).join(" ");
  }

  function pieceTypeLabel(value) {
    return ({ braco: "Braço", pilar: "Pilar", viga: "Viga", placa: "Placa", calha: "Calha" })[value] || "Tipo pendente";
  }

  // A peça é identificada pelo tipo e pelas dimensões solicitadas; o código fica nos vínculos internos.
  function pieceDisplayName(piece) {
    if (piece?.piece_kind === "calha" || piece?.pieceKind === "calha") {
      const g=piece.custom_fields?.channelGeometry || piece.channelGeometry;
      const base=Number(g?.outerTopWidthCm || Number(g?.outerRadiusCm)*2 || piece.dimension_x_cm || piece.dimensionXcm);
      const height=Number(g?.outerHeightCm || g?.outerRadiusCm || piece.dimension_z_cm || piece.dimensionZcm);
      return g && base>0 && height>0 ? `Calha ${CHANNEL_PROFILES[g.profile] || g.profile} ${formatNumber(base,3)}×${formatNumber(height,3)}` : piece.display_name || piece.piece_name || piece.name || "Calha";
    }
    if (!piece) return "Peça";
    const kind = piece.piece_kind || piece.pieceKind;
    const label = pieceTypeLabel(kind);
    const x = Number(piece.dimension_x_cm ?? piece.dimensionXcm);
    const y = Number(piece.dimension_y_cm ?? piece.dimensionYcm);
    const z = Number(piece.dimension_z_cm ?? piece.dimensionZcm);
    if (![x, y, z].every((value) => Number.isFinite(value) && value > 0)) {
      const fallback = [piece.display_name, piece.piece_name, piece.name]
        .map((value) => String(value || "").trim())
        .find((value) => value && !/^\d+$/.test(value));
      return fallback || (label !== "Tipo pendente" ? label : "Peça");
    }
    const dimensions = [x, y, z].map((value) => formatNumber(value, 3));
    return kind === "placa"
      ? label + " " + dimensions[0] + "×" + dimensions[1] + "×" + dimensions[2]
      : label + " " + dimensions[0] + "×" + dimensions[2];
  }

  function pieceDimensionDetail(piece) {
    if (!piece) return "";
    if (piece.piece_dimensions || piece.dimensions_label) return piece.piece_dimensions || piece.dimensions_label;
    const g = piece.custom_fields?.channelGeometry || piece.channelGeometry;
    const positive = (value) => {
      const n = Number(value);
      return Number.isFinite(n) && n > 0 ? n : null;
    };
    const x = positive(piece.dimension_x_cm ?? piece.dimensionXcm) ?? (g ? positive(g.outerTopWidthCm || Number(g.outerRadiusCm) * 2) : null);
    const y = positive(piece.dimension_y_cm ?? piece.dimensionYcm) ?? (g ? positive(g.lengthCm) : null);
    const z = positive(piece.dimension_z_cm ?? piece.dimensionZcm) ?? (g ? positive(g.outerHeightCm || g.outerRadiusCm) : null);
    if (![x, y, z].every((value) => value != null)) return piece.dimensions || "";
    const values = [x, y, z].map((value) => formatNumber(value, 3));
    return String(piece.piece_kind || piece.pieceKind || "").toLowerCase() === "placa"
      ? "Largura " + values[0] + " cm · altura " + values[1] + " cm · espessura " + values[2] + " cm"
      : "Seção " + values[0] + "×" + values[2] + " cm · comprimento " + values[1] + " cm";
  }

  function pieceSummary(piece) {
    const name = pieceDisplayName(piece);
    const detail = pieceDimensionDetail(piece);
    return detail ? name + " · " + detail : name;
  }
  function catalogLabel(code) {
    const item = (state.data?.moldCatalog || []).find((row) => row.code === code);
    return item ? `${item.mold_type === "BRACO" ? "BRAÇO" : item.mold_type} ${item.measure_label} cm` : "Forma não informada";
  }

  function pieceMoldSummary(piece) {
    if (piece.piece_kind === "calha") return piece.mold_catalogs?.calha ? "Forma própria de calha" : "Aguardando forma própria";
    if (piece.piece_kind === "placa") return "Bancada plana · sem forma";
    const molds = piece.mold_catalogs || {};
    if (molds.braco) return escapeHtml(catalogLabel(molds.braco));
    if (molds.leito || molds.lateral) return `${escapeHtml(catalogLabel(molds.leito))}<span class="muted">+ ${escapeHtml(catalogLabel(molds.lateral))}</span>`;
    return "Configuração pendente";
  }

  function calculatedVolumeCm3(piece) {
    if (piece.volume_cm3 != null) return Number(piece.volume_cm3);
    if (piece.piece_kind === "calha") { try { return calculateChannelMetrics(piece.custom_fields?.channelGeometry).volumeCm3; } catch { return null; } }
    const dimensions = [piece.dimension_x_cm, piece.dimension_y_cm, piece.dimension_z_cm].map(Number);
    return dimensions.every((value) => Number.isFinite(value) && value > 0) ? dimensions.reduce((total, value) => total * value, 1) : null;
  }

  function pieceDimensionsLabel(piece) {
    const dimensions = [piece.dimension_x_cm, piece.dimension_y_cm, piece.dimension_z_cm];
    if (dimensions.some((value) => value == null)) return escapeHtml(piece.dimensions || "Não informado");
    const values = dimensions.map((value) => formatNumber(value, 3)).join(" × ");
    const meaning = piece.piece_kind === "placa"
      ? "largura × altura × espessura"
      : piece.piece_kind === "braco"
        ? "base × comprimento × altura"
        : ["pilar", "viga"].includes(piece.piece_kind)
          ? "base (leito) × comprimento × altura (lateral)"
          : "base × comprimento × altura";
    return `${values} cm<span class="muted">${meaning}</span>`;
  }

  function pieceMetricsLabel(piece) {
    const volumeCm3 = calculatedVolumeCm3(piece);
    if (volumeCm3 == null) {
      return '<td>Dimensões pendentes<span class="muted">Revise X, Y e Z para calcular volume e peso</span></td>';
    }
    const volumeM3 = piece.volume_m3 == null ? volumeCm3 / 1_000_000 : Number(piece.volume_m3);
    const weightKg = piece.weight_kg == null ? volumeCm3 * 2.5 / 1000 : Number(piece.weight_kg);
    return `<td>${formatNumber(volumeM3, 6)} m³<span class="muted">${formatNumber(weightKg, 3)} kg</span></td>`;
  }

  function positionConfigLabel(position) {
    if (position.status === "em_manutencao") return "Indisponível para alocação";
    if (position.configuration_kind === "placa") return "Bancada plana";
    const installed = position.installed_mold_catalog_codes || [];
    return installed.length ? `Forma montada: ${installed.map(catalogLabel).join(" + ")}` : "Forma definida pelo pedido";
  }

  // Tabelas e indicadores: convertem o pacote do repositório em listas filtráveis.
  // Cada tabela usa o cadastro selecionado; ações são tratadas por delegação
  // para continuar funcionando depois que o HTML da lista é atualizado.
  function renderTable(query = state.query) {
    state.query = query;
    if (state.tab === "orders" && !state.cadastroOpen && state.orderId) { renderOrderPage(); return; }
    if (!state.data) return;
    const searchWasActive = document.activeElement?.id === "operationsSearch";
    const selectionStart = searchWasActive ? $("operationsSearch").selectionStart : null;
    const selectionEnd = searchWasActive ? $("operationsSearch").selectionEnd : null;
    const restoreSearchFocus = () => {
      if (!searchWasActive) return;
      const search = $("operationsSearch");
      if (!search) return;
      search.focus({ preventScroll: true });
      if (selectionStart != null && selectionEnd != null) search.setSelectionRange(selectionStart, selectionEnd);
    };
    const filter = query.toLocaleLowerCase().trim();
    const data = state.data;
    if (state.tab === "works") {
      $("operationsTable").innerHTML = tableHeader("Obras", "Cliente, endereço, responsável e prazo da obra.", "Pesquisar obra, cliente ou responsável", ["Obra", "Cliente", "Responsável", "Prazo", "Status", "Ações"]);
      const rows = data.works.filter((work) => `${work.work_number} ${work.name} ${work.client_name} ${work.responsible_name} ${work.address}`.toLocaleLowerCase().includes(filter));
      $("operationsRows").innerHTML = rows.length ? rows.map((work) => `<tr>
        <td>${escapeHtml(work.work_number || work.name)}<span class="muted">${escapeHtml(work.name)}</span></td>
        <td>${escapeHtml(work.client_name || "—")}</td><td>${escapeHtml(work.responsible_name || "—")}</td>
        <td>${dateBR(work.requested_due_date)}</td><td>${badge(work.status)}</td>
        <td><div class="row-actions">${actionButton("edit", work.id, "Editar")}${actionButton("archive", work.id, "Arquivar")}</div></td>
      </tr>`).join("") : `<tr><td colspan="6" class="empty">Nenhuma obra encontrada.</td></tr>`;
    } else if (state.tab === "orders") {
      $("operationsTable").innerHTML = tableHeader("Pedidos", "Itens e quantidades ligados a uma obra e ao calendário de produção.", "Pesquisar pedido, obra ou cliente", ["Pedido", "Obra / cliente", "Itens", "Início", "Prazo", "Status", "Ações"]);
      const labeledOrders = new Set((data.productionLabels || []).map((label) => label.order_id));
      const rows = data.orders.filter((order) => `${order.order_number} ${order.work_name} ${order.client_name} ${order.status}`.toLocaleLowerCase().includes(filter));
      $("operationsRows").innerHTML = rows.length ? rows.map((order) => `<tr class="is-clickable" data-order-open="${escapeHtml(order.id)}">
        <td>${orderLink(order)}<span class="muted">${order.items.reduce((total, item) => total + Number(item.quantity || 0), 0)} peças</span></td>
        <td>${escapeHtml(order.work_name || "Sem obra")}<span class="muted">${escapeHtml(order.client_name || "—")}</span></td>
        <td>${order.items.map((item) => `${escapeHtml(pieceSummary(item))} × ${Number(item.quantity)}`).join("<br>") || "—"}</td>
        <td>${dateBR(order.start_date)}</td><td>${dateBR(order.requested_due_date)}</td><td>${badge(order.status)}</td>
        <td><div class="row-actions">${order.hasResourceAllocation ? '<span class="ops-badge warn" title="Os itens são preservados para manter o histórico das alocações.">Alocação registrada</span>' : actionButton("edit", order.id, "Editar")}${labeledOrders.has(order.id) ? actionButton("open-order-labels", order.id, "Etiquetas") : ""}${actionButton("delete-record", order.id, "Apagar")}</div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="empty">Nenhum pedido encontrado.</td></tr>`;
    } else if (state.tab === "engineering") {
      $("operationsTable").innerHTML = tableHeader("Engenharia", "Confira os itens, medidas e tempos recebidos. O planejamento usa os parâmetros técnicos e a capacidade do calendário.", "Pesquisar pedido, cliente ou peça", ["Pedido", "Itens recebidos", "Tipos de peça", "Ações"]);
      const rows = data.orders.filter((order) => `${order.order_number} ${order.client_name} ${order.work_name} ${order.items.map((item) => `${item.piece_name}`).join(" ")}`.toLocaleLowerCase().includes(filter));
      $("operationsRows").innerHTML = rows.length ? rows.map((order) => {
        const itemRows = engineeringItemsHtml(order);
        return `<tr><td>${orderLink(order, "engenharia")}<span class="muted">${escapeHtml(order.client_name || order.work_name || "Cliente não informado")}</span></td><td>${itemRows}</td><td>${order.items.length ? `${order.items.length} tipo(s) de peça revisado(s)` : "Aguardando itens"}</td><td><div class="row-actions">${actionButton("edit", order.id, "Editar pedido")}</div></td></tr>`;
      }).join("") : `<tr><td colspan="4" class="empty">Nenhum pedido encontrado para análise.</td></tr>`;
    } else if (state.tab === "projects") {
      if (!state.supportsFabio2) {
        $("operationsTable").innerHTML = `<div class="calendar-placeholder"><div><strong>Projetos de engenharia aguardam a Etapa 5</strong><p>A migração 009 habilita a divisão dos itens de cada pedido em seções do projeto.</p></div></div>`;
        restoreSearchFocus();
        return;
      }
      $("operationsTable").innerHTML = tableHeader("Projetos por pedido", "Organize os itens de um pedido em seções e controle a quantidade distribuída.", "Pesquisar projeto, pedido ou cliente", ["Pedido", "Cliente", "Seções", "Itens distribuídos", "Ações"]);
      const rows = (data.engineeringProjects || []).filter((project) => {
        const order = data.orders.find((item) => item.id === project.order_id);
        return `${order?.order_number || ""} ${order?.client_name || ""}`.toLocaleLowerCase().includes(filter);
      });
      $("operationsRows").innerHTML = rows.length ? rows.map((project) => {
        const order = data.orders.find((item) => item.id === project.order_id);
        const sections = project.sections || [];
        const itemCount = sections.reduce((total, section) => total + (section.items || []).length, 0);
        return `<tr>
          <td>${order ? orderLink(order, "projeto") : "Pedido sem número"}<span class="muted">${escapeHtml(order?.work_name || "Sem obra")}</span></td>
          <td>${escapeHtml(order?.client_name || "—")}</td>
          <td>${sections.length}<span class="muted">${sections.map((section) => escapeHtml(section.section_name)).join(" · ")}</span></td>
          <td>${itemCount}</td>
          <td><div class="row-actions">${actionButton("edit-project", project.id, "Abrir projeto")}</div></td>
        </tr>`;
      }).join("") : `<tr><td colspan="5" class="empty">Ainda não há projetos de engenharia. Crie um projeto a partir de um pedido ativo.</td></tr>`;
    } else if (state.tab === "produzir") {
      renderProduction(filter);
      restoreSearchFocus();
      return;
    } else if (state.tab === "pieces") {
      $("operationsTable").innerHTML = tableHeader("Catálogo de peças", "Tipos fixos, dimensões em centímetros e métricas calculadas automaticamente.", "Pesquisar peça ou medida", ["Peça / dimensões", "Tipo", "Medidas (cm)", "Volume / peso", "Etapas", "Ações"]);
      const rows = data.pieceTypes.filter((piece) => `${piece.code} ${piece.name} ${piece.piece_kind || ""} ${piece.dimensions}`.toLocaleLowerCase().includes(filter));
      $("operationsRows").innerHTML = rows.length ? rows.map((piece) => `<tr>
        <td><strong>${escapeHtml(pieceDisplayName(piece))}</strong><span class="muted">${escapeHtml(pieceDimensionDetail(piece))}</span></td>
        <td>${escapeHtml(pieceTypeLabel(piece.piece_kind))}</td>
        <td>${pieceDimensionsLabel(piece)}</td>
        ${pieceMetricsLabel(piece)}
        <td>Concretagem, cura e acabamento<span class="muted">uma preparação por tipo e seção no pedido</span></td>
        <td><div class="row-actions">${pieceSection(piece) ? actionButton("view-3d", piece.id, "Ver 3D") : ""}${actionButton("edit", piece.id, "Editar")}${actionButton("archive", piece.id, "Arquivar")}${actionButton("delete-record", piece.id, "Apagar")}</div></td>
      </tr>`).join("") : `<tr><td colspan="7" class="empty">Nenhuma peça encontrada.</td></tr>`;
    } else {
      if (state.tab === "positions") {
        renderPositions(filter);
        restoreSearchFocus();
        return;
      }
      renderMolds(filter);
      restoreSearchFocus();
      return;
    }
    $("operationsSearch").addEventListener("input", (event) => { state.query = event.target.value; renderTable(state.query); });
    restoreSearchFocus();
  }

  // Etapas na ordem física da fábrica. Inspeção e liberação dividem a mesma
  // coluna do quadro porque ainda não têm durações definidas pela engenharia.
  const productionStepLabels = {
    preparacao: "Preparação", concretagem: "Concretagem", cura: "Cura",
    acabamento: "Acabamento", inspecao: "Inspeção", liberacao: "Liberação",
  };
  const productionColumns = [
    ["preparacao", "Preparação", ["preparacao"]],
    ["concretagem", "Concretagem", ["concretagem"]],
    ["cura", "Cura", ["cura"]],
    ["acabamento", "Acabamento", ["acabamento"]],
    ["inspecao", "Inspeção e liberação", ["inspecao", "liberacao"]],
  ];

  function stepLabel(kind) {
    return productionStepLabels[kind] || kind || "etapa";
  }

  function canFinishUnit(unit, next) {
    return Boolean(next) && !next.waitingForSharedPreparation && !["cancelled", "scrapped", "pronta"].includes(unit.status) && next.status !== "cancelled";
  }

  function reversalAction(unit, order) {
    const correction = productionReversal(unit, state.data.productionUnits || [], order);
    if (!correction) return "";
    return `<button class="btn production-card-action" type="button" data-ops-action="reopen-production-step" data-id="${escapeHtml(correction.step.id)}"${correction.blockedReason ? ` disabled title="${escapeHtml(correction.blockedReason)}"` : ""}>Desfazer ${escapeHtml(stepLabel(correction.step.step_kind).toLocaleLowerCase("pt-BR"))}</button>${correction.blockedReason ? `<small class="muted">${escapeHtml(correction.blockedReason)}</small>` : ""}`;
  }

  // Situação do prazo da próxima etapa: sempre texto + cor, nunca só a cor.
  function stepTiming(step) {
    if (step?.waitingForSharedPreparation) return { tone: "", text: "Aguardando preparação compartilhada" };
    if (step?.status === "in_progress" && step.actual_start_at) {
      const started = new Date(step.actual_start_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
      const late = step.planned_end_at && new Date(step.planned_end_at) < new Date();
      return { tone: late ? "bad" : "warn", text: "Em andamento · iniciada em " + started + (late ? " · Atrasada" : "") };
    }
    if (!step?.planned_start_at) return { tone: "", text: "Sem horário planejado" };
    const start = new Date(step.planned_start_at);
    const end = new Date(step.planned_end_at || step.planned_start_at);
    const now = new Date();
    const time = start.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    if (end < now) return { tone: "bad", text: `Atrasada · previsto até ${end.toLocaleDateString("pt-BR")}` };
    if (start.toDateString() === now.toDateString() || (start < now && end >= now)) return { tone: "warn", text: `Hoje · ${time}` };
    return { tone: "", text: `Prevista ${start.toLocaleDateString("pt-BR")} · ${time}` };
  }

  function productionUnitsFiltered(filter) {
    const orders = new Map(state.data.orders.map((order) => [order.id, order]));
    const units = (state.data.productionUnits || []).filter((unit) => {
      if (unit.status === "cancelled") return false;
      const order = orders.get(unit.order_id);
      return `${order?.order_number || ""} ${unit.piece_name} ${unit.status}`
        .toLocaleLowerCase().includes(filter);
    });
    return { orders, units };
  }

  const LINE_VIEW_HELP = "Vista isométrica da linha: cada bloco é uma unidade na etapa em que está. Clique numa estação para abrir a coluna no quadro.";

  // Corpo da produção conforme a visão escolhida (Produzir e aba Produção do pedido).
  function productionBodyHtml(orders, units) {
    const view = state.productionView;
    return view === "board" ? renderProductionBoard(orders, units)
      : view === "line" ? renderProductionLine(orders, units)
      : productionListHtml(orders, units);
  }

  function productionHeader() {
    const view = state.productionView;
    return `<div class="operations-list-head"><div><h3>Produzir</h3><p>${view === "board"
      ? "Cada cartão mostra a próxima etapa. Use Desfazer para corrigir a última conclusão, informando responsável e motivo."
      : view === "line" ? LINE_VIEW_HELP
      : "Conclua cada etapa da unidade. Apagar uma unidade planejada ou em produção reduz a quantidade do pedido e preserva o histórico executado."}</p></div>
      <div class="production-head-tools"><div class="segmented" role="group" aria-label="Visão da produção"><button type="button" data-production-view="board" aria-pressed="${view === "board"}">Quadro</button><button type="button" data-production-view="list" aria-pressed="${view === "list"}">Lista</button><button type="button" data-production-view="line" aria-pressed="${view === "line"}">Linha</button></div>
      <input class="search" id="operationsSearch" value="${escapeHtml(state.query)}" placeholder="Pesquisar pedido ou peça" aria-label="Pesquisar produção" /></div></div>`;
  }

  function productionCard(unit, order, next) {
    const timing = stepTiming(next);
    const finish = canFinishUnit(unit, next);
    return `<article class="production-card${timing.tone ? ` is-${timing.tone}` : ""}">
      <header><strong>${escapeHtml(order?.order_number || "Pedido")}</strong><span>Unidade ${Number(unit.unit_sequence)}</span></header>
      <p class="production-card-piece">${escapeHtml(unit.piece_name || "Peça")}</p>
      ${unit.piece_dimensions ? `<p class="production-card-detail">${escapeHtml(unit.piece_dimensions)}</p>` : ""}
      <p class="production-card-timing${timing.tone ? ` ${timing.tone}` : ""}">${escapeHtml(timing.text)}</p>
      ${finish
        ? `<button class="btn primary production-card-action" type="button" data-ops-action="complete-production-step" data-id="${escapeHtml(next.id)}">Concluir ${escapeHtml(stepLabel(next.step_kind).toLocaleLowerCase("pt-BR"))}</button>`
        : `<p class="production-card-wait">${next?.waitingForSharedPreparation ? "Aguardando preparação compartilhada" : "Aguardando etapa anterior"}</p>`}
      ${reversalAction(unit, order)}
    </article>`;
  }

  // Agrupa as unidades por coluna de etapa; usado pelo quadro e pela vista Linha.
  function groupProductionUnits(units) {
    const columns = new Map(productionColumns.map(([key]) => [key, []]));
    const ready = [];
    const unscheduled = [];
    for (const unit of units) {
      if (unit.status === "pronta") { ready.push(unit); continue; }
      const next = nextProductionStep(unit, state.data.productionUnits || []);
      const column = productionColumns.find(([, , kinds]) => kinds.includes(next?.step_kind));
      if (!next || !column) { unscheduled.push(unit); continue; }
      columns.get(column[0]).push({ unit, next });
    }
    return { columns, ready, unscheduled };
  }

  // Vista isométrica: uma estação por coluna do quadro, mais "Prontas".
  function renderProductionLine(orders, units) {
    if (!units.length) return renderProductionBoard(orders, units);
    const { columns, ready, unscheduled } = groupProductionUnits(units);
    const title = (unit, text) => `${orders.get(unit.order_id)?.order_number || "Pedido"} · ${unit.piece_name || "Peça"} · unidade ${Number(unit.unit_sequence)} · ${text}`;
    const stations = productionColumns.map(([key, label]) => {
      const entries = columns.get(key);
      const mapped = entries.map(({ unit, next }) => {
        const timing = stepTiming(next);
        return { tone: timing.tone, title: title(unit, timing.text) };
      });
      return { key, label, units: mapped, late: mapped.filter((entry) => entry.tone === "bad").length };
    });
    stations.push({ key: "ready", label: "Prontas", units: ready.map((unit) => ({ tone: "good", title: title(unit, "Peça pronta") })), late: 0 });
    const pending = unscheduled.length
      ? `<p class="operations-help">${unscheduled.length} unidade(s) sem etapa pendente reconhecida. Use a visão Lista para conferir.</p>`
      : "";
    return `<div class="production-line">${productionLineSvg(stations, { title: "Linha de produção" })}</div>
      <div class="production-line-legend"><span class="tone-bad"><i></i>Atrasada</span><span class="tone-warn"><i></i>Hoje / em andamento</span><span><i></i>Prevista</span><span class="tone-good"><i></i>Pronta</span></div>${pending}`;
  }

  // Da estação da Linha para o quadro: mostra a coluna e a destaca por um instante.
  function openProductionColumn(key) {
    state.productionView = "board";
    if (state.orderId && state.tab === "orders" && !state.cadastroOpen) renderOrderPage();
    else renderTable(state.query);
    const column = document.getElementById(`productionColumn-${key}`);
    if (!column) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    column.scrollIntoView({ block: "nearest", inline: "center", behavior: reduced ? "auto" : "smooth" });
    column.focus({ preventScroll: true });
    const section = column.closest(".production-column");
    section?.classList.add("is-highlighted");
    setTimeout(() => section?.classList.remove("is-highlighted"), 1600);
  }

  function handleProductionStation(event) {
    const station = event.target.closest?.("[data-line-station]");
    if (!station) return false;
    if (event.type === "keydown") {
      if (event.key !== "Enter" && event.key !== " ") return false;
      event.preventDefault();
    }
    openProductionColumn(station.dataset.lineStation);
    return true;
  }

  function renderProductionBoard(orders, units) {
    const { columns, ready, unscheduled } = groupProductionUnits(units);
    const byPlannedStart = (a, b) => String(a.next.planned_start_at || "").localeCompare(String(b.next.planned_start_at || ""));
    const columnHtml = productionColumns.map(([key, label]) => {
      const cards = columns.get(key).sort(byPlannedStart);
      const late = cards.filter(({ next }) => stepTiming(next).tone === "bad").length;
      return `<section class="production-column" aria-labelledby="productionColumn-${key}">
        <h4 id="productionColumn-${key}" tabindex="-1">${label}<span class="production-count">${cards.length}</span>${late ? `<span class="ops-badge bad">${late} atrasada${late > 1 ? "s" : ""}</span>` : ""}</h4>
        <div class="production-column-body">${cards.length
          ? cards.map(({ unit, next }) => productionCard(unit, orders.get(unit.order_id), next)).join("")
          : `<p class="production-empty">Nenhuma peça nesta etapa.</p>`}</div>
      </section>`;
    }).join("");
    const readyHtml = `<section class="production-column production-column-ready" aria-labelledby="productionColumn-ready">
      <h4 id="productionColumn-ready" tabindex="-1">Prontas<span class="production-count">${ready.length}</span></h4>
      <div class="production-column-body">${ready.length
        ? ready.map((unit) => `<article class="production-card is-good"><header><strong>${escapeHtml(orders.get(unit.order_id)?.order_number || "Pedido")}</strong><span>Unidade ${Number(unit.unit_sequence)}</span></header><p class="production-card-piece">${escapeHtml(unit.piece_name || "Peça")}</p><p class="production-card-timing good">Peça pronta</p>${reversalAction(unit, orders.get(unit.order_id))}</article>`).join("")
        : `<p class="production-empty">Nenhuma peça pronta.</p>`}</div>
    </section>`;
    const pending = unscheduled.length
      ? `<p class="operations-help">${unscheduled.length} unidade(s) sem etapa pendente reconhecida. Use a visão Lista para conferir.</p>`
      : "";
    // Quando as colunas não cabem, o quadro rola para os lados com setas (scroll-strip.js).
    return units.length
      ? `<div class="production-board-strip scroll-strip"><div class="production-board-arrows">${scrollStripArrowsHtml()}</div><div class="production-board scroll-strip-track">${columnHtml}${readyHtml}</div></div>${pending}`
      : `<p class="production-empty production-empty-all">Nenhuma unidade programada. Confirme um pedido no Planejamento para iniciar a produção.</p>`;
  }

  // Lista de unidades (tabela); compartilhada por Produzir e pela aba Produção do pedido.
  function productionListHtml(orders, units) {
    const rows = units.length ? units.map((unit) => {
      const order = orders.get(unit.order_id);
      const next = nextProductionStep(unit, state.data.productionUnits || []);
      const steps = (unit.steps || []).map((step) => `${escapeHtml(stepLabel(step.step_kind))}: ${escapeHtml(statusLabel(step.status))}`).join(" · ");
      return `<tr><td>${order ? orderLink(order, "producao") : "Pedido"}<span class="muted">${badge(order?.status)}</span></td>
          <td><strong>${escapeHtml(unit.piece_name || "Peça")}</strong><span class="muted">${escapeHtml(unit.piece_dimensions || "")} · unidade ${Number(unit.unit_sequence)}</span></td>
          <td>${steps || "Etapas não cadastradas"}</td><td>${badge(unit.status)}</td>
          <td><div class="row-actions">${canFinishUnit(unit, next) ? actionButton("complete-production-step", next.id, `Concluir ${escapeHtml(stepLabel(next.step_kind).toLocaleLowerCase("pt-BR"))}`) : unit.status === "pronta" ? "Peça pronta" : "Aguardando etapa"}${reversalAction(unit, order)}${["planned", "in_progress"].includes(unit.status) ? actionButton("withdraw-unit", unit.id, "Apagar") : ""}</div></td></tr>`;
    }).join("") : `<tr><td colspan="5" class="empty">Nenhuma unidade programada. Confirme um pedido no Planejamento para iniciar a produção.</td></tr>`;
    return `<div class="table-wrap"><table class="operations-table"><thead><tr>${["Pedido", "Peça produzida", "Etapas", "Status da peça", "Ação"].map((header) => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
  }

  function renderProduction(filter) {
    const { orders, units } = productionUnitsFiltered(filter);
    $("operationsTable").innerHTML = productionHeader() + productionBodyHtml(orders, units);
    installScrollStrips();
    refreshScrollStrips($("operationsTable"));
    $("operationsTable").querySelectorAll("[data-production-view]").forEach((button) => {
      button.addEventListener("click", () => {
        if (state.productionView === button.dataset.productionView) return;
        state.productionView = button.dataset.productionView;
        renderTable(state.query);
      });
    });
    $("operationsSearch").addEventListener("input", (event) => { state.query = event.target.value; renderTable(state.query); });
  }

  function renderMolds(filter) {
    const data = state.data;
    const rows = data.molds.filter((mold) => `${mold.code} ${mold.name} ${mold.mold_type} ${mold.dimensions}`.toLocaleLowerCase().includes(filter));
    const moldById = new Map(data.molds.map((mold) => [mold.id, mold.code]));
    const pieceById = new Map(data.pieceTypes.map((piece) => [piece.id, pieceDisplayName(piece)]));
    const orderItemById = new Map();
    for (const order of data.orders) for (const item of order.items) orderItemById.set(item.id, { item, order });
    const preparationDurationLabel = state.supportsFabio2 ? "5 dias úteis" : "7 dias corridos";
    const moldRows = rows.length ? rows.map((mold) => `<tr>
      <td>${escapeHtml(mold.catalog_code ? catalogLabel(mold.catalog_code) : (mold.catalog_label || mold.name || "Forma legada"))}</td>
      <td>${escapeHtml(mold.code)}<span class="muted">${mold.catalog_code ? "identificador gerado" : "cadastro legado"}</span></td>
      <td>${mold.cycle_minutes_per_unit == null ? "Não informado" : `${Number(mold.cycle_minutes_per_unit)} min/un.`}<span class="muted">preparação: ${preparationDurationLabel}</span></td>
      <td>${(mold.piece_type_ids || []).map((id) => escapeHtml(pieceById.get(id) || "")).filter(Boolean).join(", ") || "—"}</td>
      <td>${badge(mold.status)}</td>
      <td><div class="row-actions">${actionButton("edit", mold.id, "Editar")}${actionButton("prepare", mold.id, "Preparar")}${actionButton("allocate", mold.id, "Alocar")}${mold.status !== "retirado" ? actionButton("archive", mold.id, "Retirar") : ""}${actionButton("delete-record", mold.id, "Apagar")}</div></td>
    </tr>`).join("") : `<tr><td colspan="6" class="empty">Nenhuma forma cadastrada. As formas existentes podem ser incluídas sem importar códigos presumidos.</td></tr>`;
    const preparationRows = data.preparations.map((prep) => `<tr>
      <td>${escapeHtml(moldById.get(prep.mold_id) || "Forma")}</td><td>${dateBR(prep.start_date)} – ${dateBR(prep.end_date)}</td>
      <td>${badge(prep.status)}</td><td>${escapeHtml(prep.approved_by || "—")}</td>
      <td><div class="row-actions">${actionButton("edit-preparation", prep.id, "Editar")}</div></td>
    </tr>`).join("") || `<tr><td colspan="5" class="empty">Nenhuma preparação registrada.</td></tr>`;
    const allocationRows = data.allocations.map((allocation) => {
      const linked = orderItemById.get(allocation.order_item_id);
      const product = linked ? `${linked.order.order_number || "Pedido"} · ${linked.item.piece_name || "Peça"}` : "Item de produção";
      const resource = allocation.resource_kind === "mold" ? moldById.get(allocation.mold_id) || allocation.resource_name : allocation.resource_name;
      const override = allocation.conflict_reason ? `<span class="muted">Exceção: ${escapeHtml(allocation.conflict_responsible || "responsável não informado")} · ${escapeHtml(allocation.conflict_reason)}</span>` : "";
      return `<tr><td>${escapeHtml(resource)}</td><td>${escapeHtml(product)}${override}</td><td>${dateBR(allocation.start_date)} – ${dateBR(allocation.end_date)}</td><td>${badge(allocation.status)}</td><td><div class="row-actions">${actionButton("edit-allocation", allocation.id, "Editar")}${allocation.status !== "cancelled" ? actionButton("cancel-allocation", allocation.id, "Cancelar") : ""}</div></td></tr>`;
    }).join("") || `<tr><td colspan="5" class="empty">Nenhuma alocação de produção registrada.</td></tr>`;
    $("operationsTable").innerHTML = `
      <div class="operations-list-head"><div><h3>Formas</h3><p>Catálogo fixo de medidas, ciclo opcional e preparação de ${preparationDurationLabel}.</p></div><input class="search" id="operationsSearch" value="${escapeHtml(state.query)}" placeholder="Pesquisar forma ou medida" aria-label="Pesquisar formas" /></div>
      <div class="table-wrap"><table class="operations-table"><thead><tr><th>Forma</th><th>Identificador</th><th>Ciclo</th><th>Compatibilidade</th><th>Status</th><th>Ações</th></tr></thead><tbody id="moldRows">${moldRows}</tbody></table></div>
      <div class="operations-list-head"><div><h3>Preparações</h3><p>${preparationDurationLabel}; produção depende de checklist aprovado.</p></div><button class="btn" type="button" data-ops-action="new-preparation">Nova preparação</button></div>
      <div class="table-wrap"><table class="operations-table"><thead><tr><th>Forma</th><th>Período contínuo</th><th>Status</th><th>Aprovador</th><th>Ações</th></tr></thead><tbody>${preparationRows}</tbody></table></div>
      <div class="operations-list-head"><div><h3>Alocações</h3><p>A mesma forma não pode ser reservada em períodos sobrepostos.</p></div><button class="btn" type="button" data-ops-action="new-allocation">Alocar produção</button></div>
      <div class="table-wrap"><table class="operations-table"><thead><tr><th>Recurso</th><th>Pedido / peça</th><th>Período</th><th>Status</th><th>Ações</th></tr></thead><tbody>${allocationRows}</tbody></table></div>
      <p class="operations-help">Preparação: limpeza, aplicação de desmoldante e montagem precisam estar marcadas antes da aprovação. Conflitos de outros recursos só são mantidos com justificativa e responsável registrados.</p>`;
    $("operationsSearch").addEventListener("input", (event) => { state.query = event.target.value; renderTable(state.query); });
  }

  function renderPositions(filter) {
    const positions = state.data.positions || [];
    const rows = positions.filter((position) => `${position.code} ${position.status} ${positionConfigLabel(position)}`.toLocaleLowerCase().includes(filter));
    const positionRows = rows.map((position) => `<tr>
      <td>${escapeHtml(position.code)}</td>
      <td>${escapeHtml(positionConfigLabel(position))}<span class="muted">${position.configuration_kind === "placa" ? "Uso exclusivo para placa · sem forma" : "A fila associa os moldes exigidos pelo item"}</span></td>
      <td>${badge(position.status)}</td>
      <td>${escapeHtml(position.notes || "—")}</td>
      <td><div class="row-actions">${actionButton("edit-position", position.id, "Configurar")}${position.installed_mold_catalog_codes?.length ? actionButton("reset-position-form", position.id, "Desmontar forma") : ""}</div></td>
    </tr>`).join("") || `<tr><td colspan="5" class="empty">Nenhuma posição encontrada.</td></tr>`;
    const setupStatus = state.supportsStage4 ? "" : `<div class="ops-form-hint full">Para configurar posições e formas, aplique database/007_stage4_piece_catalog_positions.sql e publique a Edge Function operations-admin atualizada.</div>`;
    $("operationsTable").innerHTML = `<div class="operations-list-head"><div><h3>Posições físicas de produção</h3><p>Quatro posições fixas. A preparação e a concretagem ocupam a posição; a cura acontece fora dela. A forma permanece montada até troca ou desmontagem.</p></div><input class="search" id="operationsSearch" value="${escapeHtml(state.query)}" placeholder="Pesquisar posição ou pedido" aria-label="Pesquisar posições" /></div>
      ${setupStatus}
      <div class="table-wrap"><table class="operations-table"><thead><tr><th>Posição</th><th>Configuração</th><th>Status</th><th>Observações</th><th>Ações</th></tr></thead><tbody>${positionRows}</tbody></table></div>
      <p class="operations-help">Braço usa a forma BRAÇO correspondente à base × altura. Pilar e Viga usam LEITO para a base e LATERAL para a altura. A fila associa essas formas à primeira posição livre. Bancadas planas são reservadas para placas.</p>`;
    $("operationsSearch").addEventListener("input", (event) => { state.query = event.target.value; renderTable(state.query); });
  }

  // Formulários: constroem os campos e guardam qual registro está sendo editado.
  // Construtores compartilhados mantêm os formulários e seus estados consistentes.
  function openModal(title, subtitle, body, kind, record = null) {
    $("operationsModalTitle").textContent = title;
    $("operationsModalSubtitle").textContent = subtitle;
    $("operationsModalBody").innerHTML = body;
    $("operationsModalStatus").textContent = "";
    $("operationsModalStatus").classList.remove("show");
    $("operationsForm").dataset.kind = kind;
    // O cadastro em etapas valida somente os campos da etapa visível.
    // A validação nativa do formulário bloquearia o submit pelos campos da etapa 2 oculta.
    $("operationsForm").noValidate = kind === "registration";
    $("operationsForm").dataset.recordId = record?.id || "";
    $("operationsModal").hidden = false;
    $("operationsModalSave").disabled = false;
    $("operationsModalSave").textContent = record ? "Salvar alterações" : "Salvar cadastro";
    $("operationsModalBody").querySelector("input,select,textarea")?.focus();
  }

  function closeModal() {
    // Libera o WebGL das pré-visualizações 3D do formulário.
    for (const id of ["piecePreview3d", "registrationPreview3d"]) if ($(id)) disposePiecePreview($(id));
    $("operationsModal").hidden = true;
    $("operationsForm").reset();
    $("operationsForm").noValidate = false;
    $("operationsForm").dataset.kind = "";
    $("operationsForm").dataset.recordId = "";
  }

  function inputField(id, label, value = "", type = "text", options = {}) {
    const full = options.full ? " full" : "";
    const required = options.required ? " required" : "";
    const min = options.min != null ? ` min="${escapeHtml(options.min)}"` : "";
    const max = options.max != null ? ` max="${escapeHtml(options.max)}"` : "";
    const step = options.step != null ? ` step="${escapeHtml(options.step)}"` : "";
    const disabled = options.disabled ? " disabled" : "";
    const readonly = options.readonly ? " readonly" : "";
    const placeholder = options.placeholder ? ` placeholder="${escapeHtml(options.placeholder)}"` : "";
    return `<div class="field${full}"><label for="${id}">${label}${options.optional ? " <span>opcional</span>" : ""}</label><input class="input" id="${id}" name="${id}" type="${type}" value="${escapeHtml(value)}"${required}${min}${max}${step}${disabled}${readonly}${placeholder}></div>`;
  }

  function selectField(id, label, value, options, config = {}) {
    const rows = options.map(([key, name]) => `<option value="${escapeHtml(key)}" ${String(value) === String(key) ? "selected" : ""}>${escapeHtml(name)}</option>`).join("");
    return `<div class="field${config.full ? " full" : ""}"><label for="${id}">${label}${config.optional ? " <span>opcional</span>" : ""}</label><select class="select" id="${id}" name="${id}"${config.required ? " required" : ""}>${config.placeholder ? `<option value="">${escapeHtml(config.placeholder)}</option>` : ""}${rows}</select></div>`;
  }

  function multiSelectField(id, label, options, selectedIds, emptyText) {
    const choices = options.length
      ? options.map((item) => `<option value="${escapeHtml(item.id)}" ${(selectedIds || []).includes(item.id) ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")
      : `<option disabled>${escapeHtml(emptyText)}</option>`;
    return `<div class="field full"><label for="${id}">${label} <span>Ctrl/Cmd para selecionar mais de um</span></label><select class="select" id="${id}" name="${id}" multiple>${choices}</select></div>`;
  }

  function textareaField(id, label, value = "", full = true) {
    return `<div class="field${full ? " full" : ""}"><label for="${id}">${label} <span>opcional</span></label><textarea class="textarea" id="${id}" name="${id}" maxlength="1000">${escapeHtml(value)}</textarea></div>`;
  }

  // Cada formulário prepara um caso de uso e entrega a persistência ao repositório.
  // Formulários de obra, pedido e projeto de engenharia.
  function openNew() {
    if (["pieces", "molds", "positions"].includes(state.tab) && !ensureStage4()) return;
    if (state.tab === "works") return openWorkForm();
    if (state.tab === "orders") return openRegistrationWizard();
    if (state.tab === "projects") return openProjectForm();
    if (state.tab === "pieces") return openPieceForm();
    if (state.tab === "molds") return openMoldForm();
  }

  function nextOrderPreview() { return "Gerado ao salvar (10 dígitos)"; }

  function registrationWizardBody() {
    return `<section class="ops-registration-step" data-registration-step="1">
      <div class="ops-registration-progress"><strong>Etapa 1 · Dados recebidos</strong><span>Salve o pedido primeiro; os itens podem ser incluídos em seguida.</span></div>
      <div class="ops-form-grid">
        ${selectField("registrationWorkMode", "Vínculo do pedido", "nova_obra", [["nova_obra", "Nova obra"], ["obra_existente", "Obra já cadastrada"], ["sem_obra", "Sem obra"]], { required: true })}
        <div class="ops-form-grid full" id="registrationWorkFields">
          ${inputField("registrationWorkName", "Nome da obra", "", "text", { required: true })}
          ${inputField("registrationResponsible", "Responsável", "", "text", { optional: true })}
          ${inputField("registrationAddress", "Endereço da obra", "", "text", { optional: true })}
          ${inputField("registrationClient", "Cliente", "", "text", { required: true })}
          <div class="ops-form-hint full">O número da obra será gerado com 6 dígitos ao salvar.</div>
        </div>
        <div class="ops-form-grid full" id="registrationExistingWorkFields" hidden>
          ${selectField("registrationExistingWorkId", "Obra cadastrada", "", (state.data?.works || []).filter((work) => work.is_active && work.start_date).map((work) => [work.id, `${work.work_number} · ${work.name}`]), { required: true, placeholder: "Selecione uma obra" })}
        </div>
        <div class="ops-form-grid full" id="registrationManualOrderFields" hidden>
          ${inputField("registrationManualClient", "Cliente", "", "text", { required: true })}
        </div>
        ${inputField("registrationStartDate", "Data de início", today(), "date", { required: true })}
        <div class="ops-form-hint full" id="registrationDeadlineIntro">O prazo será calculado automaticamente depois que as peças e quantidades forem informadas, considerando a capacidade, a concretagem, a cura, o acabamento e a preparação por tipo e seção.</div>
        ${textareaField("registrationOrderObservations", "Observações do pedido")}
        <div class="field"><label>Número do pedido</label><input class="input" id="registrationOrderPreview" value="${escapeHtml(nextOrderPreview())}" readonly /><span class="form-help">O banco gera um número aleatório de 10 dígitos ao salvar.</span></div>
        <div class="ops-form-hint full" id="registrationWorkMatch" aria-live="polite">A nova obra recebe um número de 6 dígitos ao salvar.</div>
      </div>
    </section>
    <section class="ops-registration-step" data-registration-step="2" hidden>
      <div class="ops-registration-progress"><strong id="registrationSavedOrderLabel">Pedido salvo</strong><span>Inclua um item por vez. Cada item fica gravado imediatamente.</span></div>
      <div class="ops-form-hint full" id="registrationDeadlineSummary" aria-live="polite">O prazo será calculado após salvar as peças e suas quantidades.</div>
      <div class="ops-registration-items" id="registrationSavedItemsList" aria-live="polite"><p>Nenhum item incluído ainda.</p></div>
      <div class="ops-form-grid">
        ${inputField("registrationPieceName", "Identificação automática", "", "text", { readonly: true })}
        <div class="ops-form-hint full">O nome é montado automaticamente com o tipo e as dimensões informadas.</div>
        ${selectField("registrationPieceKind", "Tipo de peça", "", [["braco", "Braço"], ["pilar", "Pilar"], ["viga", "Viga"], ["calha", "Calha"], ...(state.supportsFabio2 ? [["placa", "Placa"]] : [])], { required: true, placeholder: "Selecione o tipo" })}
        ${channelFields("registration")}
        ${inputField("registrationQuantity", "Quantidade do pedido", "1", "number", { min: 1, step: 1, required: true })}
        ${inputField("registrationDimensionX", "Base (cm)", "", "number", { min: 0.001, step: "0.001", required: true })}
        ${inputField("registrationDimensionY", "Comprimento (cm)", "", "number", { min: 0.001, step: "0.001", required: true })}
        ${inputField("registrationDimensionZ", "Altura (cm)", "", "number", { min: 0.001, step: "0.001", required: true })}
        <div class="ops-form-hint full" id="registrationPositionHint" aria-live="polite">Informe as medidas e a quantidade para calcular o prazo de produção.</div>
        <div class="ops-form-hint full">O prazo considera concretagem, cura e acabamento. As unidades do mesmo tipo e seção no pedido compartilham uma preparação antes da concretagem.</div>
        <div class="ops-computed-metrics full" aria-live="polite"><div><small>Volume</small><strong id="registrationVolumeM3">—</strong><span>m³</span></div><div><small>Peso estimado</small><strong id="registrationWeightKg">—</strong><span>kg</span></div></div>
        <div class="piece3d-slot full" id="registrationPreview3d"></div>
        ${textareaField("registrationPieceObservations", "Observações da peça")}
        ${textareaField("registrationItemObservations", "Observações do item do pedido")}
        <div class="ops-form-actions full"><button class="btn primary" id="registrationSaveItem" type="button">Salvar item no pedido</button></div>
      </div>
    </section>`;
  }

  function openRegistrationWizard() {
    if (!ensureFabio2()) return;
    openModal("Novo pedido", "Registre os dados recebidos e depois adicione os itens do pedido.", registrationWizardBody(), "registration");
    const form = $("operationsForm");
    form.dataset.registrationStep = "1";
    form.dataset.orderId = "";
    form.dataset.orderNumber = "";
    form.dataset.registrationSavedItems = "[]";
    $("operationsModalSave").textContent = "Salvar pedido e continuar";
    updateRegistrationWorkMode();
  }

  function updateRegistrationWorkMode() {
    const mode = $("registrationWorkMode")?.value;
    const newWork = mode === "nova_obra";
    const existingWork = mode === "obra_existente";
    const workFields = $("registrationWorkFields");
    const existingFields = $("registrationExistingWorkFields");
    const manualFields = $("registrationManualOrderFields");
    if (!workFields || !existingFields || !manualFields) return;
    workFields.hidden = !newWork;
    existingFields.hidden = !existingWork;
    manualFields.hidden = mode !== "sem_obra";
    for (const id of ["registrationWorkName", "registrationClient"]) {
      const field = $(id);
      if (field) field.required = newWork;
    }
    $("registrationExistingWorkId").required = existingWork;
    const manualClient = $("registrationManualClient");
    if (manualClient) manualClient.required = mode === "sem_obra";
    if (manualClient && mode !== "sem_obra") manualClient.value = "";
    $("registrationStartDate").readOnly = existingWork;
    if (existingWork) syncRegistrationExistingWork();
    else $("registrationStartDate").value = today();
    const help = $("registrationWorkMatch");
    if (help && !existingWork) help.textContent = newWork
      ? "A nova obra recebe um número de 6 dígitos; cliente e início serão vinculados ao pedido."
      : "Este pedido ficará sem obra; informe o cliente e a data de início manualmente.";
  }

  function selectedRegistrationWork() {
    return (state.data?.works || []).find((work) => work.id === $("registrationExistingWorkId")?.value) || null;
  }

  function syncRegistrationExistingWork() {
    const work = selectedRegistrationWork();
    $("registrationStartDate").value = work?.start_date || "";
    const help = $("registrationWorkMatch");
    if (help) help.textContent = work
      ? `Obra ${work.work_number} · ${work.name}. Cliente: ${work.client_name}. Início: ${dateBR(work.start_date)}.`
      : "Selecione uma obra cadastrada para herdar cliente e início.";
  }

  function normalizeMeasure(value) {
    const number = Number(String(value ?? "").trim().replace(",", "."));
    return Number.isFinite(number) ? number : null;
  }

  function resolveRegistrationMolds(kind, xValue, zValue) {
    const x = normalizeMeasure(xValue);
    const z = normalizeMeasure(zValue);
    if (!kind || x == null || z == null || x <= 0 || z <= 0) return null;
    if (kind === "calha") return { codes: [], label: "Calha · forma própria por perfil e medidas" };
    if (kind === "placa") return { codes: [], label: "PLACA · BANCADA PLANA" };
    const catalog = state.data?.moldCatalog || [];
    if (kind === "pilar" || kind === "viga") {
      const bed = catalog.find((row) => row.mold_type === "LEITO" && normalizeMeasure(row.measure_label) === x);
      const side = catalog.find((row) => row.mold_type === "LATERAL" && normalizeMeasure(row.measure_label) === z);
      return bed && side ? { codes: [bed.code, side.code], label: `LEITO ${bed.measure_label} + LATERAL ${side.measure_label}` } : null;
    }
    if (kind === "braco") {
      const arm = catalog.find((row) => {
        if (row.mold_type !== "BRACO") return false;
        const match = String(row.measure_label || "").match(/^\s*(\d+(?:[.,]\d+)?)\s*x\s*(\d+(?:[.,]\d+)?)\s*$/i);
        return match && normalizeMeasure(match[1]) === x && normalizeMeasure(match[2]) === z;
      });
      return arm ? { codes: [arm.code], label: `FORMA FIXA ${arm.measure_label}` } : null;
    }
    return null;
  }

  function updateRegistrationPieceName({ preview = true } = {}) {
    if ($("registrationPieceKind")?.value === "calha") { if (preview) refreshChannelMetrics("registration"); return; }
    const field = $("registrationPieceName");
    if (!field) return;
    const kind = $("registrationPieceKind")?.value;
    const x = Number(String($("registrationDimensionX")?.value || "").replace(",", "."));
    const y = Number(String($("registrationDimensionY")?.value || "").replace(",", "."));
    const z = Number(String($("registrationDimensionZ")?.value || "").replace(",", "."));
    field.value = kind && [x, y, z].every((value) => Number.isFinite(value) && value > 0)
      ? pieceDisplayName({ piece_kind: kind, dimensionXcm: x, dimensionYcm: y, dimensionZcm: z })
      : "";
    if (preview) refreshPiecePreview("registration");
  }
  function updateRegistrationMoldFields() {
    const kind = $("registrationPieceKind")?.value;
    toggleChannelMode("registration", kind === "calha", { refresh: false });
    const isPlate = kind === "placa";
    const labels = {
      registrationDimensionX: isPlate ? "Largura (cm) · PLACA" : kind === "braco" ? "Base (cm) · BRAÇO" : "Base (cm)",
      registrationDimensionY: isPlate ? "Altura (cm) · PLACA" : "Comprimento (cm)",
      registrationDimensionZ: isPlate ? "Espessura (cm) · PLACA" : kind === "braco" ? "Altura (cm) · BRAÇO" : "Altura (cm)",
    };
    for (const [id, labelText] of Object.entries(labels)) {
      const label = document.querySelector(`label[for="${id}"]`);
      if (label?.firstChild) label.firstChild.textContent = labelText;
    }
    updateRegistrationPositionHint();
    updateRegistrationPieceName();
  }

  function updateRegistrationPositionHint() {
    const hint = $("registrationPositionHint");
    if (hint) hint.textContent = "Informe as medidas e a quantidade. O prazo considera a capacidade do calendário e as etapas de produção da peça.";
  }

  function updateRegistrationMetrics({ preview = true } = {}) {
    if ($("registrationPieceKind")?.value === "calha") { if (preview) refreshChannelMetrics("registration"); return; }
    const x = Number(String($("registrationDimensionX")?.value || "").replace(",", "."));
    const y = Number(String($("registrationDimensionY")?.value || "").replace(",", "."));
    const z = Number(String($("registrationDimensionZ")?.value || "").replace(",", "."));
    const valid = [x, y, z].every((value) => Number.isFinite(value) && value > 0);
    const volumeCm3 = valid ? x * y * z : null;
    $("registrationVolumeM3").textContent = valid ? formatNumber(volumeCm3 / 1_000_000, 6) : "—";
    $("registrationWeightKg").textContent = valid ? formatNumber(volumeCm3 * 2.5 / 1000, 3) : "—";
    if (preview) refreshPiecePreview("registration");
  }
  function ensureStage4() {
    if (state.supportsStage4) return true;
    const message = "Os cadastros novos da Etapa 4 aguardam a migração 007 e a Edge Function operations-admin atualizada no Supabase.";
    showStatus(message, true);
    toast("Aplique a migração 007 no Supabase para continuar.");
    return false;
  }

  function ensureFabio2() {
    if (state.supportsFabio2) return true;
    const message = "O fluxo de projetos, placas e etapas com horários exatos depende da migration 009 e da Edge Function atualizada.";
    showStatus(message, true);
    toast("A Etapa 5 ainda não está instalada no Supabase.");
    return false;
  }

  function openWorkForm(work = null) {
    const body = `<div class="ops-form-grid">
      <div class="ops-form-hint full">${work ? `Obra ${escapeHtml(work.work_number)}.` : "O número da obra será gerado com 6 dígitos ao salvar."}</div>
      ${inputField("name", "Nome da obra", work?.name || "", "text", { required: true })}
      ${inputField("clientName", "Cliente", work?.client_name || "", "text", { required: true, placeholder: "Nome do cliente" })}
      ${work ? '<div class="ops-form-hint full">Ao alterar o cliente da obra, o novo cliente será aplicado aos pedidos vinculados.</div>' : ""}
      ${inputField("responsibleName", "Responsável", work?.responsible_name || "", "text", { optional: true })}
      ${inputField("address", "Endereço da obra", work?.address || "", "text", { full: true, optional: true })}
      ${inputField("startDate", "Data de início", work?.start_date || "", "date", { optional: true })}
      ${inputField("requestedDueDate", "Prazo estimado pelo sistema", work?.requested_due_date || "", "date", { optional: true, readonly: true })}
      <div class="ops-form-hint full">O prazo da obra é calculado a partir das quantidades dos pedidos ativos e atualizado conforme a capacidade, a preparação das formas, a concretagem, a cura e o acabamento.</div>
      ${selectField("status", "Status", work?.status || "planejamento", [["planejamento", "Planejamento"], ["ativa", "Ativa"], ["concluida", "Concluída"], ["cancelada", "Cancelada"]])}
      ${textareaField("observations", "Observações", work?.observations || "")}
    </div>`;
    openModal(work ? "Editar obra" : "Nova obra", "Cliente, endereço, responsável e datas para organizar os pedidos.", body, "work", work);
  }

  function orderItemRow(item = {}) {
    const typeOptions = state.data.pieceTypes.map((piece) => `<option value="${escapeHtml(piece.id)}" ${item.piece_type_id === piece.id ? "selected" : ""}>${escapeHtml(pieceSummary(piece))}</option>`).join("");
    const itemKey = item.item_key || item.itemKey || item.id || createOrderItemKey();
    return `<div class="ops-item-row">
      <input type="hidden" data-item-key value="${escapeHtml(itemKey)}" />
      <select class="select" data-item-piece required><option value="">Selecione a peça</option>${typeOptions}</select>
      <input class="input" data-item-quantity type="number" min="1" step="1" value="${escapeHtml(item.quantity || 1)}" required aria-label="Quantidade" />
      <input class="input ops-item-observations" data-item-observations value="${escapeHtml(item.observations || "")}" maxlength="500" placeholder="Observação do item" aria-label="Observação do item" />
      <button class="ops-item-remove" type="button" data-remove-order-item aria-label="Remover item">×</button>
    </div>`;
  }

  function createOrderItemKey() {
    return globalThis.crypto?.randomUUID?.() || `item-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }

  function currentOrderItemsForSections() {
    return [...($("orderItems")?.querySelectorAll(".ops-item-row") || [])].map((row) => {
      const pieceTypeId = row.querySelector("[data-item-piece]")?.value;
      const piece = state.data.pieceTypes.find((item) => item.id === pieceTypeId);
      return {
        id: row.querySelector("[data-item-key]")?.value || "",
        piece_code: piece?.code || "",
        piece_name: piece ? pieceDisplayName(piece) : "Peça",
        piece_dimensions: piece ? pieceDimensionDetail(piece) : "",
        quantity: Number(row.querySelector("[data-item-quantity]")?.value || 0),
      };
    });
  }

  function openOrderForm(order = null) {
    const workOptions = state.data.works.map((work) => [work.id, `${work.work_number ? `${work.work_number} · ` : ""}${work.name}`]);
    const statusOptions = [["orcamento", "Orçamento"], ["em_producao", "Em produção"], ["entregue", "Entregue"], ["atrasado", "Atrasado"], ["cancelado", "Cancelado"]];
    if (order && order.status !== "orcamento") statusOptions.splice(1, 0, ["aprovado", "Aprovado"]);
    if (order) statusOptions.splice(3, 0, ["concluido", "Concluído"]);
    const items = order?.items?.length ? order.items : [{}];
    const engineeringProject = order
      ? (state.data.engineeringProjects || []).find((project) => project.order_id === order.id)
      : null;
    const projectSections = engineeringProject?.sections || [];
    const projectEditor = engineeringProject ? `<div class="field full"><label>Distribuição por seções <span>salva junto com o pedido</span></label><p class="ops-form-hint">Ajuste as seções nesta mesma gravação sempre que alterar tipos ou quantidades dos itens.</p><div class="ops-project-sections" id="orderProjectSections">${projectSections.map((section, index) => projectSectionCard(order, section, index)).join("")}</div><div class="ops-inline-actions"><button class="btn" type="button" id="addOrderProjectSection">Adicionar seção</button></div></div>` : "";
    const body = `<div class="ops-form-grid">
      ${inputField("orderNumber", "Número do pedido", order?.order_number || "", "text", { optional: true, readonly: true, placeholder: order?.order_number ? "" : "Gerado automaticamente ao salvar" })}
      <div class="ops-form-hint full">O número é criado automaticamente pelo sistema e não pode ser alterado.</div>
      ${selectField("orderWorkId", "Obra", order?.work_id || "", workOptions, { optional: true, placeholder: "Pedido sem obra vinculada" })}
      ${inputField("clientName", order?.work_id ? "Cliente da obra" : order ? "Cliente (pedido sem obra)" : "Cliente (quando não houver obra)", order?.client_name || "", "text", { required: true, placeholder: "Nome do cliente" })}
      <div class="ops-form-hint full" id="orderClientHelp">Ao escolher uma obra, o pedido usa automaticamente o cliente cadastrado nela.</div>
      ${inputField("startDate", "Data de início", order?.start_date || today(), "date", { required: true, readonly: Boolean(order?.work_id) })}
      ${inputField("requestedDueDate", "Prazo estimado pelo sistema", order?.requested_due_date || "", "date", { optional: true, readonly: true })}
      ${selectField("status", "Status", order?.status || "orcamento", statusOptions, { required: true, placeholder: "Selecione o status" })}
      <div class="ops-form-hint full">O prazo é recalculado ao salvar as quantidades, usando o tempo por peça e a capacidade do Planejamento. Concluído é aplicado quando todas as unidades produzidas estiverem Prontas.</div>
      <div class="field full"><label>Itens do pedido <span>o prazo resulta das etapas e da preparação quando necessária</span></label><div class="ops-items" id="orderItems">${items.map(orderItemRow).join("")}</div><div class="ops-inline-actions"><button class="btn" type="button" id="addOrderItem">Adicionar item</button></div></div>
      ${projectEditor}
      ${textareaField("observations", "Observações", order?.observations || "")}
    </div>`;
    openModal(order ? "Editar pedido" : "Novo pedido", "O pedido será ligado à obra escolhida e poderá ser planejado no calendário.", body, "order", order);
    syncOrderClientHelp();
  }

  function addOrderItemRow() {
    $("orderItems").insertAdjacentHTML("beforeend", orderItemRow());
  }

  function projectItemRow(order, selected = {}) {
    const choices = (order?.items || []).map((item) =>
      `<option value="${escapeHtml(item.id)}" ${selected.order_item_id === item.id ? "selected" : ""}>${escapeHtml(pieceSummary(item))} · ${Number(item.quantity)} solicitadas</option>`
    ).join("");
    return `<div class="ops-project-item-row">
      <select class="select" data-project-item required><option value="">Selecione um item do pedido</option>${choices}</select>
      <input class="input" data-project-quantity type="number" min="1" step="1" value="${escapeHtml(selected.quantity || 1)}" required aria-label="Quantidade desta seção" />
      <button class="ops-item-remove" type="button" data-remove-project-item aria-label="Remover item da seção">×</button>
    </div>`;
  }

  function projectSectionCard(order, section = {}, index = 0) {
    const sectionName = section.section_name || section.sectionName || `Seção ${index + 1}`;
    const items = section.items?.length ? section.items : [{}];
    return `<section class="ops-project-section">
      <div class="ops-project-section-head"><label>Nome da seção<input class="input" data-project-section-name maxlength="120" required value="${escapeHtml(sectionName)}" /></label><button class="icon-btn" type="button" data-remove-project-section>Remover seção</button></div>
      <div class="ops-project-items">${items.map((item) => projectItemRow(order, item)).join("")}</div>
      <button class="btn" type="button" data-add-project-item>Adicionar item à seção</button>
    </section>`;
  }

  function readProjectSections() {
    return [...document.querySelectorAll(".ops-project-section")].map((section) => ({
      sectionName: section.querySelector("[data-project-section-name]").value.trim(),
      items: [...section.querySelectorAll(".ops-project-item-row")].map((row) => ({
        orderItemId: row.querySelector("[data-project-item]").value,
        quantity: Number(row.querySelector("[data-project-quantity]").value),
      })),
    }));
  }

  function addProjectSection(section = null) {
    const container = $("projectSections") || $("orderProjectSections");
    const order = state.data.orders.find((item) => item.id === $("projectOrderId")?.value) || { items: currentOrderItemsForSections() };
    const index = container.querySelectorAll(".ops-project-section").length;
    container.insertAdjacentHTML("beforeend", projectSectionCard(order, section || {}, index));
  }

  function addProjectItem(section) {
    if (!section) return;
    const order = state.data.orders.find((item) => item.id === $("projectOrderId")?.value) || { items: currentOrderItemsForSections() };
    section.querySelector(".ops-project-items").insertAdjacentHTML("beforeend", projectItemRow(order));
  }

  function refreshOrderProjectSections() {
    const container = $("orderProjectSections");
    if (!container) return;
    const previous = readProjectSections();
    const order = { items: currentOrderItemsForSections() };
    container.innerHTML = previous.map((section, index) => projectSectionCard(order, {
      section_name: section.sectionName,
      items: section.items.map((item) => ({ order_item_id: item.orderItemId, quantity: item.quantity })),
    }, index)).join("");
  }

  function refreshProjectSectionsForOrder() {
    const container = $("projectSections");
    if (!container) return;
    const previous = readProjectSections();
    const order = state.data.orders.find((item) => item.id === $("projectOrderId")?.value);
    container.innerHTML = previous.map((section, index) => projectSectionCard(order, {
      section_name: section.sectionName,
      items: section.items.map((item) => ({ ...item, order_item_id: "" })),
    }, index)).join("");
  }

  function openProjectForm(project = null) {
    if (!ensureFabio2()) return;
    const existingProjects = new Set((state.data.engineeringProjects || []).map((item) => item.order_id));
    const orders = state.data.orders.filter((order) =>
      !["concluido", "entregue", "cancelado"].includes(order.status) && (project?.order_id === order.id || !existingProjects.has(order.id))
    );
    const orderOptions = orders.map((order) => [order.id, `${order.order_number || "Pedido sem número"} · ${order.client_name || "Cliente"}`]);
    const projectSections = project?.sections?.length ? project.sections : [{ section_name: "Seção 1", items: [{}] }];
    const body = `<div class="ops-form-grid">
      ${selectField("projectOrderId", "Pedido", project?.order_id || "", orderOptions, { required: true, placeholder: "Selecione um pedido ativo" })}
      <p class="ops-form-hint full">O projeto pertence a um pedido. Distribua toda a quantidade de cada item entre as seções; a soma precisa ser igual à quantidade pedida.</p>
      <div class="ops-project-sections full" id="projectSections">${projectSections.map((section, index) => projectSectionCard(state.data.orders.find((order) => order.id === (project?.order_id || orderOptions[0]?.[0])), section, index)).join("")}</div>
      <div class="ops-inline-actions full"><button class="btn" type="button" id="addProjectSection">Adicionar seção</button></div>
    </div>`;
    openModal(project ? "Editar projeto de engenharia" : "Novo projeto de engenharia", "Organize a fabricação do pedido em seções e quantidades.", body, "project", project);
    if (project) {
      $("projectOrderId").disabled = true;
      const hiddenOrderId = document.createElement("input");
      hiddenOrderId.type = "hidden";
      hiddenOrderId.name = "projectOrderId";
      hiddenOrderId.value = project.order_id;
      $("operationsForm").append(hiddenOrderId);
    }
  }

  function syncOrderClientHelp() {
    const workSelect = $("orderWorkId");
    const clientInput = $("clientName");
    const startDateInput = $("startDate");
    const help = $("orderClientHelp");
    if (!workSelect || !clientInput || !startDateInput || !help) return;
    const work = state.data.works.find((item) => item.id === workSelect.value);
    const clientLabel = document.querySelector('label[for="clientName"]');
    clientInput.disabled = false;
    clientInput.required = true;
    startDateInput.readOnly = Boolean(work);
    startDateInput.required = true;
    if (work) {
      if (clientLabel) clientLabel.firstChild.textContent = "Cliente da obra";
      if (clientInput.dataset.workId !== work.id) clientInput.value = work.client_name || "";
      clientInput.dataset.workId = work.id;
      startDateInput.value = work.start_date || "";
      help.textContent = work.start_date
        ? `Editar este nome altera o cliente da obra e sincroniza os pedidos vinculados. Início herdado da obra (${dateBR(work.start_date)}).`
        : "Cadastre a data de início da obra antes de vincular este pedido.";
    } else {
      if (clientLabel) clientLabel.firstChild.textContent = $("operationsForm")?.dataset.recordId ? "Cliente (pedido sem obra)" : "Cliente (quando não houver obra)";
      clientInput.dataset.workId = "";
      help.textContent = "Sem obra vinculada, o cliente e a data de início podem ser informados ou alterados neste pedido.";
    }
  }

  // Formulários de catálogo: tipo de peça, molde e configuração de posição.
  function openPieceForm(piece = null) {
    if (!ensureStage4()) return;
    if (piece?.piece_kind === "placa" && !ensureFabio2()) return;
    const molds = piece?.mold_catalogs || {};
    const typeOptions = [["braco", "Braço"], ["pilar", "Pilar"], ["viga", "Viga"], ["calha", "Calha"], ...(state.supportsFabio2 ? [["placa", "Placa"]] : [])];
    const isPlate = piece?.piece_kind === "placa";
    const armOptions = catalogChoices("BRACO");
    const combinations = moldCombinationsFor(piece?.piece_kind || "pilar");
    const selectedPair = molds.leito && molds.lateral ? `${molds.leito}|${molds.lateral}` : "";
    const dimensionXLabel = isPlate ? "Largura (cm)" : "Base (cm)";
    const dimensionYLabel = isPlate ? "Altura (cm)" : "Comprimento (cm)";
    const dimensionZLabel = isPlate ? "Espessura (cm)" : "Altura (cm)";
    const body = `<div class="ops-form-grid">
      <div class="ops-form-hint full">${piece ? `Peça ${escapeHtml(pieceDisplayName(piece))}.` : "A identificação é montada pelo tipo e pelas dimensões da peça."}</div>
      ${inputField("name", "Identificação automática", piece ? pieceDisplayName(piece) : "", "text", { readonly: true })}
      ${selectField("pieceKind", "Tipo de peça", piece?.piece_kind || "", typeOptions, { required: true, placeholder: "Selecione braço, pilar, viga, placa ou calha" })}
      ${channelFields("piece", piece?.custom_fields?.channelGeometry)}
      ${inputField("dimensionXcm", dimensionXLabel, piece?.dimension_x_cm ?? "", "number", { min: 0.001, step: "0.001", required: true })}
      ${inputField("dimensionYcm", dimensionYLabel, piece?.dimension_y_cm ?? "", "number", { min: 0.001, step: "0.001", required: true })}
      ${inputField("dimensionZcm", dimensionZLabel, piece?.dimension_z_cm ?? "", "number", { min: 0.001, step: "0.001", required: true })}
      <div class="ops-computed-metrics full" aria-live="polite">
        <div><small>Volume</small><strong id="pieceVolumeM3">—</strong><span>m³</span></div>
        <div><small>Peso estimado</small><strong id="pieceWeightKg">—</strong><span>kg</span></div>
      </div>
      <div class="piece3d-slot full" id="piecePreview3d"></div>
      <div class="ops-form-hint full">O prazo considera uma preparação por tipo e seção no pedido, concretagem, cura e acabamento.</div>
      ${textareaField("observations", "Observações", piece?.observations || "")}
    </div>`;
    openModal(piece ? "Editar peça" : "Nova peça", "Para placa, informe largura, altura e espessura em centímetros. Volume e peso seguem o cálculo automático existente.", body, "piece", piece);
    updatePieceMoldFields();
    updatePieceMetrics({ preview: false });
    updatePieceName();
  }


  function channelFields(prefix, geometry={}) {
    geometry ||= {};
    const profile=geometry.profile || "u_retangular";
    return '<div class="ops-form-grid full" id="'+prefix+'ChannelPanel" hidden>'+selectField(prefix+'ChannelProfile','Perfil da calha',profile,Object.entries(CHANNEL_PROFILES),{required:true})+
      Object.entries(CHANNEL_FIELDS).map(([key,label])=>inputField(prefix+'Channel_'+key,label,geometry[key]??'', 'number',{min:key.includes('Bottom')?0:0.001,step:'0.001',required:true})).join('')+
      '<div class="ops-form-hint full" id="'+prefix+'ChannelHelp">Seção constante: área externa menos o vão interno, multiplicada pelo comprimento. Medidas em centímetros; volume em m³. Para seção especial, informe a área líquida do desenho.</div></div>';
  }
  function updateChannelPanel(prefix, { refresh = true } = {}) {
    const panel=$(prefix+'ChannelPanel'); if(!panel)return;
    const profile=$(prefix+'ChannelProfile'); profile.dataset.channelProfile=prefix;
    const keys=channelFieldKeys(profile.value);
    for(const key of Object.keys(CHANNEL_FIELDS)) {
      const field=$(prefix+'Channel_'+key); const visible=keys.includes(key);
      field.closest('.field').hidden=!visible; field.disabled=panel.hidden || !visible;
      field.dataset.channelValue=prefix;
    }
    profile.disabled=panel.hidden;
    if (refresh) refreshChannelMetrics(prefix);
  }
  function readChannelGeometry(prefix) {
    const profile=$(prefix+'ChannelProfile').value;
    return normalizeChannelGeometry(Object.fromEntries([['profile',profile],...channelFieldKeys(profile).map(key=>[key,$(prefix+'Channel_'+key).value])]));
  }
  function toggleChannelMode(prefix, enabled, { refresh = true } = {}) {
    const panel=$(prefix+'ChannelPanel'); if(!panel)return;
    panel.hidden=!enabled;
    const ids=prefix==='registration'?['registrationDimensionX','registrationDimensionY','registrationDimensionZ']:['dimensionXcm','dimensionYcm','dimensionZcm'];
    for(const id of ids){const field=$(id);if(!field)continue;field.closest('.field').hidden=enabled;field.required=!enabled;}
    updateChannelPanel(prefix, { refresh });
  }
  function updateMoldChannelFields() {
    const isChannel=$("moldFormKind")?.value==='calha';
    $("moldChannelPanel").hidden=!isChannel;
    $("catalogCode").closest('.field').hidden=isChannel;
    $("catalogCode").required=!isChannel;
    $("cycleMinutesPerUnit").closest('.field').hidden=isChannel;
    const creatingChannel=isChannel && !$("moldFormKind").disabled;
    $("status").closest('.field').hidden=creatingChannel;
    $("observations").closest('.field').hidden=creatingChannel;
    updateChannelPanel('mold');
  }
  function refreshChannelMetrics(prefix) {
    if($(prefix+'ChannelPanel')?.hidden)return;
    let metrics=null,g=null;
    try {g=readChannelGeometry(prefix);metrics=calculateChannelMetrics(g);} catch(error) {
      const help=$(prefix+'ChannelHelp');if(help)help.textContent=error.message;
    }
    if(prefix==='mold')return;
    const isRegistration=prefix==='registration';
    const nameField=$(isRegistration?'registrationPieceName':'name');
    const volumeField=$(isRegistration?'registrationVolumeM3':'pieceVolumeM3');
    const weightField=$(isRegistration?'registrationWeightKg':'pieceWeightKg');
    if(volumeField)volumeField.textContent=metrics?formatNumber(metrics.volumeM3,6):'—';
    if(weightField)weightField.textContent=metrics?formatNumber(metrics.weightKg,3):'—';
    if(!metrics){if(nameField)nameField.value='';refreshPiecePreview(prefix);return;}
    const base=g.outerTopWidthCm || g.outerRadiusCm*2, height=g.outerHeightCm || g.outerRadiusCm;
    const ids=isRegistration?['registrationDimensionX','registrationDimensionY','registrationDimensionZ']:['dimensionXcm','dimensionYcm','dimensionZcm'];
    [base,g.lengthCm,height].forEach((value,index)=>{if($(ids[index]))$(ids[index]).value=value;});
    if(nameField)nameField.value=pieceDisplayName({piece_kind:'calha',channelGeometry:g});
    $(prefix+'ChannelHelp').textContent='Área líquida '+formatNumber(metrics.areaCm2,3)+' cm². Para seção especial, a área deve vir do desenho.';
    refreshPiecePreview(prefix);
  }

  // Pré-visualização 3D no formulário; "empty" mostra só o aviso de peça vazia.
  function refreshPiecePreview(prefix, { empty = false } = {}) {
    const isRegistration = prefix === "registration";
    const slot = $(isRegistration ? "registrationPreview3d" : "piecePreview3d");
    if (!slot) return;
    const label = $(isRegistration ? "registrationPieceName" : "name")?.value || "";
    if (empty) return showPiecePreview(slot, null, { label });
    const kind = $(isRegistration ? "registrationPieceKind" : "pieceKind")?.value;
    let piece = null;
    if (kind === "calha") {
      try { piece = { piece_kind: "calha", channelGeometry: readChannelGeometry(prefix) }; } catch (error) { piece = null; }
    } else {
      const [x, y, z] = (isRegistration ? ["registrationDimensionX", "registrationDimensionY", "registrationDimensionZ"] : ["dimensionXcm", "dimensionYcm", "dimensionZcm"])
        .map((id) => Number(String($(id)?.value || "").replace(",", ".")));
      piece = { piece_kind: kind, dimensionXcm: x, dimensionYcm: y, dimensionZcm: z };
    }
    showPiecePreview(slot, piece, { label });
  }

  function openMoldForm(mold = null) {
    if (!ensureStage4()) return;
    const moldOptions = (state.data.moldCatalog || []).map((item) => [item.code, `${item.mold_type === "BRACO" ? "BRAÇO" : item.mold_type} ${item.measure_label} cm`]);
    const body = `<div class="ops-form-grid">
      ${selectField("moldFormKind", "Tipo de cadastro", mold?.mold_type === "CALHA" ? "calha" : "catalogo", [["catalogo", "Forma do catálogo"], ["calha", "Forma própria de calha"]])}
      ${channelFields("mold",mold?.channel_geometry)}
      ${selectField("catalogCode", "Forma do catálogo fixo", mold?.catalog_code || "", moldOptions, { required: true, placeholder: "Selecione tipo e medida" })}
      ${inputField("cycleMinutesPerUnit", "Ciclo (min/un.)", mold?.cycle_minutes_per_unit ?? "", "number", { min: 1, step: 1, optional: true })}
      ${selectField("status", "Status", mold?.status || "ativo", [["ativo", "Ativo"], ["manutencao", "Manutenção"], ["bloqueado", "Bloqueado"], ["retirado", "Retirado"]])}
      <div class="ops-form-hint">A preparação dura ${state.supportsFabio2 ? "cinco dias úteis" : "sete dias corridos"} e precisa ser aprovada antes da produção.</div>
      ${textareaField("observations", "Observações", mold?.observations || "")}
    </div>`;
    openModal(mold ? "Editar forma" : "Nova forma", "Para calhas, cadastre o perfil e as medidas completas da forma própria.", body, "mold", mold);
    $("moldFormKind").disabled=Boolean(mold);
    updateMoldChannelFields();
    if(mold?.mold_type === "CALHA") for(const field of $("moldChannelPanel").querySelectorAll("input,select")) field.disabled=true;
  }

  function openPositionForm(position) {
    if (!ensureStage4()) return;
    const body = `<div class="ops-form-grid">
      <input type="hidden" id="positionCode" name="positionCode" value="${escapeHtml(position.code)}" />
      <div class="field"><label>Posição física</label><input class="input" value="${escapeHtml(position.code)}" disabled /></div>
      ${selectField("status", "Status", position.status || "disponivel", [["disponivel", "Disponível"], ["em_preparacao", "Em preparação"], ["em_producao", "Em produção"], ["em_manutencao", "Em manutenção"]])}
      ${selectField("positionUseKind", "Uso da posição", position.configuration_kind === "placa" ? "placa" : "formas", [["formas", "Formas definidas pelo pedido"], ["placa", "Bancada plana para placas"]], { required: true })}
      ${textareaField("positionNotes", "Observações", position.notes || "")}
      <div class="ops-form-hint full">Braço, pilar e viga recebem as formas exigidas pelo item do pedido. Uma bancada plana é reservada para produzir placas sem forma.</div>
    </div>`;
    openModal(`Editar posição ${position.code}`, "Cadastre a disponibilidade e as observações da posição física.", body, "position", position);
  }

  // Regras de moldes: catálogo fixo, combinações e campos de posição compatíveis.
  function catalogChoices(moldType) {
    return (state.data?.moldCatalog || []).filter((item) => item.mold_type === moldType)
      .map((item) => [item.code, `${moldType === "BRACO" ? "BRAÇO" : moldType} ${item.measure_label} cm`]);
  }

  function moldCombinationsFor(pieceKind) {
    // Strategy do domínio seleciona braço fixo ou combinação variável adequada.
    return listPieceMoldOptions(pieceKind, {
      catalog: state.data?.moldCatalog,
      combinations: state.data?.moldCombinations,
    });
  }

  function syncPieceMoldPair() {
    const [bedCode = "", sideCode = ""] = String($("pieceMoldPair")?.value || "").split("|");
    if ($("pieceMoldLeito")) $("pieceMoldLeito").value = bedCode;
    if ($("pieceMoldLateral")) $("pieceMoldLateral").value = sideCode;
  }

  function updatePieceMoldFields() {
    const kind = $("pieceKind")?.value;
    toggleChannelMode("piece", kind === "calha", { refresh: false });
    const dimensionLabels = {
      dimensionXcm: kind === "placa" ? "Largura (cm)" : kind === "braco" ? "Base (cm) · BRAÇO" : "Base (cm)",
      dimensionYcm: kind === "placa" ? "Altura (cm)" : "Comprimento (cm)",
      dimensionZcm: kind === "placa" ? "Espessura (cm)" : kind === "braco" ? "Altura (cm) · BRAÇO" : "Altura (cm)",
    };
    for (const [id, labelText] of Object.entries(dimensionLabels)) {
      const label = document.querySelector(`label[for="${id}"]`);
      if (label?.firstChild) label.firstChild.textContent = labelText;
    }
    const arm = $("pieceMoldBraco");
    const pair = $("pieceMoldPair");
    if (!arm || !pair) return;
    const armField = arm.closest(".field");
    const pairField = pair.closest(".field");
    if (!kind) {
      armField.hidden = true;
      pairField.hidden = true;
      arm.required = false;
      pair.required = false;
      return;
    }
    const selectedOption = pair.value;
    const options = moldCombinationsFor(kind);
    pair.innerHTML = `<option value="">Selecione uma combinação</option>${options.map(([value, label]) =>
      `<option value="${escapeHtml(value)}">${escapeHtml(label)}</option>`).join("")}`;
    pair.value = options.some(([value]) => value === selectedOption) ? selectedOption : "";
    const isArm = kind === "braco";
    const isPlate = kind === "placa" || kind === "calha";
    armField.hidden = !isArm || isPlate;
    pairField.hidden = isArm || isPlate;
    arm.required = isArm;
    pair.required = !isArm && !isPlate;
    if (isArm || isPlate) pair.value = "";
    if (!isArm || isPlate) arm.value = "";
    syncPieceMoldPair();
  }

  function updatePieceName({ preview = true } = {}) {
    if ($("pieceKind")?.value === "calha") { if (preview) refreshChannelMetrics("piece"); return; }
    const field = $("name");
    if (!field) return;
    const kind = $("pieceKind")?.value;
    const x = Number(String($("dimensionXcm")?.value || "").replace(",", "."));
    const y = Number(String($("dimensionYcm")?.value || "").replace(",", "."));
    const z = Number(String($("dimensionZcm")?.value || "").replace(",", "."));
    field.value = kind && [x, y, z].every((value) => Number.isFinite(value) && value > 0)
      ? pieceDisplayName({ piece_kind: kind, dimensionXcm: x, dimensionYcm: y, dimensionZcm: z })
      : "";
    if (preview) refreshPiecePreview("piece");
  }
  function updatePieceMetrics({ preview = true } = {}) {
    if ($("pieceKind")?.value === "calha") { if (preview) refreshChannelMetrics("piece"); return; }
    const x = Number(String($("dimensionXcm")?.value || "").replace(",", "."));
    const y = Number(String($("dimensionYcm")?.value || "").replace(",", "."));
    const z = Number(String($("dimensionZcm")?.value || "").replace(",", "."));
    const valid = [x, y, z].every((value) => Number.isFinite(value) && value > 0);
    const volumeCm3 = valid ? x * y * z : null;
    const volumeM3 = valid ? volumeCm3 / 1_000_000 : null;
    const weightKg = valid ? volumeCm3 * 2.5 / 1000 : null;
    $("pieceVolumeM3").textContent = valid ? formatNumber(volumeM3, 6) : "—";
    $("pieceWeightKg").textContent = valid ? formatNumber(weightKg, 3) : "—";
    if (preview) refreshPiecePreview("piece");
  }

  // Preparação e alocação de recursos ligados a moldes e pedidos.
  // Preparação e alocação de recursos do chão de fábrica.
  function openPreparationForm(mold, preparation = null) {
    const moldOptions = state.data.molds.filter((item) => item.status !== "retirado").map((item) => [item.id, `${item.code} · ${item.name}`]);
    const checklist = preparation?.checklist || {};
    const startDate = preparation?.start_date || today();
    const statuses = [["planejada", "Planejada"], ["em_andamento", "Em andamento"], ["aguardando_aprovacao", "Aguardando aprovação"], ["aprovada", "Aprovada"], ["reprovada", "Reprovada"], ["cancelada", "Cancelada"]];
    const body = `<div class="ops-form-grid">
      ${selectField("preparationMoldId", "Forma", preparation?.mold_id || mold?.id || "", moldOptions, { required: true })}
      ${inputField("preparationStartDate", "Início da preparação", startDate, "date", { required: true })}
      ${inputField("preparationEndDate", "Conclusão prevista", "", "date", { disabled: true })}
      <div class="ops-form-hint full" id="preparationEndHelp">A conclusão será calculada pelo calendário de dias úteis.</div>
      ${selectField("status", "Status", preparation?.status || "planejada", statuses)}
      <div class="field full"><label>Checklist obrigatório</label><div class="ops-checklist">
        <label><input type="checkbox" name="limpeza" ${checklist.limpeza ? "checked" : ""}> Limpeza</label>
        <label><input type="checkbox" name="desmoldante" ${checklist.desmoldante ? "checked" : ""}> Desmoldante</label>
        <label><input type="checkbox" name="montagem" ${checklist.montagem ? "checked" : ""}> Montagem</label>
      </div></div>
      ${inputField("approvedBy", "Aprovado por", preparation?.approved_by || "", "text", { optional: true })}
      ${textareaField("observations", "Observações", preparation?.observations || "")}
    </div>`;
    openModal(preparation ? "Editar preparação" : "Preparar forma", "A duração configurada da forma determina o cálculo da conclusão.", body, "preparation", preparation);
    updatePreparationEnd();
  }

  async function updatePreparationEnd() {
    const start = $("preparationStartDate");
    const end = $("preparationEndDate");
    const moldId = $("preparationMoldId")?.value;
    const help = $("preparationEndHelp");
    if (!start || !end) return;
    end.value = "";
    if (!start.value || !moldId) return;
    const requestedStart = start.value;
    if (help) help.textContent = "Calculando a data com o calendário da fábrica…";
    try {
      const result = await operationsRepository.calculateMoldPreparationEnd({ moldId, startDate: requestedStart });
      if (start.value !== requestedStart || $("preparationMoldId")?.value !== moldId) return;
      end.value = result.endDate || "";
      if (help) help.textContent = state.supportsFabio2
        ? "A conclusão considera cinco dias úteis e as exceções do calendário."
        : "A conclusão considera sete dias corridos no fluxo atual.";
    } catch (error) {
      if (help) help.textContent = error.message || "Não foi possível calcular a conclusão. Atualize o calendário e tente novamente.";
    }
  }

  function openAllocationForm(mold = null, allocation = null) {
    const moldOptions = state.data.molds.filter((item) => item.status === "ativo").map((item) => [item.id, `${item.code} · ${item.name}`]);
    const orderItemOptions = [];
    for (const order of state.data.orders.filter((item) => !["concluido", "entregue", "cancelado"].includes(item.status))) {
      for (const item of order.items) orderItemOptions.push([item.id, `${order.order_number || "Pedido"} · ${item.piece_name} × ${item.quantity}`]);
    }
    const resourceKind = allocation?.resource_kind || (mold ? "mold" : "mold");
    const body = `<div class="ops-form-grid">
      ${selectField("allocationResourceKind", "Tipo de recurso", resourceKind, [["mold", "Forma"], ["other", "Outro recurso"]])}
      ${selectField("allocationMoldId", "Forma", allocation?.mold_id || mold?.id || "", moldOptions, { required: true, placeholder: "Selecione" })}
      <div class="field full" id="allocationOtherResourceField" hidden><label for="allocationResourceName">Nome do recurso</label><input class="input" id="allocationResourceName" name="allocationResourceName" value="${escapeHtml(allocation?.resource_kind === "other" ? allocation.resource_name : "")}" placeholder="Ex.: equipamento, equipe, linha"></div>
      ${selectField("allocationOrderItemId", "Pedido / peça", allocation?.order_item_id || "", orderItemOptions, { required: true, placeholder: "Selecione o item que será produzido" })}
      ${inputField("startDate", "Início", allocation?.start_date || today(), "date", { required: true })}
      ${inputField("endDate", "Fim", allocation?.end_date || today(), "date", { required: true })}
      ${selectField("status", "Status", allocation?.status || "planned", [["planned", "Planejada"], ["in_progress", "Em andamento"], ["done", "Concluída"], ["cancelled", "Cancelada"]])}
      <div class="field full ops-conflict-fields" id="allocationConflictFields" hidden><label>Conflito de outro recurso <span>obrigatório quando houver sobreposição</span></label><div class="ops-form-grid">
        ${inputField("conflictResponsible", "Responsável pela exceção", allocation?.conflict_responsible || "", "text", { optional: true })}
        ${inputField("conflictReason", "Justificativa", allocation?.conflict_reason || "", "text", { optional: true })}
      </div></div>
      ${textareaField("observations", "Observações", allocation?.observations || "")}
    </div>`;
    openModal(allocation ? "Editar alocação" : "Alocar produção", "Associe uma forma e um item do pedido às datas de produção.", body, "allocation", allocation);
    updateAllocationFields();
  }

  function updateAllocationFields() {
    const kind = $("allocationResourceKind")?.value;
    const moldField = $("allocationMoldId")?.closest(".field");
    const otherField = $("allocationOtherResourceField");
    const conflictField = $("allocationConflictFields");
    const moldSelect = $("allocationMoldId");
    const otherName = $("allocationResourceName");
    if (!kind || !moldField || !otherField || !conflictField) return;
    const isMold = kind === "mold";
    moldField.hidden = !isMold;
    if (moldSelect) moldSelect.required = isMold;
    otherField.hidden = isMold;
    if (otherName) otherName.required = !isMold;
    conflictField.hidden = isMold;
  }

  // Eventos da tabela e do modal: encaminham cada ação para seu método de domínio.
  // Ações de linha: editar, preparar, alocar ou arquivar o registro escolhido.
  async function handleTableClick(event) {
    const button = event.target.closest("[data-ops-action]");
    if (!button) {
      if (handleProductionStation(event)) return;
      // Número do pedido ou linha da lista: abre a página do pedido.
      const target = event.target.closest("[data-order-open]");
      if (target && !event.target.closest("input, select, textarea, a")) openOrderPage(target.dataset.orderOpen, target.dataset.orderTab);
      return;
    }
    const { opsAction: action, id } = button.dataset;
    const data = state.data;
    if (action === "new-preparation") return openPreparationForm(null);
    if (action === "new-allocation") return openAllocationForm();
    if (action === "view-3d") {
      const piece = data.pieceTypes.find((item) => item.id === id);
      if (!piece) return;
      return openPiece3dModal(piece, { title: pieceDisplayName(piece), subtitle: pieceDimensionDetail(piece), returnFocus: button });
    }
    if (action === "edit") {
      if (state.tab === "works") return openWorkForm(data.works.find((item) => item.id === id));
      if (state.tab === "orders" || state.tab === "engineering") return openOrderForm(data.orders.find((item) => item.id === id));
      if (state.tab === "pieces") {
        if (!ensureStage4()) return;
        return openPieceForm(data.pieceTypes.find((item) => item.id === id));
      }
      if (state.tab === "positions") return openPositionForm(data.positions.find((item) => item.id === id));
      if (state.tab === "molds" && !ensureStage4()) return;
      return openMoldForm(data.molds.find((item) => item.id === id));
    }
    if (action === "edit-project") {
      if (!ensureFabio2()) return;
      return openProjectForm(data.engineeringProjects.find((item) => item.id === id));
    }
    if (action === "new-project") {
      // Cria o projeto já com o pedido da página selecionado.
      if (!ensureFabio2()) return;
      openProjectForm();
      const select = $("projectOrderId");
      if (select) { select.value = id; select.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
    if (action === "edit-position") return openPositionForm(data.positions.find((item) => item.id === id));
    if (action === "open-order-labels") {
      navigate("etiquetas", { detail: { orderId: id, data: state.data } });
      return;
    }
    if (action === "reopen-production-step") {
      const owner = (data.productionUnits || []).find((unit) => unit.steps?.some((step) => step.id === id));
      const order = data.orders.find((entry) => entry.id === owner?.order_id);
      const correction = owner && productionReversal(owner, data.productionUnits || [], order);
      if (!correction || correction.step.id !== id || correction.blockedReason) {
        showStatus(correction?.blockedReason || "Atualize a produção antes de corrigir esta etapa.", true);
        return;
      }
      const shared = correction.step.step_kind === "preparacao";
      openModal("Desfazer conclusão", `${stepLabel(correction.step.step_kind)} · Pedido ${order?.order_number || ""} · ${owner.piece_name || "Peça"}`,
        `<p class="operations-help">${shared
          ? `A preparação voltará a ficar pendente. As concretagens iniciadas automaticamente voltarão à espera em ${correction.affectedUnitCount} peça(s) do grupo.`
          : "A etapa voltará ao estado anterior à confirmação. Se a peça ou o pedido estiverem concluídos, serão reabertos."} As etiquetas ficam indisponíveis para nova impressão até o pedido ser concluído novamente. O histórico de impressões será preservado.</p>
        <div class="ops-form-grid">${inputField("correctionResponsible", "Responsável", "", "text", { required: true })}
        <div class="field full"><label for="correctionReason">Motivo da correção</label><textarea class="input" id="correctionReason" name="correctionReason" required maxlength="1000" rows="3"></textarea></div></div>`,
        "reopen-production-step", correction.step);
      $("correctionResponsible").maxLength = 120;
      $("operationsForm").dataset.expectedEndAt = correction.step.actual_end_at;
      $("operationsModalSave").textContent = "Confirmar correção";
      return;
    }
    if (action === "complete-production-step") {
      if (button.disabled || !confirm("Confirmar a conclusão desta etapa de produção?")) return;
      // Bloqueia o duplo clique enquanto a conclusão está em andamento.
      button.disabled = true;
      try {
        const response = await operationsRepository.completeProductionStep({ stepId: id });
        toast(response?.production?.orderStatus === "concluido" ? "Pedido concluído. Etiquetas geradas." : response?.production?.unitStatus === "pronta" ? "Peça pronta." : "Etapa concluída.");
        await refreshData(true);
        window.dispatchEvent(new CustomEvent("prelux:operations:changed", { detail: { kind: "production", id } }));
        if (response?.production?.orderStatus === "concluido") {
          navigate("etiquetas", { detail: { orderId: response.production.orderId, data: state.data } });
        }
      } catch (error) {
        button.disabled = false;
        showStatus(error.message || "Não foi possível concluir a etapa.", true);
      }
      return;
    }
    if (action === "withdraw-unit") {
      const unit = (data.productionUnits || []).find((item) => item.id === id);
      const order = data.orders.find((item) => item.id === unit?.order_id);
      const orderItem = order?.items.find((item) => item.id === unit?.order_item_id);
      if (!unit || !orderItem || !["planned", "in_progress"].includes(unit.status)) return;
      const project = (data.engineeringProjects || []).find((item) => item.order_id === unit.order_id);
      const sections = (project?.sections || []).filter((section) =>
        (section.items || []).some((item) => item.order_item_id === unit.order_item_id && item.quantity > 0));
      let sectionId = sections[0]?.id || null;
      if (orderItem.quantity > 1 && sections.length > 1) {
        const options = sections.map((section, index) => `${index + 1}. ${section.section_name}`).join("\n");
        const selected = prompt(`Em qual seção do projeto a quantidade deve diminuir?\n${options}`, "1");
        if (selected === null) return;
        const index = Number(selected) - 1;
        if (!Number.isInteger(index) || index < 0 || index >= sections.length) {
          showStatus("Selecione o número de uma seção válida.", true);
          return;
        }
        sectionId = sections[index].id;
      }
      const piece = unit.piece_name || "Peça";
      const effect = orderItem.quantity === 1
        ? "Este é o último exemplar. O item também será retirado do pedido; seus dados e etapas ficarão na auditoria."
        : `A quantidade do item diminuirá de ${orderItem.quantity} para ${orderItem.quantity - 1}. As etapas já realizadas continuarão registradas para rastreabilidade.`;
      const message = `Apagar ${piece} · unidade ${unit.unit_sequence} do pedido ${order.order_number || "sem número"}?\n\n${effect}`;
      if (!confirm(message)) return;
      button.disabled = true;
      try {
        const response = await operationsRepository.withdrawProductionUnit({ unitId: id, sectionId });
        await refreshData(true);
        window.dispatchEvent(new CustomEvent("prelux:operations:changed", { detail: { kind: "production", id, action: "withdraw" } }));
        toast(response?.planning?.warning || (response?.withdrawal?.orderStatus === "concluido"
          ? "Unidade retirada. Pedido concluído e etiquetas geradas."
          : "Unidade retirada do pedido."));
      } catch (error) {
        button.disabled = false;
        showStatus(error.message || "Não foi possível apagar a unidade.", true);
      }
      return;
    }
    if (action === "reset-position-form") {
      const position = data.positions.find((item) => item.id === id);
      if (!position || !confirm(`Desmontar a forma montada em ${position.code}?`)) return;
      try {
        const response = await operationsRepository.resetPositionForm({ code: position.code });
        toast(response?.planning?.warning || `Forma de ${position.code} desmontada.`);
        await refreshData(true);
      } catch (error) { showStatus(error.message || "Não foi possível desmontar a forma.", true); }
      return;
    }
    if (action === "prepare") return openPreparationForm(data.molds.find((item) => item.id === id));
    if (action === "allocate") return openAllocationForm(data.molds.find((item) => item.id === id));
    if (action === "edit-preparation") return openPreparationForm(null, data.preparations.find((item) => item.id === id));
    if (action === "edit-allocation") return openAllocationForm(null, data.allocations.find((item) => item.id === id));
    if (action === "cancel-allocation") {
      const allocation = data.allocations.find((item) => item.id === id);
      if (!allocation || !confirm("Cancelar esta alocação de recurso?")) return;
      try {
        await operationsRepository.saveResourceAllocation({
          id: allocation.id,
          resourceKind: allocation.resource_kind,
          moldId: allocation.mold_id,
          resourceName: allocation.resource_name,
          orderItemId: allocation.order_item_id,
          startDate: allocation.start_date,
          endDate: allocation.end_date,
          status: "cancelled",
          conflictReason: allocation.conflict_reason,
          conflictResponsible: allocation.conflict_responsible,
          observations: allocation.observations,
        });
        toast("Alocação cancelada.");
        await refreshData(true);
      } catch (error) { showStatus(error.message || "Não foi possível cancelar a alocação.", true); }
      return;
    }
    if (action === "delete-record") {
      const target = state.tab === "orders"
        ? { kind: "order", record: data.orders.find((item) => item.id === id), label: "pedido", name: (item) => item.order_number, detail: "Itens, produção e etiquetas sairão das telas. Uma cópia do histórico ficará na auditoria, e as posições já usadas continuarão consideradas no planejamento." }
        : state.tab === "pieces"
          ? { kind: "piece_type", record: data.pieceTypes.find((item) => item.id === id), label: "peça do catálogo", name: (item) => pieceDisplayName(item), detail: "As associações com formas também serão apagadas." }
          : state.tab === "molds"
            ? { kind: "mold", record: data.molds.find((item) => item.id === id), label: "forma", name: (item) => item.code, detail: "As associações com peças também serão apagadas." }
            : null;
      if (!target?.record) return;
      const name = target.name(target.record) || target.record.name || id;
      const protection = target.kind === "order"
        ? "A operação é definitiva nas telas do sistema. O histórico será preservado na auditoria."
        : "Registros com histórico de produção ou uso serão protegidos.";
      if (!confirm(`Apagar definitivamente ${target.label} ${name}?\n\n${target.detail}\n\n${protection}`)) return;
      button.disabled = true;
      try {
        const response = await operationsRepository.deleteOperationRecord(target.kind, id);
        // Pedido apagado dentro da própria página: volta para a lista.
        if (target.kind === "order" && state.orderId === id) closeOrderPage();
        await refreshData(true);
        window.dispatchEvent(new CustomEvent("prelux:operations:changed", { detail: { kind: target.kind, id, action: "delete" } }));
        const successMessage = target.kind === "order" ? "Pedido apagado."
          : target.kind === "mold" ? "Forma apagada." : "Peça do catálogo apagada.";
        toast(response?.planning?.warning || successMessage);
      } catch (error) {
        button.disabled = false;
        showStatus(error.message || `Não foi possível apagar ${target.label}.`, true);
      }
      return;
    }
    if (action === "archive") {
      const labels = { works: "obra", pieces: "tipo de peça", molds: "molde" };
      if (!confirm(`Arquivar este ${labels[state.tab] || "cadastro"}?`)) return;
      const kind = state.tab === "works" ? "work" : state.tab === "pieces" ? "piece_type" : "mold";
      try {
        await operationsRepository.archiveOperationRecord(kind, id);
        toast("Cadastro arquivado.");
        await refreshData(true);
      } catch (error) { showStatus(error.message || "Não foi possível arquivar o cadastro.", true); }
    }
  }

  function formValue(form, name) {
    const value = new FormData(form).get(name);
    return value == null ? "" : String(value).trim();
  }

  function showModalError(message) {
    const element = $("operationsModalStatus");
    element.textContent = message;
    element.classList.add("show");
    element.classList.remove("success");
  }

  function showModalSuccess(message) {
    const element = $("operationsModalStatus");
    element.textContent = message;
    element.classList.add("show", "success");
    element.classList.remove("error");
  }

  function registrationClientName(form) {
    const mode = formValue(form, "registrationWorkMode");
    return mode === "obra_existente" ? selectedRegistrationWork()?.client_name || ""
      : formValue(form, mode === "sem_obra" ? "registrationManualClient" : "registrationClient");
  }

  function renderRegistrationItems() {
    const rows = JSON.parse($("operationsForm").dataset.registrationSavedItems || "[]");
    const target = $("registrationSavedItemsList");
    if (!target) return;
    target.innerHTML = rows.length
      ? rows.map((item, index) => `<article class="ops-registration-item"><div><strong>${escapeHtml(item.name)}</strong><span>${escapeHtml(item.kindLabel)} · ${item.quantity} un. · ${escapeHtml(item.dimensions)}</span></div><span>${escapeHtml(item.planningLabel)}</span></article>`).join("")
      : "<p>Nenhum item incluído ainda.</p>";
  }

  function renderRegistrationDeadline(planning = {}) {
    const summary = $("registrationDeadlineSummary");
    if (!summary) return;
    if (planning.estimatedDueDate) {
      const quantity = Number(planning.requestedUnitCount || planning.totalRequestedQuantity || 0);
      const duration = formatProductionDuration(planning.totalProductionMinutes);
      summary.textContent = `${planning.simulatedOnly ? "Previsão calculada" : "Prazo calculado pelo sistema"}: ${dateBR(planning.estimatedDueDate)} · ${quantity} ${quantity === 1 ? "peça" : "peças"} · ${duration} de concretagem acumulada. A data também considera capacidade, preparação, cura e acabamento.${planning.simulatedOnly ? " Orçamento simulado, sem reserva de capacidade." : ""}`;
      return;
    }
    summary.textContent = planning.warning
      ? `Prazo ainda sem data: ${planning.warning}`
      : "Prazo ainda sem data. O sistema precisa conseguir programar todas as unidades para calcular a conclusão.";
  }

  async function saveRegistrationItem() {
    const form = $("operationsForm");
    const button = $("registrationSaveItem");
    if (!form.dataset.orderId || !button || button.disabled) return;
    const requiredValues = ["registrationPieceKind"];
    const missing = requiredValues.some((id) => !String($(id)?.value || "").trim());
    const requiredNumbers = ["registrationQuantity", "registrationDimensionX", "registrationDimensionY", "registrationDimensionZ"];
    const invalid = requiredNumbers.map((id) => $(id)).filter((field) => !field?.disabled).find((field) => !field?.checkValidity() || !Number.isFinite(Number(field.value)) || Number(field.value) <= 0);
    if (missing) {
      showModalError("Selecione o tipo da peça.");
      return;
    }
    if (invalid) { invalid.reportValidity(); return; }
    if (!Number.isInteger(Number($("registrationQuantity").value))) {
      showModalError("A quantidade precisa ser um número inteiro maior que zero.");
      $("registrationQuantity").focus();
      return;
    }
    const kind = $("registrationPieceKind").value;
    const x = Number($("registrationDimensionX").value);
    const y = Number($("registrationDimensionY").value);
    const z = Number($("registrationDimensionZ").value);
    const savedItems = JSON.parse(form.dataset.registrationSavedItems || "[]");
    button.disabled = true;
    button.textContent = "Salvando item…";
    try {
      const response = await operationsRepository.addOrderPieceItem({
        orderId: form.dataset.orderId,
        pieceName: formValue(form, "registrationPieceName"),
        pieceKind: kind,
        ...(kind === "calha" ? {channelGeometry: readChannelGeometry("registration")} : {}),
        quantity: Number(formValue(form, "registrationQuantity")),
        dimensionXcm: x,
        dimensionYcm: y,
        dimensionZcm: z,
        pieceObservations: formValue(form, "registrationPieceObservations"),
        itemObservations: formValue(form, "registrationItemObservations"),
        sequence: savedItems.length + 1,
      });
      renderRegistrationDeadline(response?.planning || {});
      const positions = response?.planning?.positionCodes || response?.registration?.positionCodes || [];
      const pieceName = response?.pieceName || pieceDisplayName({ piece_kind: kind, dimensionXcm: x, dimensionYcm: y, dimensionZcm: z });
      const typeLabels = { braco: "Braço", pilar: "Pilar", viga: "Viga", placa: "Placa", calha: "Calha" };
      savedItems.push({
        name: pieceName,
        kindLabel: typeLabels[kind],
        quantity: Number(formValue(form, "registrationQuantity")),
        dimensions: `${formatNumber(x, 3)} × ${formatNumber(y, 3)} × ${formatNumber(z, 3)} cm`,
        planningLabel: response?.planning?.simulatedOnly
          ? "Orçamento · sem reserva; simule no Planejamento"
          : response?.planning?.waitingForPosition
          ? "Aguardando capacidade"
          : "Planejamento atualizado",
      });
      form.dataset.registrationSavedItems = JSON.stringify(savedItems);
      renderRegistrationItems();
      showModalSuccess(`Peça ${pieceName} salva no pedido.`);
      for (const id of ["registrationPieceName", "registrationDimensionX", "registrationDimensionY", "registrationDimensionZ", "registrationPieceObservations", "registrationItemObservations"]) {
        const field = $(id);
        if (field) field.value = "";
      }
      $("registrationQuantity").value = "1";
      updateRegistrationMetrics({ preview: false });
      updateRegistrationPositionHint();
      updateRegistrationPieceName({ preview: false });
      refreshPiecePreview("registration", { empty: true });
      $("registrationPieceName").focus();
      await refreshData(true);
    } catch (error) {
      showModalError(error.message || "Não foi possível salvar o item.");
      $("operationsModalStatus").classList.add("error");
    } finally {
      button.disabled = false;
      button.textContent = "Salvar item no pedido";
    }
  }

  // A gravação escolhe a ação adequada e atualiza os dados após sucesso.
  async function submitForm(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const kind = form.dataset.kind;
    if (kind !== "registration" && !form.reportValidity()) return;
    const id = form.dataset.recordId || "";
    const save = $("operationsModalSave");
    if (save.disabled) return;
    if (kind === "reopen-production-step") {
      save.disabled = true;
      save.textContent = "Corrigindo…";
      try {
        const response = await operationsRepository.reopenProductionStep({
          stepId: id, expectedEndAt: form.dataset.expectedEndAt,
          responsible: formValue(form, "correctionResponsible"), reason: formValue(form, "correctionReason"),
        });
        closeModal();
        toast(`Conclusão desfeita. ${response?.production?.affectedUnitCount || 1} peça(s) atualizada(s).`);
        await refreshData(true);
        window.dispatchEvent(new CustomEvent("prelux:operations:changed", { detail: { kind: "production", id } }));
      } catch (error) {
        $("operationsModalStatus").textContent = error.message || "Não foi possível desfazer a conclusão.";
        $("operationsModalStatus").classList.add("show");
      } finally {
        save.disabled = false;
        save.textContent = "Confirmar correção";
      }
      return;
    }
    let savedNotice = "Cadastro salvo.";
    save.disabled = true;
    save.textContent = "Salvando…";
    try {
      if (kind === "registration") {
        const step = form.dataset.registrationStep || "1";
        const activeStep = $("operationsModalBody").querySelector(`[data-registration-step="${step}"]`);
        if (step === "1") {
          const invalid = [...(activeStep?.querySelectorAll("input,select,textarea") || [])].find((field) => !field.disabled && !field.checkValidity());
          if (invalid) {
            invalid.reportValidity();
            save.disabled = false;
            save.textContent = "Salvar pedido e continuar";
            return;
          }
          const workMode = formValue(form, "registrationWorkMode");
          const startDate = formValue(form, "registrationStartDate");
          const linkedToWork = workMode === "nova_obra";
          const existingWork = workMode === "obra_existente" ? selectedRegistrationWork() : null;
          if (workMode === "obra_existente" && !existingWork) throw new Error("Selecione uma obra cadastrada.");
          const response = await operationsRepository.createOrderHeader({
            clientName: registrationClientName(form),
            startDate,
            requestedDueDate: null,
            orderObservations: formValue(form, "registrationOrderObservations"),
            workId: existingWork?.id || null,
            work: linkedToWork ? {
              name: formValue(form, "registrationWorkName"),
              responsibleName: formValue(form, "registrationResponsible"),
              address: formValue(form, "registrationAddress"),
              clientName: registrationClientName(form),
              startDate,
              requestedDueDate: null,
            } : null,
          });
          const header = response?.order || response?.registration || response;
          form.dataset.orderId = String(header?.orderId || header?.id || "");
          form.dataset.orderNumber = String(header?.orderNumber || header?.order_number || "");
          if (!form.dataset.orderId) throw new Error("O pedido foi recebido, mas o banco não retornou o identificador para incluir itens.");
          $("registrationSavedOrderLabel").textContent = `Pedido ${form.dataset.orderNumber} salvo${header?.workNumber ? ` · Obra ${header.workNumber}` : ""}`;
          form.dataset.registrationStep = "2";
          $("operationsModalBody").querySelector('[data-registration-step="1"]').hidden = true;
          $("operationsModalBody").querySelector('[data-registration-step="2"]').hidden = false;
          $("operationsModalTitle").textContent = `Pedido ${form.dataset.orderNumber} · Itens`;
          for (const field of $("operationsModalBody").querySelector('[data-registration-step="2"]').querySelectorAll("input,select,textarea")) field.required = false;
          save.disabled = false;
          save.textContent = "Concluir por agora";
          updateRegistrationMoldFields();
          updateRegistrationMetrics({ preview: false });
          $("registrationPieceName").focus();
          return;
        }
        const count = JSON.parse(form.dataset.registrationSavedItems || "[]").length;
        savedNotice = count
          ? `Pedido ${form.dataset.orderNumber} salvo com ${count} ${count === 1 ? "item" : "itens"}.`
          : `Pedido ${form.dataset.orderNumber} salvo sem itens. Você pode adicioná-los depois.`;
      } else if (kind === "work") {
        const response = await operationsRepository.saveWork({
          id,
          name: formValue(form, "name"),
          clientName: formValue(form, "clientName"),
          address: formValue(form, "address"),
          responsibleName: formValue(form, "responsibleName"),
          startDate: formValue(form, "startDate"),
          requestedDueDate: formValue(form, "requestedDueDate"),
          status: formValue(form, "status"),
          observations: formValue(form, "observations"),
        });
        if (response?.planning?.warning) savedNotice = `Obra ${response?.work?.work_number || ""} salva. ${response.planning.warning}`;
        else if (response?.planning?.committed) savedNotice = "Obra salva e pedidos vinculados replanejados.";
        else savedNotice = `Obra ${response?.work?.work_number || ""} salva.`;
      } else if (kind === "order") {
        const workId = formValue(form, "orderWorkId");
        const clientName = formValue(form, "clientName");
        if (!workId && !clientName) throw new Error("Informe o cliente ou vincule o pedido a uma obra.");
        const work = workId ? state.data.works.find((item) => item.id === workId) : null;
        if (workId && !work?.start_date) throw new Error("Cadastre a data de início da obra antes de vincular este pedido.");
        let updatedWorkClient = false;
        const startDate = work?.start_date || formValue(form, "startDate");
        const items = [...form.querySelectorAll(".ops-item-row")].map((row) => ({
          itemKey: row.querySelector("[data-item-key]").value,
          pieceTypeId: row.querySelector("[data-item-piece]").value,
          quantity: Number(row.querySelector("[data-item-quantity]").value),
          observations: row.querySelector("[data-item-observations]").value.trim(),
        }));
        if (items.some((item) => !item.pieceTypeId || !Number.isInteger(item.quantity) || item.quantity < 1)) throw new Error("Confira o tipo e a quantidade de cada item do pedido.");
        if (new Set(items.map((item) => item.itemKey)).size !== items.length) throw new Error("Cada item do pedido precisa ter uma identificação única.");
        const engineeringProject = (state.data.engineeringProjects || []).find((project) => project.order_id === id);
        let projectSections;
        if (engineeringProject) {
          projectSections = readProjectSections().map((section, index) => ({
            sectionName: section.sectionName,
            sortOrder: index + 1,
            items: section.items.map((item) => ({ itemKey: item.orderItemId, quantity: item.quantity })),
          }));
          if (!projectSections.length || projectSections.some((section) => !section.sectionName || !section.items.length || section.items.some((item) => !item.itemKey || !Number.isInteger(item.quantity) || item.quantity < 1))) {
            throw new Error("Cada seção do projeto precisa ter um nome e ao menos um item com quantidade válida.");
          }
          const sectionNames = projectSections.map((section) => section.sectionName.toLocaleLowerCase());
          if (new Set(sectionNames).size !== sectionNames.length) throw new Error("Use um nome diferente para cada seção.");
          for (const section of projectSections) {
            const itemKeys = section.items.map((item) => item.itemKey);
            if (new Set(itemKeys).size !== itemKeys.length) throw new Error("Cada item deve aparecer uma única vez em cada seção.");
          }
          const assignedByItem = new Map();
          for (const section of projectSections) {
            for (const item of section.items) assignedByItem.set(item.itemKey, (assignedByItem.get(item.itemKey) || 0) + item.quantity);
          }
          const incompleteItems = items.filter((item) => (assignedByItem.get(item.itemKey) || 0) !== item.quantity);
          if (incompleteItems.length) {
            const names = incompleteItems.slice(0, 3).map((item) => {
              const piece = state.data.pieceTypes.find((candidate) => candidate.id === item.pieceTypeId);
              return `${piece ? pieceDisplayName(piece) : "Item"}: ${item.quantity}`;
            }).join(", ");
            throw new Error(`A distribuição das seções precisa fechar exatamente a quantidade do pedido. Confira: ${names}.`);
          }
        }
        if (work && clientName !== String(work.client_name || "").trim()) {
          await operationsRepository.saveWork({
            id: work.id,
            name: work.name,
            clientName,
            address: work.address,
            responsibleName: work.responsible_name,
            startDate: work.start_date,
            requestedDueDate: work.requested_due_date,
            status: work.status,
            observations: work.observations,
          });
          updatedWorkClient = true;
        }
        const response = await operationsRepository.saveOrder({
          id,
          orderNumber: formValue(form, "orderNumber"),
          workId,
          clientName,
          startDate,
          requestedDueDate: formValue(form, "requestedDueDate"),
          status: formValue(form, "status"),
          observations: formValue(form, "observations"),
          items,
          projectSections,
        });
        const savedOrderLabel = engineeringProject ? "Pedido e projeto" : "Pedido";
        if (updatedWorkClient) savedNotice = "Cliente da obra atualizado; os pedidos vinculados foram sincronizados.";
        if (response?.planning?.simulatedOnly) {
          savedNotice = `${updatedWorkClient ? `${savedNotice} ` : ""}${savedOrderLabel} salvo. Orçamento simulado, sem reserva de capacidade.`;
        } else if (response?.planning?.warning) {
          savedNotice = `${updatedWorkClient ? `${savedNotice} ` : ""}${savedOrderLabel} ${engineeringProject ? "salvos" : "salvo"}. ${response.planning.warning}`;
        } else if (response?.planning?.removedFromPlan) {
          savedNotice = `${updatedWorkClient ? `${savedNotice} ` : ""}${savedOrderLabel} ${engineeringProject ? "atualizados" : "atualizado"} e fila de produção recalculada.`;
        } else if (response?.planning?.committed) {
          savedNotice = `${updatedWorkClient ? `${savedNotice} ` : ""}${savedOrderLabel} ${engineeringProject ? "salvos" : "salvo"} e ${engineeringProject ? "incluídos" : "incluído"} automaticamente no planejamento.`;
        }
        if (response?.planning?.estimatedDueDate) {
          savedNotice += ` Prazo estimado pelo sistema: ${dateBR(response.planning.estimatedDueDate)}.`;
        } else if (Number(response?.planning?.totalRequestedQuantity) > 0) {
          savedNotice += " O prazo ainda depende de uma programação para todas as unidades.";
        }
      } else if (kind === "project") {
        if (!ensureFabio2()) throw new Error("O projeto de engenharia aguarda a Etapa 5.");
        const sections = readProjectSections().map((section, index) => ({
          ...section,
          sortOrder: index + 1,
        }));
        if (!sections.length || sections.some((section) => !section.sectionName || !section.items.length || section.items.some((item) => !item.orderItemId || !Number.isInteger(item.quantity) || item.quantity < 1))) {
          throw new Error("Cada seção precisa de um nome e ao menos um item com quantidade válida.");
        }
        const normalizedNames = sections.map((section) => section.sectionName.toLocaleLowerCase());
        if (new Set(normalizedNames).size !== normalizedNames.length) throw new Error("Use um nome diferente para cada seção.");
        const projectOrder = state.data.orders.find((order) => order.id === formValue(form, "projectOrderId"));
        const assignedByItem = new Map();
        for (const section of sections) {
          const sectionItemIds = section.items.map((item) => item.orderItemId);
          if (new Set(sectionItemIds).size !== sectionItemIds.length) {
            throw new Error("Cada item deve aparecer uma única vez em cada seção.");
          }
          for (const item of section.items) {
            assignedByItem.set(item.orderItemId, (assignedByItem.get(item.orderItemId) || 0) + item.quantity);
          }
        }
        const incompleteItems = (projectOrder?.items || []).filter((item) =>
          (assignedByItem.get(item.id) || 0) !== Number(item.quantity)
        );
        if (incompleteItems.length) {
          const itemNames = incompleteItems.slice(0, 3).map((item) => `${item.piece_name}: ${item.quantity}`).join(", ");
          throw new Error(`A distribuição precisa fechar exatamente a quantidade pedida. Confira: ${itemNames}.`);
        }
        await operationsRepository.saveEngineeringProject({
          orderId: formValue(form, "projectOrderId"),
          sections,
        });
        savedNotice = "Projeto e divisão dos itens salvos.";
      } else if (kind === "piece") {
        const pieceKind = formValue(form, "pieceKind");
        const pieceRecord = {
          id,
          name: formValue(form, "name"),
          ...(pieceKind === "calha" ? {channelGeometry:readChannelGeometry("piece")} : {}),
          dimensionXcm: formValue(form, "dimensionXcm"),
          dimensionYcm: formValue(form, "dimensionYcm"),
          dimensionZcm: formValue(form, "dimensionZcm"),
          observations: formValue(form, "observations"),
        };
        const pieceDisplay = pieceDisplayName({ piece_kind: pieceKind, dimensionXcm: pieceRecord.dimensionXcm, dimensionYcm: pieceRecord.dimensionYcm, dimensionZcm: pieceRecord.dimensionZcm });
        const response = pieceKind === "placa"
          ? await operationsRepository.savePlateType(pieceRecord)
          : await operationsRepository.savePieceType({
          ...pieceRecord,
          pieceKind,
          moldCatalogs: formValue(form, "pieceKind") === "braco"
            ? { braco: formValue(form, "pieceMoldBraco") }
            : { leito: formValue(form, "pieceMoldLeito"), lateral: formValue(form, "pieceMoldLateral") },
        });
        if (response?.planning?.warning) savedNotice = `Peça ${pieceDisplay} salva. ${response.planning.warning}`;
        else if (response?.planning?.committed) savedNotice = `Peça ${pieceDisplay} salva e planejamento recalculado.`;
        else savedNotice = `Peça ${pieceDisplay} salva.`;
      } else if (kind === "mold") {
        if (!id && $("moldFormKind")?.value === "calha") {
          const response=await operationsRepository.saveChannelMold({channelGeometry:readChannelGeometry("mold")});
          savedNotice=response?.planning?.warning || "Forma própria de calha cadastrada; compatibilidades atualizadas.";
        } else await operationsRepository.saveMold({
          id,
          catalogCode: formValue(form, "catalogCode"),
          cycleMinutesPerUnit: formValue(form, "cycleMinutesPerUnit"),
          status: formValue(form, "status"),
          observations: formValue(form, "observations"),
        });
      } else if (kind === "position") {
        const response = await operationsRepository.saveMoldPosition({
          code: formValue(form, "positionCode"),
          status: formValue(form, "status"),
          useKind: formValue(form, "positionUseKind"),
          notes: formValue(form, "positionNotes"),
        });
        if (response?.planning?.warning) savedNotice = `Posição salva. ${response.planning.warning}`;
        else if (response?.planning?.committed) savedNotice = "Posição salva e planejamento recalculado.";
      } else if (kind === "preparation") {
        await operationsRepository.saveMoldPreparation({
          id,
          moldId: formValue(form, "preparationMoldId"),
          startDate: formValue(form, "preparationStartDate"),
          status: formValue(form, "status"),
          checklist: {
            limpeza: form.querySelector('[name="limpeza"]').checked,
            desmoldante: form.querySelector('[name="desmoldante"]').checked,
            montagem: form.querySelector('[name="montagem"]').checked,
          },
          approvedBy: formValue(form, "approvedBy"),
          observations: formValue(form, "observations"),
        });
      } else if (kind === "allocation") {
        const resourceKind = formValue(form, "allocationResourceKind");
        await operationsRepository.saveResourceAllocation({
          id,
          resourceKind,
          moldId: resourceKind === "mold" ? formValue(form, "allocationMoldId") : "",
          resourceName: resourceKind === "other" ? formValue(form, "allocationResourceName") : "",
          orderItemId: formValue(form, "allocationOrderItemId"),
          startDate: formValue(form, "startDate"),
          endDate: formValue(form, "endDate"),
          status: formValue(form, "status"),
          conflictResponsible: formValue(form, "conflictResponsible"),
          conflictReason: formValue(form, "conflictReason"),
          observations: formValue(form, "observations"),
        });
      }
      closeModal();
      toast(savedNotice);
      if (["work", "order", "position", "piece", "project", "registration"].includes(kind)) {
        window.dispatchEvent(new CustomEvent("prelux:operations:changed", { detail: { kind, id } }));
      }
      await refreshData(true);
    } catch (error) {
      showModalError(error.message || "Não foi possível salvar o cadastro.");
      save.disabled = false;
      save.textContent = id ? "Salvar alterações" : "Salvar cadastro";
    }
  }

  // Página do pedido (object page): rota #/pedidos/<id>/<aba>, aberta a partir da lista.
  function orderLink(order, tab = "") {
    return `<button class="link-btn" type="button" data-order-open="${escapeHtml(order.id)}"${tab ? ` data-order-tab="${tab}"` : ""}>${escapeHtml(order.order_number || "Sem número")}</button>`;
  }

  function parseOrderRoute(hash = location.hash) {
    const match = /^#\/pedidos\/([^/?#]+)(?:\/([^/?#]+))?/.exec(hash || "");
    if (!match) return null;
    let id = match[1];
    try { id = decodeURIComponent(id); } catch { /* mantém o texto original */ }
    return { id, tab: orderTabs.some(([key]) => key === match[2]) ? match[2] : "itens" };
  }

  function orderHash(id, tab) {
    return `#/pedidos/${encodeURIComponent(id)}${tab && tab !== "itens" && orderTabs.some(([key]) => key === tab) ? `/${tab}` : ""}`;
  }

  function announceOrder(label) {
    window.dispatchEvent(new CustomEvent("prelux:header:order", { detail: { label } }));
  }

  function applyRouteFromHash() {
    const route = parseOrderRoute();
    state.orderId = route?.id || null;
    state.orderTab = route?.tab || "itens";
    if (!route) announceOrder(null);
    renderTabs();
    renderTable();
  }

  function openOrderPage(id, tab = "itens") {
    if (!id) return;
    if (state.tab !== "orders" || state.cadastroOpen || $("operationsView").hidden) {
      navigate("pedidos", { detail: { orderId: id, orderTab: tab } });
      return;
    }
    const hash = orderHash(id, tab);
    if (location.hash !== hash) history.pushState(null, "", hash);
    window.scrollTo({ top: 0 });
    applyRouteFromHash();
  }

  function closeOrderPage() {
    if (parseOrderRoute()) history.pushState(null, "", location.pathname + location.search);
    $("orderPage").innerHTML = "";
    state.orderId = null;
    state.orderTab = "itens";
    announceOrder(null);
    renderTabs();
    renderTable();
  }

  function setOrderTab(tab, { focus = false } = {}) {
    if (!state.orderId || !orderTabs.some(([key]) => key === tab)) return;
    state.orderTab = tab;
    // Trocar de aba não cria entrada no histórico: Voltar retorna à lista.
    history.replaceState(null, "", orderHash(state.orderId, tab));
    renderOrderPage();
    if (focus) $(`orderTab-${tab}`)?.focus();
  }

  function orderUnits(order) {
    return (state.data.productionUnits || []).filter((unit) => unit.order_id === order.id && unit.status !== "cancelled");
  }

  function itemVolumeM3(item) {
    const piece = (state.data.pieceTypes || []).find((candidate) => candidate.id === item.piece_type_id) || item;
    let cm3 = null;
    try { cm3 = calculatedVolumeCm3(piece); } catch { cm3 = null; }
    if (cm3 == null && piece !== item) { try { cm3 = calculatedVolumeCm3(item); } catch { cm3 = null; } }
    return Number.isFinite(cm3) && cm3 != null ? (cm3 / 1_000_000) * Number(item.quantity || 0) : null;
  }

  function orderVolume(order) {
    const volumes = order.items.map(itemVolumeM3);
    const known = volumes.filter((value) => value != null);
    return { total: known.reduce((sum, value) => sum + value, 0), known: known.length, partial: known.length < volumes.length };
  }

  // Botão "Ver 3D" de um item do pedido: só aparece se o tipo existe no catálogo e tem medidas.
  function orderItemView3dButton(item) {
    const piece = (state.data.pieceTypes || []).find((candidate) => candidate.id === item.piece_type_id);
    return piece && pieceSection(piece) ? actionButton("view-3d", piece.id, "Ver 3D") : "";
  }

  function engineeringItemsHtml(order) {
    const compatibility = "Preparação compartilhada por tipo e seção · concretagem, cura e acabamento por unidade";
    return order.items.map((item) =>
      `<div><strong>${escapeHtml(pieceSummary(item))}</strong> × ${Number(item.quantity)} ${orderItemView3dButton(item)}<span class="muted">${escapeHtml(compatibility)}</span></div>`
    ).join("") || "<span class=muted>Pedido sem itens cadastrados.</span>";
  }

  function orderItemsPanel(order) {
    const rows = order.items.map((item) => {
      const volume = itemVolumeM3(item);
      return `<tr><td><strong>${escapeHtml(pieceDisplayName(item))}</strong></td><td>${escapeHtml(pieceDimensionDetail(item) || "—")}</td><td>${Number(item.quantity)}</td><td>${volume == null ? "—" : `${formatNumber(volume, 3)} m³`}</td><td><div class="row-actions">${orderItemView3dButton(item)}</div></td></tr>`;
    }).join("");
    return `<div class="operations-list-head"><div><h3>Itens do pedido</h3><p>Peças, dimensões e quantidades pedidas.</p></div></div>
      <div class="table-wrap"><table class="operations-table"><thead><tr><th>Peça</th><th>Dimensões</th><th>Quantidade</th><th>Volume</th><th>Ações</th></tr></thead><tbody>${rows || `<tr><td colspan="5" class="empty">Pedido sem itens cadastrados.</td></tr>`}</tbody></table></div>`;
  }

  function orderEngineeringPanel(order) {
    const allocated = order.hasResourceAllocation;
    return `<div class="operations-list-head"><div><h3>Análise de engenharia</h3><p>Itens, medidas e tempos recebidos. O planejamento usa os parâmetros técnicos e a capacidade do calendário.</p></div>${allocated ? "" : `<div class="row-actions">${actionButton("edit", order.id, "Editar pedido")}</div>`}</div>
      <div class="order-panel-body">${engineeringItemsHtml(order)}<p class="muted">${order.items.length ? `${order.items.length} tipo(s) de peça revisado(s)` : "Aguardando itens"}</p></div>`;
  }

  function orderProjectPanel(order) {
    if (!state.supportsFabio2) {
      return `<div class="calendar-placeholder"><div><strong>Projetos de engenharia aguardam a Etapa 5</strong><p>A migração 009 habilita a divisão dos itens de cada pedido em seções do projeto.</p></div></div>`;
    }
    const project = (state.data.engineeringProjects || []).find((item) => item.order_id === order.id);
    if (!project) {
      const canCreate = !["concluido", "entregue", "cancelado"].includes(order.status);
      return `<div class="operations-list-head"><div><h3>Projeto de engenharia</h3><p>Este pedido ainda não tem projeto. Divida os itens em seções para organizar a fabricação.</p></div>${canCreate ? `<div class="row-actions">${actionButton("new-project", order.id, "Criar projeto")}</div>` : ""}</div>`;
    }
    const sections = (project.sections || []).map((section) => {
      const items = (section.items || []).map((entry) => {
        const item = order.items.find((candidate) => candidate.id === entry.order_item_id);
        return `<tr><td>${escapeHtml(item ? pieceDisplayName(item) : "Item removido")}</td><td>${escapeHtml(item ? pieceDimensionDetail(item) || "—" : "—")}</td><td>${Number(entry.quantity)}</td></tr>`;
      }).join("");
      return `<section class="order-section"><h4>${escapeHtml(section.section_name || "Seção")}</h4><div class="table-wrap"><table class="operations-table"><thead><tr><th>Peça</th><th>Dimensões</th><th>Quantidade</th></tr></thead><tbody>${items || `<tr><td colspan="3" class="empty">Seção sem itens.</td></tr>`}</tbody></table></div></section>`;
    }).join("");
    return `<div class="operations-list-head"><div><h3>Projeto de engenharia</h3><p>${(project.sections || []).length} seção(ões) com os itens distribuídos.</p></div><div class="row-actions">${actionButton("edit-project", project.id, "Abrir projeto")}</div></div>${sections}`;
  }

  function orderProductionPanel(order) {
    const orders = new Map(state.data.orders.map((item) => [item.id, item]));
    const units = orderUnits(order);
    const view = state.productionView;
    const head = `<div class="operations-list-head"><div><h3>Produção do pedido</h3><p>${view === "board" ? "Cada cartão mostra a próxima etapa da peça e um botão para concluí-la." : view === "line" ? LINE_VIEW_HELP : "Conclua cada etapa da unidade. Apagar uma unidade reduz a quantidade do pedido."}</p></div>
      <div class="segmented" role="group" aria-label="Visão da produção"><button type="button" data-production-view="board" aria-pressed="${view === "board"}">Quadro</button><button type="button" data-production-view="list" aria-pressed="${view === "list"}">Lista</button><button type="button" data-production-view="line" aria-pressed="${view === "line"}">Linha</button></div></div>`;
    return head + productionBodyHtml(orders, units);
  }

  function localDateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function orderPlanningPanel(order, units) {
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
    const time = (value) => new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
    const dayHtml = [...days.keys()].sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b))).map((key) => {
      const rows = [...days.get(key).entries()].sort(([a], [b]) => phaseOrder.indexOf(a) - phaseOrder.indexOf(b)).map(([kind, phase]) => {
        const starts = phase.steps.map((step) => step.planned_start_at).filter(Boolean).sort();
        const ends = phase.steps.map((step) => step.planned_end_at || step.planned_start_at).filter(Boolean).sort();
        const endDate = ends.length ? ends[ends.length - 1] : "";
        const period = starts.length
          ? `${time(starts[0])} – ${endDate ? (localDateKey(endDate) !== key ? `${new Date(endDate).toLocaleDateString("pt-BR")} ` : "") + time(endDate) : "—"}`
          : "Sem horário planejado";
        const counts = new Map();
        phase.steps.forEach((step) => counts.set(step.status, (counts.get(step.status) || 0) + 1));
        const overall = phase.steps.every((step) => step.status === "done") ? "done" : phase.steps.some((step) => step.status === "in_progress") ? "in_progress" : "planned";
        const breakdown = [...counts.entries()].map(([status, count]) => `${count} ${statusLabel(status).toLocaleLowerCase("pt-BR")}`).join(" · ");
        return `<tr><td>${escapeHtml(stepLabel(kind))}</td><td>${phase.units.size}</td><td>${escapeHtml(period)}</td><td>${badge(overall)}<span class="muted">${escapeHtml(breakdown)}</span></td></tr>`;
      }).join("");
      return `<section class="order-section"><h4>${key ? dateBR(key) : "Sem data planejada"}</h4><div class="table-wrap"><table class="operations-table"><thead><tr><th>Etapa</th><th>Unidades</th><th>Horário</th><th>Situação</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
    }).join("");
    return `<div class="operations-list-head"><div><h3>Etapas planejadas</h3><p>Etapas das unidades deste pedido, agrupadas por data.</p></div><button class="btn" type="button" data-order-planning>Ver no calendário</button></div>
      ${dayHtml || `<p class="order-empty">Nenhuma etapa planejada. Confirme o pedido no Planejamento para gerar as etapas.</p>`}`;
  }

  function renderOrderPage() {
    const host = $("orderPage");
    if (!host) return;
    const activeId = host.contains(document.activeElement) ? document.activeElement.id : "";
    if (!state.data) {
      host.innerHTML = `<p class="operations-help">Carregando pedido…</p>`;
      announceOrder("Pedido");
      return;
    }
    const order = state.data.orders.find((item) => item.id === state.orderId);
    if (!order) {
      host.innerHTML = `<section class="card order-missing"><h2>Pedido não encontrado</h2><p>Ele pode ter sido apagado ou o endereço está incorreto.</p><button class="btn primary" type="button" data-order-back>Voltar para Pedidos</button></section>`;
      announceOrder("Pedido não encontrado");
      return;
    }
    const number = order.order_number || "Sem número";
    announceOrder(number);
    const units = orderUnits(order);
    const ready = units.filter((unit) => unit.status === "pronta").length;
    const totalQuantity = order.items.reduce((total, item) => total + Number(item.quantity || 0), 0);
    const volume = orderVolume(order);
    const hasLabels = (state.data.productionLabels || []).some((label) => label.order_id === order.id);
    const subtitle = [order.client_name, order.work_name].filter(Boolean).join(" · ") || "Sem cliente ou obra";
    const progress = units.length
      ? `<span>${ready} de ${units.length} unidades prontas</span><progress value="${ready}" max="${units.length}" aria-label="Unidades prontas"></progress>`
      : `<span>Sem unidades programadas</span>`;
    const fact = (label, value) => `<div class="order-fact"><dt>${label}</dt><dd>${value}</dd></div>`;
    const tabs = orderTabs.map(([key, label]) =>
      `<button type="button" role="tab" id="orderTab-${key}" aria-controls="orderPanel" aria-selected="${key === state.orderTab}" tabindex="${key === state.orderTab ? 0 : -1}" data-order-page-tab="${key}">${label}</button>`
    ).join("");
    const panels = {
      itens: () => orderItemsPanel(order),
      engenharia: () => orderEngineeringPanel(order),
      projeto: () => orderProjectPanel(order),
      producao: () => orderProductionPanel(order),
      planejamento: () => orderPlanningPanel(order, units),
    };
    host.innerHTML = `
      <section class="card order-head">
        <div class="order-head-main">
          <div class="order-head-id">
            <span class="order-head-number">${escapeHtml(number)}</span>
            <h2>${escapeHtml(subtitle)}</h2>
            ${badge(order.status)}
          </div>
          <div class="order-head-actions">
            ${order.hasResourceAllocation ? '<span class="ops-badge warn" title="Os itens são preservados para manter o histórico das alocações.">Alocação registrada</span>' : actionButton("edit", order.id, "Editar pedido")}
            ${hasLabels ? actionButton("open-order-labels", order.id, "Etiquetas") : ""}
            ${actionButton("delete-record", order.id, "Apagar")}
          </div>
        </div>
        <dl class="order-facts">
          ${fact("Início", dateBR(order.start_date))}
          ${fact("Prazo", dateBR(order.requested_due_date))}
          ${fact("Peças", `${totalQuantity} unidade(s)`)}
          ${fact("Tipos de peça", String(order.items.length))}
          ${fact("Volume total", volume.known ? `${formatNumber(volume.total, 3)} m³${volume.partial ? " (parcial)" : ""}` : "—")}
          ${fact("Produção", progress)}
        </dl>
      </section>
      <section class="card order-body">
        <div class="order-tabs" role="tablist" aria-label="Seções do pedido">${tabs}</div>
        <div class="order-panel" id="orderPanel" role="tabpanel" aria-labelledby="orderTab-${state.orderTab}" tabindex="0">${panels[state.orderTab]()}</div>
      </section>`;
    installScrollStrips();
    refreshScrollStrips(host);
    if (activeId) $(activeId)?.focus({ preventScroll: true });
  }

  function handleOrderPageClick(event) {
    const tab = event.target.closest("[data-order-page-tab]");
    if (tab) return setOrderTab(tab.dataset.orderPageTab);
    if (event.target.closest("[data-order-back]")) return closeOrderPage();
    if (event.target.closest("[data-order-planning]")) return navigate("planejamento");
    const view = event.target.closest("[data-production-view]");
    if (view) {
      state.productionView = view.dataset.productionView;
      return renderOrderPage();
    }
    return handleTableClick(event);
  }

  // Abas com setas, Home e End; o foco acompanha a aba selecionada.
  function handleOrderTabKeydown(event) {
    const current = event.target.closest("[role=tab][data-order-page-tab]");
    if (!current) return;
    const keys = orderTabs.map(([key]) => key);
    const index = keys.indexOf(current.dataset.orderPageTab);
    let next = index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (index + 1) % keys.length;
    else if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (index - 1 + keys.length) % keys.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = keys.length - 1;
    else return;
    event.preventDefault();
    setOrderTab(keys[next], { focus: true });
  }

  // Inicialização e atualização: busca o conjunto de dados pelo repositório.
  // Atualiza o estado local da aba a partir do backend, sem alterar o banco
  // durante a inicialização do módulo.
  async function refreshData(silent = false) {
    if (state.refreshPromise) {
      state.refreshPending = true;
      return state.refreshPromise;
    }
    state.refreshPromise = (async () => {
      do {
        state.refreshPending = false;
        await refreshDataNow(silent);
      } while (state.refreshPending);
    })().finally(() => { state.refreshPromise = null; });
    return state.refreshPromise;
  }

  async function refreshDataNow(silent = false) {
    state.loading = true;
    if (!silent) showStatus("Atualizando cadastros…");
    try {
      const response = await operationsRepository.getOperationsData();
      state.data = response;
      state.supportsStage4 = Number(response?.schemaVersion || 0) >= 4 &&
        Array.isArray(response?.moldCatalog) && Array.isArray(response?.positions);
      state.supportsFabio2 = response?.fabio2Available === true && Number(response?.schemaVersion || 0) >= 5;
      renderMetrics();
      state.query = $("operationsSearch")?.value || state.query;
      // Não substituir o formulário aberto nem interromper a digitação durante a sincronização.
      if ($("operationsModal").hidden) renderTable(state.query);
      showStatus(state.supportsStage4
        ? state.supportsFabio2
          ? "Pedidos, cadastro e projetos de engenharia conectados ao banco PRELUX."
          : "Pedidos e cadastro conectados. Projetos e peças do catálogo estão disponíveis no banco PRELUX."
        : "Obras e pedidos conectados. O cadastro de peças, formas e posições aguarda a migração 007 e a Edge Function da Etapa 4.");
    } catch (error) {
      const rawMessage = error.message || "Não foi possível carregar os cadastros.";
      const message = /posi[cç][aã]o|cat[aá]logo fixo|moldes das pe[cç]as/i.test(rawMessage)
        ? `O banco ainda precisa da migração 007 da Etapa 4. ${rawMessage}`
        : rawMessage;
      showStatus(message, true);
      if (!state.data) $("operationsTable").innerHTML = `<div class="calendar-placeholder"><div><strong>Cadastros indisponíveis</strong><p>${escapeHtml(message)}</p></div></div>`;
    } finally {
      state.loading = false;
    }
  }

  shell();
  window.addEventListener("prelux:operations:open", (event) => {
    const detail = event.detail || {};
    const stage = detail.stage;
    // Na primeira abertura (recarregar com o endereço) a rota do pedido é mantida.
    const keepRoute = state.bootRoute || detail.keepRoute;
    state.bootRoute = false;
    if (stage === "cadastros") {
      state.tab = cadastroTabs.some(([key]) => key === state.tab) ? state.tab : "works";
      state.cadastroOpen = true;
      state.orderId = null;
      state.query = "";
      renderTabs();
      renderTable();
    } else if (flowStages.some(([key]) => key === stage)) {
      state.tab = stage;
      state.cadastroOpen = false;
      state.query = "";
      if (stage === "orders") {
        if (detail.orderId) {
          const hash = orderHash(detail.orderId, detail.orderTab);
          if (location.hash !== hash) history.pushState(null, "", hash);
        } else if (!keepRoute && parseOrderRoute()) {
          history.pushState(null, "", location.pathname + location.search);
        }
        const route = parseOrderRoute();
        state.orderId = route?.id || null;
        state.orderTab = route?.tab || "itens";
      } else {
        state.orderId = null;
      }
      renderTabs();
      renderTable();
    }
    refreshData();
  });
  // Voltar/avançar do navegador entre a lista e a página do pedido.
  window.addEventListener("hashchange", () => {
    const inOrders = !$("operationsView").hidden && state.tab === "orders" && !state.cadastroOpen;
    if (!inOrders) {
      if (parseOrderRoute()) navigate("pedidos", { detail: { keepRoute: true } });
      return;
    }
    applyRouteFromHash();
  });
  const isOperationsViewActive = () =>
    !$("operationsView").hidden && document.visibilityState === "visible";
  const canAutoRefreshOperations = () =>
    isOperationsViewActive() && $("operationsModal").hidden && document.activeElement?.id !== "operationsSearch";
  const refreshOperationsOnResume = () => {
    if (!canAutoRefreshOperations() || Date.now() - state.lastResumeRefreshAt < 5_000) return;
    state.lastResumeRefreshAt = Date.now();
    refreshData(true);
  };
  window.setInterval(() => {
    if (!canAutoRefreshOperations()) return;
    refreshData(true);
  }, 30_000);
  window.addEventListener("focus", refreshOperationsOnResume);
  document.addEventListener("visibilitychange", refreshOperationsOnResume);
  window.addEventListener("prelux:labels:select", () => navigate("etiquetas"));
}
