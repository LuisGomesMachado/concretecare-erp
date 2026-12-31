
function debugInspectObras() {
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName("DB-Obras");
  const data = sheet.getDataRange().getValues();
  let results = [];
  for (let i = 0; i < data.length; i++) {
    let rowStr = data[i].map(c => String(c)).join(" | ");
    if (i === 0 || rowStr.includes("26531") || rowStr.includes("26609") || rowStr.toLowerCase().includes("azure")) {
      results.push({
        row: i + 1,
        colA_0: String(data[i][0]),
        colC_2_Cliente: String(data[i][2]),
        colD_3_Projeto: String(data[i][3]),
        colE_4_pcRef: String(data[i][4]),
        colF_5_ObraNo: String(data[i][5]),
        colL_11_Fase: String(data[i][11]),
        colU_20_Estado: String(data[i][20]),
        colV_21_EstadoBack: String(data[i][21])
      });
    }
  }
  Logger.log(JSON.stringify(results, null, 2));
  return JSON.stringify(results, null, 2);
}
