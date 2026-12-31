function devToolCheckBMW() {
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const sheet = ss.getSheetByName("DB-Obras");
  const data = sheet.getDataRange().getValues();
  let res = "BMW Status:\\n";
  for(let i=1; i<data.length; i++) {
    if(String(data[i][5]).includes("OBR-25220") || String(data[i][0]).includes("OBR-25220")) {
      res += "Row: " + (i+1) + "\\n";
      res += "Col 18 (S - Data Concl): " + data[i][18] + "\\n";
      res += "Col 19 (T - %): " + data[i][19] + "\\n";
      res += "Col 20 (U - Estado): " + data[i][20] + "\\n";
      res += "Col 21 (V - GPS): " + data[i][21] + "\\n";
    }
  }
  return res;
}
