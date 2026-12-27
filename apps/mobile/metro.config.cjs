const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");
const config = getDefaultConfig(__dirname);
// Mobile dependencies are intentionally isolated from the web workspace. Make
// the one shared source package visible to Metro without duplicating React.
config.watchFolders = [
  ...(config.watchFolders ?? []),
  path.resolve(__dirname, "../../packages/contracts"),
];
module.exports = config;
