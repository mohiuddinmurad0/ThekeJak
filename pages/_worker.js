export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return env.THEKEJAK.fetch(request);

    const appRoute = /^\/(?:create|checkout|orders|admin)(?:\/|$)/.test(url.pathname);
    if (appRoute && (request.method === 'GET' || request.method === 'HEAD')) {
      return env.ASSETS.fetch(new Request(new URL('/', url), request));
    }
    return env.ASSETS.fetch(request);
  },
};
