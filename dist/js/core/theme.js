// Tema claro/escuro. O script inline do <head> já define data-theme antes do CSS;
// aqui só sincronizamos o botão, a meta theme-color e salvamos a escolha.
const STORAGE_KEY = "prelux-theme";
const THEME_COLORS = { light: "#06182a", dark: "#040d17" };

export function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function readSaved() {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === "dark" || value === "light" ? value : null;
  } catch {
    return null;
  }
}

function applyTheme(theme, toggle) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
  if (toggle) {
    // O texto do botão diz a ação ("Tema claro" no tema escuro). Por isso não há
    // aria-pressed: "Tema claro, pressionado" seria lido como o tema atual.
    const dark = theme === "dark";
    toggle.title = dark ? "Voltar ao tema claro" : "Alternar para o tema escuro";
    const label = toggle.querySelector(".theme-toggle-label");
    if (label) label.textContent = dark ? "Tema claro" : "Tema escuro";
  }
}

function announce(theme) {
  document.dispatchEvent(new CustomEvent("prelux:themechange", { detail: { theme } }));
}

export function initializeTheme() {
  const toggle = document.getElementById("themeToggle");
  applyTheme(currentTheme(), toggle);

  if (toggle) {
    toggle.addEventListener("click", () => {
      const next = currentTheme() === "dark" ? "light" : "dark";
      applyTheme(next, toggle);
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Sem armazenamento (modo privado): vale só nesta sessão.
      }
      announce(next);
    });
  }

  // Sem escolha salva, acompanha o tema do sistema em tempo real.
  if (!readSaved() && typeof window.matchMedia === "function") {
    const query = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event) => {
      if (readSaved()) return;
      const theme = event.matches ? "dark" : "light";
      if (theme === currentTheme()) return;
      applyTheme(theme, toggle);
      announce(theme);
    };
    if (typeof query.addEventListener === "function") query.addEventListener("change", onChange);
    else if (typeof query.addListener === "function") query.addListener(onChange);
  }
}
