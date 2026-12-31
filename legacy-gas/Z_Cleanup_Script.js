function fixPlaneadoStatus() {
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const data = obrasSheet.getDataRange().getValues();
  let count = 0;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][20]).trim() === "Planeado") {
      obrasSheet.getRange(i + 1, 21).setValue("Adjudicadas");
      count++;
    }
  }
  return count;
}
