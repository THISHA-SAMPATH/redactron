export function createLocalOnlyFetch(fetchImplementation, allowedOrigin) {
  return (input, init) => {
    let url;
    try {
      const value = typeof input === "string" || input instanceof URL ? input.toString() : input.url;
      url = new URL(value, `${allowedOrigin}/`);
    } catch {
      return Promise.reject(new Error("NETWORK_BLOCKED"));
    }
    if (url.origin !== allowedOrigin) return Promise.reject(new Error("NETWORK_BLOCKED"));
    return fetchImplementation(input, init);
  };
}

export function createAllowlistedArtifactFetch(fetchImplementation, allowedPaths) {
  return (input, init) => {
    let url;
    try {
      const value = typeof input === "string" || input instanceof URL ? input.toString() : input.url;
      url = new URL(value);
    } catch { return Promise.reject(new Error("NETWORK_BLOCKED")); }
    const allowed = url.protocol === "https:" && allowedPaths.some(rule => rule.hostnameSuffix
      ? (url.hostname === rule.hostnameSuffix || url.hostname.endsWith(`.${rule.hostnameSuffix}`))
      : url.origin === rule.origin && url.pathname.startsWith(rule.pathPrefix));
    if (!allowed) return Promise.reject(new Error(`BLOCKED_DOWNLOAD_URL: ${url.host}`));
    return fetchImplementation(input, init);
  };
}

export function installLocalXhrGuard(xhrConstructor, allowedOrigin) {
  const prototype = xhrConstructor?.prototype;
  if (!prototype?.open || prototype.open.__redactronGuarded) return;
  const nativeOpen = prototype.open;
  const guardedOpen = function(method, input, ...rest) {
    let url;
    try { url = new URL(String(input), `${allowedOrigin}/`); } catch { throw new Error("NETWORK_BLOCKED"); }
    if (url.origin !== allowedOrigin && url.protocol !== "data:") throw new Error("NETWORK_BLOCKED");
    return nativeOpen.call(this, method, url.href, ...rest);
  };
  guardedOpen.__redactronGuarded = true;
  prototype.open = guardedOpen;
}

export function blockNetworkChannels(scope, names = ["WebSocket", "EventSource", "WebTransport"]) {
  let installed = true;
  for (const name of names) {
    if (typeof scope?.[name] !== "function") continue;
    try {
      const blocked = class NetworkChannelBlocked { constructor() { throw new Error("NETWORK_BLOCKED"); } };
      Object.defineProperty(scope, name, { configurable: true, writable: true, value: blocked });
      if (scope[name] !== blocked) installed = false;
    } catch { installed = false; }
  }
  return installed;
}
