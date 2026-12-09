// Export a table to a new Google Sheet in the person's Drive (docs/google.md).
import { googleApi } from "./connection";
import { ensureRootFolder, moveIntoFolder } from "./drive";

export const MAX_CELLS = 300_000;

/** RFC 4180 CSV -> rows. Handles quotes, "" escapes, CRLF and a leading BOM. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
      continue;
    }
    if (c === '"' && cell === "") quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** A sheet title Google accepts. */
export function sheetTitle(raw: unknown): string {
  const t = typeof raw === "string" ? raw.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120) : "";
  return t || "DF CRM export";
}

export async function createSheet(
  access: { token: string; connectionId: string; driveFolderId: string | null },
  title: string,
  rows: string[][],
  saveFolderId: (id: string) => Promise<void>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ id: string; url: string }> {
  const created = await googleApi<{ spreadsheetId: string; spreadsheetUrl: string; sheets: { properties: { sheetId: number } }[] }>(
    access.token,
    "https://sheets.googleapis.com/v4/spreadsheets",
    {
      method: "POST",
      body: JSON.stringify({
        properties: { title },
        sheets: [{ properties: { title: "Data", gridProperties: { frozenRowCount: 1 } } }],
      }),
    },
    fetchImpl,
  );
  const id = created.spreadsheetId;
  if (rows.length) {
    // RAW: values are stored as typed text, so a cell like "=HYPERLINK(...)" is never run as a formula.
    await googleApi(
      access.token,
      `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/Data!A1?valueInputOption=RAW`,
      { method: "PUT", body: JSON.stringify({ values: rows }) },
      fetchImpl,
    );
    const sheetId = created.sheets?.[0]?.properties?.sheetId ?? 0;
    const cols = Math.max(...rows.slice(0, 50).map((r) => r.length), 1);
    await googleApi(
      access.token,
      `https://sheets.googleapis.com/v4/spreadsheets/${id}:batchUpdate`,
      {
        method: "POST",
        body: JSON.stringify({
          requests: [
            { repeatCell: { range: { sheetId, startRowIndex: 0, endRowIndex: 1 }, cell: { userEnteredFormat: { textFormat: { bold: true } } }, fields: "userEnteredFormat.textFormat.bold" } },
            { autoResizeDimensions: { dimensions: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: Math.min(cols, 26) } } },
          ],
        }),
      },
      fetchImpl,
    ).catch(() => undefined); // formatting is optional
  }
  // Keep exports together in the "DF CRM" folder (best effort).
  try {
    const folder = await ensureRootFolder(access, saveFolderId, fetchImpl);
    await moveIntoFolder(access.token, id, folder, fetchImpl);
  } catch {
    /* the sheet still exists in My Drive */
  }
  return { id, url: created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${id}/edit` };
}
