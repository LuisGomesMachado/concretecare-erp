function dumpZonas() {
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const zonasSheet = ss.getSheetByName("DB-Zonas_Obra");
  const data = zonasSheet.getDataRange().getValues();
  let res = [];
  for(let i=data.length - 1; i>=data.length - 20; i--) {
     if (data[i]) {
         res.push(data[i][0] + " | " + data[i][2] + " | " + data[i][10]);
     }
  }
  // Let's write it to a temporary cell in the config sheet to bypass the execution log NOT_FOUND error!
  const cfg = ss.getSheetByName("Config");
  if(cfg) {
      cfg.getRange(1, 20).setValue(JSON.stringify(res, null, 2));
  }
}
function readCfg() {
  const ss = SpreadsheetApp.openById("186aSmL9bWFh7QPR4Xm5yJkvtdzJ6aTwIX7uRHhLDj7E");
  const cfg = ss.getSheetByName("Config");
  if(cfg) {
     const data = cfg.getRange(1, 20).getValue();
     MailApp.sendEmail("luisgomesmachado@gmail.com", "Zonas UUID Debug", data);
  }
}
// finish push
// force push
// force sync
// force update sync 2
// force push 3
// force push
// force push 4
// force push 5
// force final push
