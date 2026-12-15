import { createServer } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../src/server/index.ts";

export function publicUrl(raw) {
  const url = new URL(raw);
  if (!(url.protocol === "https:" || (url.protocol === "http:" && ["localhost","127.0.0.1"].includes(url.hostname))) ||
      url.username || url.password || url.search || url.hash ||
      !/^\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]*$/.test(url.pathname))
    throw Error("Invalid APP_URL. Use HTTPS with an optional path.");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

export function limiter() {
  const quota = new Map();
  let next = 0;
  return {async limit({key, delta = 1}) {
    const now = Date.now();
    if (now >= next) {
      for (const [k,v] of quota) if (now >= v.until) quota.delete(k);
      next = now + 60000;
    }
    let entry = quota.get(key);
    if (!entry || entry.until <= now) quota.set(key, entry = {count:0, until:now + 60000});
    entry.count += delta;
    return {success: entry.count <= 240};
  }};
}

const mime = {".js":"text/javascript", ".css":"text/css", ".woff2":"font/woff2",
  ".svg":"image/svg+xml", ".jpg":"image/jpeg", ".png":"image/png", ".webp":"image/webp"};
function assets(prefix, dir) {
  const html = readFileSync(join(dir,"index.html"),"utf8").replace("<head>", '<head><base href="' + prefix + '">');
  const files = new Map();
  for (const item of readdirSync(dir, {recursive:true,withFileTypes:true})) {
    if (!item.isFile() || !mime[extname(item.name)]) continue;
    const file = join(item.parentPath, item.name);
    files.set("/" + relative(dir,file).split(sep).join("/"), readFileSync(file));
  }
  for (const [,path] of html.matchAll(/(?:src|href)="\.(\/[^"]+)"/g))
    if (!files.has(path)) throw Error("Missing asset " + path);
  if (!html.includes("<base ") || !html.includes("./assets/")) throw Error("Use npm run build:vps");
  return {fetch(request) {
    const path = new URL(request.url).pathname;
    if (files.has(path)) return new Response(files.get(path), {headers:{
      "Content-Type": mime[extname(path)],
      "Cache-Control": path.startsWith("/assets/") ? "public,max-age=31536000,immutable" : "no-cache",
    }});
    if (/^\/(?:index\.html|admin\/?|app(?:\/[a-z-]+)?\/?)?$/.test(path))
      return new Response(html, {headers:{"Content-Type":"text/html; charset=utf-8"}});
    return new Response("Not found", {status:404});
  }};
}

export function httpServer(url, env, paused, dir = fileURLToPath(new URL("../dist-vps/", import.meta.url))) {
  const prefix = url.pathname;
  const bindings = {...env, ASSETS:assets(prefix,dir), API_RATE_LIMITER:limiter()};
  return createServer({requestTimeout:30000,headersTimeout:15000}, async (req,res) => {
    const end = (status, msg) => res.writeHead(status, {"Content-Type":"application/json","Cache-Control":"no-store"}).end(JSON.stringify({error:msg}));
    try {
      if (!req.url.startsWith("/") || req.url.includes("\\")) return end(400,"Invalid URL");
      const {pathname,search} = new URL(url.origin + req.url);
      if (pathname === prefix.slice(0,-1)) return res.writeHead(308,{Location:prefix + search}).end();
      if (!pathname.startsWith(prefix)) return end(404,"Not found");
      const path = "/" + pathname.slice(prefix.length);
      if (path.startsWith("//")) return end(404,"Not found");
      if (paused() && path !== "/api/health") return end(503,"Идёт обновление. Попробуйте через минуту.");
      if (!["GET","HEAD","POST"].includes(req.method) || (req.method==="POST" && !path.startsWith("/api/")))
        return end(405,"Method not allowed");
      const headers = new Headers();
      for (const key of ["origin","authorization","content-type","content-length","idempotency-key","x-admin-track"])
        if (req.headers[key] !== undefined) headers.set(key,req.headers[key]);
      let body;
      if (req.method === "POST") {
        const chunks = [];
        let size = 0;
        const max = ["/api/attachments","/api/admin/catalog-image"].includes(path) ? 1048576 : 32768;
        if (+req.headers["content-length"] > max) return end(413,"Запрос слишком большой.");
        for await (const chunk of req) {
          size += chunk.length;
          if (size > max) return end(413,"Запрос слишком большой.");
          chunks.push(chunk);
        }
        body = Buffer.concat(chunks);
      }
      // Public origin comes from APP_URL, never from untrusted forwarded headers.
      const request = new Request(url.origin + path + search, {headers,body,method:req.method === "HEAD" ? "GET" : req.method});
      const response = await worker.fetch(request, bindings);
      const bytes = Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status,{...Object.fromEntries(response.headers),"Content-Length":bytes.length});
      res.end(req.method === "HEAD" ? undefined : bytes);
    } catch (error) {
      console.error("HTTP error", error.name);
      if (!res.headersSent) end(500,"Попробуйте ещё раз.");
      else res.destroy();
    }
  });
}
