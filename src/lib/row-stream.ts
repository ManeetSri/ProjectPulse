import { columnsOf, toCsv } from "./csv";

type Row = Record<string, unknown>;

/**
 * Writes rows page by page as CSV or a JSON array, so a large download never has to fit in one
 * response body (hosting platforms cap buffered responses) or in memory.
 */
export function rowStream(first: Row[], next: (from: number) => Promise<Row[]>, format: "csv" | "json", limit: number, pageSize: number) {
  const columns = columnsOf(first);
  const encoder = new TextEncoder();
  let page = first, sent = 0, started = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const write = (text: string) => controller.enqueue(encoder.encode(text));
      if (!started) {
        started = true;
        write(format === "json" ? "[" : `${columns.join(",")}\r\n`);
      }
      const rows = page.slice(0, limit - sent);
      if (rows.length) {
        write(format === "json"
          ? `${sent ? "," : ""}\n${rows.map((r) => JSON.stringify(r)).join(",\n")}`
          : toCsv(rows, columns).slice(columns.join(",").length + 2));
        sent += rows.length;
      }
      if (sent >= limit || page.length < pageSize) {
        if (format === "json") write("\n]\n");
        return controller.close();
      }
      page = await next(sent);
    },
  });
}
