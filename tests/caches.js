export function installCaches() {
  const store = new Map();
  globalThis.caches = {
    default: {
      async match(request) {
        const hit = store.get(request.url);
        if (!hit) return undefined;
        return new Response(hit.body, { headers: hit.headers });
      },
      async put(request, response) {
        const headers = {};
        response.headers.forEach((value, key) => {
          headers[key] = value;
        });
        store.set(request.url, { body: await response.clone().text(), headers });
      },
    },
  };
  return {
    reset() {
      store.clear();
    },
  };
}
