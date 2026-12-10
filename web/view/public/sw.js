// Service worker do Escutify (PWA no iPhone).
// - casca do app (HTML + /assets) para abrir sem rede;
// - músicas baixadas no aparelho: /offline/audio/<id> sai do Cache Storage com Range (206),
//   que o Safari exige para tocar e pular na faixa;
// - API (/api), Subsonic (/rest) e streams vão sempre direto ao servidor.
const SHELL = "escutify-shell-v2";
const AUDIO = "escutify-audio-v1"; // mesmo nome de src/state/offline.ts
const KEEP = [SHELL, AUDIO];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.add("/")).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => !KEEP.includes(k)).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)/.exec(header || "");
  if (!match) return null;
  let start;
  let end;
  if (match[1] === "") {
    start = Math.max(0, size - Number(match[2]));
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  return start <= end && start < size ? [start, end] : "invalid";
}

async function offlineAudio(request) {
  const cached = await caches.match(new URL(request.url).pathname, { cacheName: AUDIO });
  if (!cached) return new Response("Música não está no aparelho", { status: 404 });
  const blob = await cached.blob();
  const headers = { "Content-Type": "audio/mpeg", "Accept-Ranges": "bytes", "Cache-Control": "no-store" };
  const range = parseRange(request.headers.get("range"), blob.size);
  if (range === "invalid") {
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${blob.size}` } });
  }
  if (!range) {
    return new Response(blob, { status: 200, headers: { ...headers, "Content-Length": String(blob.size) } });
  }
  const [start, end] = range;
  return new Response(blob.slice(start, end + 1), {
    status: 206,
    headers: {
      ...headers,
      "Content-Length": String(end - start + 1),
      "Content-Range": `bytes ${start}-${end}/${blob.size}`,
    },
  });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/offline/audio/")) {
    event.respondWith(offlineAudio(request));
    return;
  }

  // arquivos do build têm hash no nome: cache primeiro, rede se faltar
  if (url.pathname.startsWith("/assets/") || /\.(png|json)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(SHELL).then(async (cache) => {
        const hit = await cache.match(request);
        if (hit) return hit;
        const response = await fetch(request);
        if (response.ok) void cache.put(request, response.clone());
        return response;
      }),
    );
    return;
  }

  // telas do app: rede primeiro (build novo aparece na hora); sem rede, a última casca salva
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            void caches.open(SHELL).then((cache) => cache.put("/", copy));
          }
          return response;
        })
        .catch(() => caches.match("/", { cacheName: SHELL }).then((cached) => cached || Response.error())),
    );
  }
});
