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

// An explicit connectivity check for the operator. Do not send messages or
// make container health depend on an external service.
export async function checkTelegram({BOT_TOKEN, BOT_USERNAME, TELEGRAM_PROXY}) {
  const transport = telegramTransport(TELEGRAM_PROXY);
  try {
    const response = await (transport?.send ?? fetch)(
      `https://api.telegram.org/bot${BOT_TOKEN}/getMe`,
      {redirect:"error", signal:AbortSignal.timeout(10000)},
    );
    const result = await response.json();
    if (!response.ok || !result.ok) throw Error();
    if (result.result?.username?.toLowerCase() !== BOT_USERNAME.toLowerCase())
      return {ok:false, message:"Telegram bot does not match BOT_USERNAME"};
    return {ok:true, message:transport ? "Telegram OK (SOCKS5)" : "Telegram OK (direct)"};
  } catch {
    return {ok:false, message:"Telegram check failed. Check connectivity and configuration."};
  } finally {
    await transport?.close();
  }
}
