// The VPS server sets <base> once per HTML response. Workers use the domain root.
const prefix = typeof document === "undefined" ? "" :
  (document.querySelector("base")?.getAttribute("href") || "/").replace(/\/$/, "");
export const appPath = (path: string) => prefix + path;
