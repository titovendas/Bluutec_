// Service worker do Força de Vendas.
//
// Objetivo: o app abrir e funcionar mesmo sem internet ou com sinal fraco.
//  - Arquivos do app com nome único (/assets/...): guardados na primeira vez e
//    usados sempre da cópia guardada (o nome muda quando o arquivo muda).
//  - Páginas e dados do app (mesma origem): tenta a internet, mas se demorar
//    demais usa a cópia guardada (sinal fraco não deixa o app travado) e
//    atualiza a cópia em segundo plano.
//  - Chamadas de API de outros endereços (Supabase, BrasilAPI etc.) não são
//    interceptadas. Fotos de produtos (armazenamento de imagens da Supabase)
//    são guardadas à parte, à medida que vão sendo vistas online.

const CACHE_NAME = "fv-shell-v2";
const IMAGE_CACHE_NAME = "fv-images-v1";

// Tempo máximo esperando a internet quando já existe cópia guardada.
const NAVIGATION_TIMEOUT_MS = 4000;
const DATA_TIMEOUT_MS = 6000;

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME && key !== IMAGE_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isProductImage(url) {
  // URLs públicas de imagem do storage da Supabase
  return url.pathname.includes("/storage/v1/object/public/");
}

function isHashedAsset(url) {
  return url.pathname.startsWith("/assets/");
}

async function putIfGood(cache, request, response) {
  // Só guarda respostas completas (200); 206 (parcial) e erros não entram.
  if (response && response.status === 200) {
    try {
      await cache.put(request, response.clone());
    } catch (err) {
      /* sem espaço: segue sem guardar */
    }
  }
}

// Arquivos com nome único: cópia guardada primeiro, internet só se faltar.
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  await putIfGood(cache, request, response);
  return response;
}

// Internet primeiro, com prazo: se demorar (sinal fraco) e houver cópia,
// usa a cópia e deixa a internet atualizar em segundo plano.
async function networkFirstWithTimeout(event, request, timeoutMs) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request, { ignoreSearch: false });

  const network = fetch(request).then(async (response) => {
    await putIfGood(cache, request, response);
    return response;
  });

  if (!cached) {
    try {
      return await network;
    } catch (err) {
      // Abrir uma tela sem internet e sem cópia dessa URL: usa a última
      // cópia da home como "casca" do app, e o roteador assume a partir daí.
      if (request.mode === "navigate") {
        const shell = await cache.match("/");
        if (shell) return shell;
      }
      throw err;
    }
  }

  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs));
  try {
    const winner = await Promise.race([network, timeout]);
    if (winner) return winner;
    // Demorou: entrega a cópia e deixa a internet terminar em segundo plano.
    event.waitUntil(network.catch(() => {}));
    return cached;
  } catch (err) {
    return cached;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;

  const url = new URL(request.url);
  const sameOrigin = url.origin === self.location.origin;
  const productImage = !sameOrigin && isProductImage(url);

  if (!sameOrigin && !productImage) return; // outras chamadas de API: não mexe

  if (productImage) {
    // Fotos de produto: cópia guardada primeiro (elas quase não mudam).
    event.respondWith(
      caches.open(IMAGE_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        const networkResponse = await fetch(request);
        if (networkResponse && networkResponse.ok) {
          cache.put(request, networkResponse.clone());
        }
        return networkResponse;
      })
    );
    return;
  }

  if (isHashedAsset(url)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(
    networkFirstWithTimeout(
      event,
      request,
      request.mode === "navigate" ? NAVIGATION_TIMEOUT_MS : DATA_TIMEOUT_MS
    )
  );
});
