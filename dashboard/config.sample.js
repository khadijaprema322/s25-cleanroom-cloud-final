// Copy this file to config.js and fill in your own values.
// config.js is listed in .gitignore: NEVER commit it (it contains a key).
//
// FUNCTION_APP_URL  Function App > Overview > Default domain, with https:// in front.
//                   No trailing slash and no /api at the end.
// API_KEY           The "default (Host key)" of the Function App. It works for every function
//                   (readings and stats). In Cloud Shell:
//                     az functionapp keys list -g <resource-group> -n <function-app> --query functionKeys.default -o tsv
//                   Do NOT use the _master key.
window.SENSECLOUD_CONFIG = {
  FUNCTION_APP_URL: "https://YOUR-APP.azurewebsites.net",
  API_KEY: "PASTE-THE-DEFAULT-HOST-KEY-HERE"
};
