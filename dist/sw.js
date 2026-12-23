// Versão do shell do app; avance sempre que mudar HTML, CSS ou JavaScript.
const CACHE_NAME = "prelux-emissor-etiquetas-v83";
const APP_SHELL = [
  "./",
  "./index.html",
  "./catalogo-3d.html",
  "./css/prelux.css?v=15",
  "./css/planning-print.css?v=2",
  "./js/main.js?v=34",
  "./js/core/api.js",
  "./js/core/sync-status.js",
  "./js/core/dates.js",
  "./js/core/html.js",
  "./js/core/toast.js",
  "./js/core/navigation.js",
  "./js/core/theme.js",
  "./js/core/scroll-strip.js",
  "./js/domain/mold-compatibility.js",
  "./js/domain/channel-metrics.js",
  "./js/domain/production-progress.js",
  "./js/domain/label-identity.js",
  "./js/repositories/operations-repository.js",
  "./js/repositories/planning-repository.js",
  "./js/features/labels/index.js",
  "./js/features/planning/index.js",
  "./js/features/planning/gantt.js",
  "./js/features/planning/capacity.js",
  "./js/features/planning/data.js",
  "./js/features/planning/print-report.js?v=3",
  "./js/features/planning/scenario-calendar.js",
  "./js/features/operations/index.js",
  "./js/features/operations/presentation.js",
  "./js/features/operations/production-insights.js",
  "./js/features/operations/order-planning.js",
  "./js/features/operations/delay-adjustments.js",
  "./js/features/visual3d/section.js",
  "./js/features/visual3d/scene-math.js",
  "./js/features/visual3d/iso-svg.js",
  "./js/features/visual3d/piece-viewer.js",
  "./js/features/visual3d/production-line.js",
  "./js/features/visual3d/brand-background.js",
  "./js/features/visual3d/catalog-3d.js",
  "./vendor/three/three.module.js",
  "./vendor/three/three.core.js",
  "./vendor/three/addons/controls/OrbitControls.js",
  "./assets/prelux-logo-shapes.json",
  "./manifest.webmanifest?v=4",
  "./assets/logo-prelux-clara.png",
  "./assets/prelux-fabrica.png",
  "./assets/icone-cadastro-claro.png",
  // Modelos da etiqueta e fundo do PDF: precisam funcionar sem conexão.
  "./assets/PRE_RASTRE_sem_logo.png",
  "./assets/logo-prelux-etiqueta.png",
  "./assets/planning-pdf-background.png",
  "./icons/favicon-32.png?v=4",
  "./icons/favicon-64.png?v=4",
  "./icons/icon-192.png?v=4",
  "./icons/icon-512.png?v=4",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const request = event.request;
  const isNavigation = request.mode === "navigate" || request.destination === "document";
  const isAppCode = request.url.includes("/js/") ||
    request.url.includes("/css/prelux.css") ||
    request.url.includes("/css/planning-print.css") ||
    request.url.includes("/sw.js");

  // Código e navegação usam a versão do servidor quando há conexão. Se ela
  // falhar, o shell previamente armazenado mantém a aplicação disponível.
  if (isNavigation || isAppCode) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => caches.match(request).then((cached) =>
          cached || (isNavigation ? caches.match("./index.html") : Response.error()))),
    );
    return;
  }

  event.respondWith(
    caches.match(request)
      .then((cached) => cached || fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      // Imagem ou outro recurso offline falha como recurso, não vira HTML.
      }).catch(() => Response.error())),
  );
});
