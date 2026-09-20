function generateMasterBackup() {
  // 1. List of Backend (.gs) files to create placeholders for
  const gsFiles = [
    '0_Config.gs', '1_Router.gs', '2_Mod_Financeiro.gs', '3_Mod_Obras.gs', 
    '4_Mod_Armazem.gs', '5_Mod_Engenharia.gs', '6_Mod_Comercial.gs', 
    '7_Mod_System.gs', 'Inventory_Admin.gs', 'Z_Cleanup_Script.gs', 
    'Z_DevTools.gs', 'Z_Migration_Utils.gs', 'Z_Backup.gs'
  ];

  // 2. List of HTML files that Apps Script can read automatically
  const htmlFiles = [
    'CSS_Global', 'Client_Portal', 'Client_Signature', 
    'Index_Transfer', 'JS_Assiduidade', 'JS_CRM', 
    'JS_Core', 'JS_Login', 'JS_Main', 'JS_Mod_Armazem', 
    'JS_Mod_Engenharia', 'JS_Mod_Obras', 'JS_UI', 'TV_Dashboard'
  ];

  let masterContent = "// ==========================================\n";
  masterContent += "// ⚠️ BACKEND FILES (.gs) MUST BE PASTED MANUALLY ⚠️\n";
  masterContent += "// Google Apps Script blocks reading .gs files automatically for security.\n";
  masterContent += "// ==========================================\n\n";

  // 🚀 THE FIX: Inject the placeholders for the .gs files with empty space
  gsFiles.forEach(fileName => {
    masterContent += "//===== " + fileName + " ======\n\n\n\n";
  });

  masterContent += "// ==========================================\n";
  masterContent += "// 🟢 FRONTEND FILES (.html) AUTO-GENERATED BELOW 🟢\n";
  masterContent += "// ==========================================\n\n";

  // 3. Loop through and extract the HTML code
  htmlFiles.forEach(fileName => {
    try {
      let content = HtmlService.createHtmlOutputFromFile(fileName).getContent();
      masterContent += "\n\n// ==========================================\n";
      masterContent += "// FILE: " + fileName + ".html\n";
      masterContent += "// ==========================================\n\n";
      masterContent += content;
    } catch (e) {
      Logger.log("Could not find file: " + fileName);
    }
  });

  // 4. Save to Google Drive
  const dateStr = Utilities.formatDate(new Date(), "Europe/Lisbon", "yyyyMMdd_HHmm");
  const fileName = "CONCRETEcare_ERP_MASTER_" + dateStr + ".txt";
  
  // Creates the file in the root of your Google Drive
  DriveApp.createFile(fileName, masterContent, MimeType.PLAIN_TEXT);
  
  Logger.log("✅ Backup created successfully: " + fileName);
}