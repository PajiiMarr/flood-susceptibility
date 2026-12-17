// Requires: npm install exceljs
export const COUNT_FORMAT = "#,##0";
export const DECIMAL_FORMAT = "0.0000";
export const DATETIME_FORMAT = "mmm d, yyyy hh:mm";

const THIN = { style: "thin", color: { argb: "FFCBD5E1" } };
export const BORDER = { top: THIN, left: THIN, bottom: THIN, right: THIN };

export async function newWorkbook() {
  const { default: ExcelJS } = await import("exceljs");
  return new ExcelJS.Workbook();
}

export function createSheet(workbook, name, widths, orientation) {
  const sheet = workbook.addWorksheet(name, {
    pageSetup: {
      paperSize: 9,
      orientation,
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 },
    },
    headerFooter: { oddFooter: "&LABENIDA&RPage &P of &N" },
  });
  sheet.columns = widths.map((width) => ({ width }));
  return sheet;
}

export function addTitle(sheet, title, subtitle) {
  [title, subtitle].forEach((text, i) => {
    const row = sheet.addRow([text]);
    sheet.mergeCells(row.number, 1, row.number, sheet.columnCount);
    row.getCell(1).font = i === 0 ? { bold: true, size: 16 } : { italic: true };
    row.getCell(1).alignment = { horizontal: "center" };
  });
  sheet.addRow([]);
}

export function styleRow(row, { header = false, bold = false } = {}) {
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.border = BORDER;
    cell.alignment = { vertical: "top", wrapText: true };
    if (bold) cell.font = { bold: true };
    if (header) {
      cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
      cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0F172A" } };
    }
  });
}

export function addHeaderRow(sheet, labels) {
  const header = sheet.addRow(labels);
  styleRow(header, { header: true });
  sheet.pageSetup.printTitlesRow = `${header.number}:${header.number}`;
  return header;
}

export async function downloadWorkbook(workbook, filename) {
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}