function cleanupAzureMapping2() {
  const crmSs = SpreadsheetApp.openById("1p6y-e44T8X78wGIfK7eJqYk4zRlyLqJ9e5Qz4BssF-8");
  const obrasSheet = crmSs.getSheetByName("DB-Obras");
  const data = obrasSheet.getDataRange().getValues();
  
  for (let i = 1; i < data.length; i++) {
    // If it's a recent Azure card or missing status
    let status = String(data[i][20]).trim();
    if (status === "Planeado" || status === "") {
        obrasSheet.getRange(i+1, 21).setValue("Adjudicadas");
    }
  }
}
