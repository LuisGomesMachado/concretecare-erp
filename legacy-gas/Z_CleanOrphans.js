function cleanOrphanedCards() {
  const ssPipeline = SpreadsheetApp.openById("1RbftbVmRwKrdFTKULPPnalWZKymPhmuJxSS5y43m7f0");
  const pipeSheet = ssPipeline.getSheetByName("Pipeline");
  const data = pipeSheet.getDataRange().getValues();
  
  const targetPcs = [
    "PC-25211", "PC-25192", "PC-25180", "PC-25174", 
    "PC-25213", "PC-26321", "PC-25157", "PC-25195"
  ];
  
  let count = 0;
  for (let i = 1; i < data.length; i++) {
    let pcBase = String(data[i][4]).split(" - ")[0].trim();
    if (targetPcs.includes(pcBase)) {
      pipeSheet.getRange(i + 1, 9).setValue("Concluída");
      count++;
    }
  }
  return "Limpos " + count + " cartões orfãos.";
}
