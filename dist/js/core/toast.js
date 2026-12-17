let timer = null;

/** Exibe uma mensagem breve no toast global, se a área estiver no documento. */
export function toast(message, { duration = 3000, elementId = "toast" } = {}) {
  const element = document.getElementById(elementId);
  if (!element) return;
  element.textContent = String(message ?? "");
  element.classList.add("show");
  clearTimeout(timer);
  timer = window.setTimeout(() => element.classList.remove("show"), duration);
}
