import { api } from "./api";

export function csvCell(value: unknown): string {
  let text = String(value ?? "");
  // Excel can execute formula-looking cells even in a quoted CSV field.
  if (typeof value !== "number" && /^[\s\u0000-\u0020\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"', '""') + '"';
}

export async function exportCsv<Row>({
  path, track, fileName, headers, rows, cells,
}: {
  path: string;
  track: string;
  fileName: string;
  headers: string[];
  rows: (page: any) => Row[];
  cells: (row: Row) => unknown[];
}) {
  const lines = ["\uFEFF" + headers.map(csvCell).join(";") + "\r\n"];
  let after = "";
  do {
    const page = await api(path + (path.includes("?") ? "&" : "?") + "after=" + encodeURIComponent(after), undefined, undefined, undefined, track);
    for (const row of rows(page)) lines.push(cells(row).map(csvCell).join(";") + "\r\n");
    after = page.next || "";
  } while (after);
  const objectUrl = URL.createObjectURL(new Blob(lines, { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
}
