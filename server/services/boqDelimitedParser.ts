import { normaliseHeader } from "./documentParserService";

const DESCRIPTION_FIELDS = ["description", "itemdescription", "scope", "particulars", "material", "name", "item"];
const MEASUREMENT_FIELDS = [
  "qty", "quantity", "tenderquantity", "rate", "tenderrate", "unitrate", "price",
  "amount", "tenderamount", "total", "value", "unit", "uom", "discipline", "trade",
];

function splitRows(content: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < content.length; index++) {
    const character = content[index];
    if (quoted) {
      if (character !== '"') {
        field += character;
      } else if (content[index + 1] === '"') {
        field += '"';
        index++;
      } else {
        quoted = false;
      }
    } else if (character === '"' && !field.trim()) {
      field = "";
      quoted = true;
    } else if (character === separator || character === "\n") {
      row.push(field.trim());
      field = "";
      if (character === "\n") {
        rows.push(row);
        row = [];
      }
    } else {
      field += character;
    }
  }
  if (quoted) return [];
  if (field || row.length) rows.push([...row, field.trim()]);
  return rows;
}

export function parseDelimitedBoq(text: string): Record<string, string>[] {
  const content = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (const separator of ["\t", "|", ";", ","]) {
    if (!content.includes(separator)) continue;
    const rows = splitRows(content, separator);
    const headerIndex = rows.findIndex((row) => {
      const headings = row.map(normaliseHeader);
      return DESCRIPTION_FIELDS.some((field) => headings.includes(field)) &&
        MEASUREMENT_FIELDS.some((field) => headings.includes(field));
    });
    if (headerIndex < 0) continue;

    const headings = rows[headerIndex].map(normaliseHeader);
    return rows.slice(headerIndex + 1)
      .filter((row) => row.length === headings.length || (separator === "\t" && row.length < headings.length))
      .map((row) => Object.fromEntries(headings.map((heading, index) => [heading, row[index] ?? ""])))
      .filter((row) => DESCRIPTION_FIELDS.some((field) => row[field]) &&
        !DESCRIPTION_FIELDS.some((field) => normaliseHeader(row[field]) === field) &&
        !/^(?:sub\s*total|grand\s+total|total)(?:\s*[:\-].*)?$/i.test(
          DESCRIPTION_FIELDS.map((field) => row[field]).find(Boolean) ?? ""
        ));
  }
  return [];
}
