import * as XLSX from 'xlsx';

// Builds and downloads a tiny .xlsx with just a header row (plus optional
// example row(s)) — a template for whichever Import-from-Excel feature sits
// beside the button that calls this, so a user can see the exact columns
// expected before building their real sheet. Pure client-side (same `xlsx`
// package every import modal already reads files with), no backend call.
export function downloadSampleExcelTemplate(fileName, headers, exampleRows = []) {
  const sheet = XLSX.utils.aoa_to_sheet([headers, ...exampleRows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, sheet, 'Sample');
  XLSX.writeFile(wb, fileName);
}
