/*
 * Faixas que rolam para os lados: o menu em telas estreitas e o quadro de
 * Produzir quando as seis colunas não cabem. Estrutura:
 *
 *   .scroll-strip                       invólucro; recebe can-scroll-prev/next
 *     .scroll-strip-arrow[data-scroll-step="-1" | "1"]   setas, em qualquer nível
 *     .scroll-strip-track               a parte que rola (filho direto)
 *
 * O CSS esmaece a borda que ainda tem conteúdo escondido e a seta daquele lado
 * aparece. As setas servem a mouse e toque; pelo teclado não fazem falta, porque
 * o foco já rola a faixa. Os eventos são delegados ao document, então uma faixa
 * desenhada de novo por innerHTML só precisa de refreshScrollStrips().
 */

const prefersSmoothScroll = () => !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const scrollBehavior = () => (prefersSmoothScroll() ? "smooth" : "auto");

const ARROW_PATHS = { "-1": "m15 6-6 6 6 6", 1: "m9 6 6 6-6 6" };

// Marcação das duas setas, para faixas montadas em JavaScript.
export function scrollStripArrowsHtml() {
  return ["-1", "1"].map((step) => `<button class="scroll-strip-arrow ${step === "-1" ? "is-prev" : "is-next"}" type="button" data-scroll-step="${step}" tabindex="-1" aria-hidden="true" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ARROW_PATHS[step]}"/></svg></button>`).join("");
}

function trackOf(strip) {
  return strip?.querySelector(":scope > .scroll-strip-track") || null;
}

export function updateScrollStrip(strip) {
  const track = trackOf(strip);
  if (!track) return;
  const hiddenWidth = track.scrollWidth - track.clientWidth;
  const canPrev = hiddenWidth > 1 && track.scrollLeft > 1;
  const canNext = hiddenWidth > 1 && track.scrollLeft < hiddenWidth - 1;
  strip.classList.toggle("can-scroll-prev", canPrev);
  strip.classList.toggle("can-scroll-next", canNext);
  strip.querySelectorAll(".scroll-strip-arrow").forEach((arrow) => {
    arrow.hidden = Number(arrow.dataset.scrollStep) < 0 ? !canPrev : !canNext;
  });
}

export function refreshScrollStrips(root = document) {
  root.querySelectorAll(".scroll-strip").forEach(updateScrollStrip);
}

// Traz um item da faixa (a aba aberta, por exemplo) para o centro dela.
export function revealInScrollStrip(element, { animate = true } = {}) {
  const track = element?.closest(".scroll-strip-track");
  if (!track || track.scrollWidth - track.clientWidth <= 1) return;
  const trackBox = track.getBoundingClientRect();
  const box = element.getBoundingClientRect();
  const left = track.scrollLeft + (box.left - trackBox.left) - (trackBox.width - box.width) / 2;
  track.scrollTo({ left: Math.max(0, left), behavior: animate ? scrollBehavior() : "auto" });
}

let installed = false;

export function installScrollStrips() {
  if (installed) return;
  installed = true;
  document.addEventListener("click", (event) => {
    const arrow = event.target.closest?.(".scroll-strip-arrow");
    const track = trackOf(arrow?.closest(".scroll-strip"));
    if (!track) return;
    track.scrollBy({ left: Number(arrow.dataset.scrollStep) * track.clientWidth * 0.7, behavior: scrollBehavior() });
  });
  // "scroll" não sobe pelo DOM, mas o document o recebe na fase de captura.
  document.addEventListener("scroll", (event) => {
    const track = event.target;
    if (track instanceof Element && track.classList.contains("scroll-strip-track")) updateScrollStrip(track.parentElement);
  }, { capture: true, passive: true });
  window.addEventListener("resize", () => refreshScrollStrips());
  // A largura das abas muda quando a fonte termina de carregar.
  document.fonts?.ready?.then(() => refreshScrollStrips());
}
