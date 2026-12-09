import * as XLSX from 'xlsx';

/**
 * Exports structured row objects to a formatted .xlsx file with auto-fitted column widths.
 */
export function exportRowsToExcel(
  rows: Record<string, unknown>[],
  sheetName: string,
  filePrefix: string
): void {
  const worksheet = XLSX.utils.json_to_sheet(rows);

  if (rows.length > 0) {
    const headers = Object.keys(rows[0]);
    worksheet['!cols'] = headers.map((header) => {
      const maxCellLen = rows.reduce((max, row) => {
        const val = row[header] === null || row[header] === undefined ? '' : String(row[header]);
        return Math.max(max, val.length);
      }, header.length);
      return { wch: Math.min(Math.max(maxCellLen + 3, 12), 45) };
    });
  }

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));

  const dateStamp = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `${filePrefix}_${dateStamp}.xlsx`);
}
