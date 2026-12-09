import { handleWcRequest, isWcPath } from './wc-proxy.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (isWcPath(url.pathname)) {
      return handleWcRequest(request, url.origin);
    }
    return env.ASSETS.fetch(request);
  }
};
