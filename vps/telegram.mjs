import { buildConnector, fetch as proxyFetch, Socks5ProxyAgent } from "undici";

// The Worker and unconfigured VPS keep using the scheduler's normal fetch.
// Never install a process-wide dispatcher or route other requests via this proxy.
export function telegramTransport(value) {
  const raw = value?.trim();
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    if (url.protocol !== "socks5h:" || !url.hostname || !Number(url.port) ||
        (url.pathname && url.pathname !== "/") || /[?#\s]/.test(raw) ||
        Boolean(url.username) !== Boolean(url.password)) throw Error();
    for (const part of [url.username, url.password]) {
      if (Buffer.byteLength(decodeURIComponent(part)) > 255) throw Error();
    }

    // Undici calls this mode socks5: and sends the target hostname as ATYP 3.
    // Only the proxy endpoint is resolved on this host.
    url.protocol = "socks5:";
    const dial = buildConnector({timeout: 10000});
    const dispatcher = new Socks5ProxyAgent(url, {
      connect(options, callback) {
        const hostname = options.hostname.replace(/^\[(.*)\]$/, "$1");
        const socket = dial({...options, hostname}, callback);
        // Also release a proxy that connects but stalls during SOCKS/TLS negotiation.
        socket.setTimeout(11000, () => socket.destroy());
        return socket;
      },
    });
    return {
      send: (target, init) => proxyFetch(target, {...init, dispatcher, redirect: "error"}),
      close: () => dispatcher.destroy(),
    };
  } catch {
    // URL parser errors can contain the complete input, including credentials.
    throw Error("Invalid TELEGRAM_PROXY. Expected socks5h://[user:password@]host:port");
  }
}
