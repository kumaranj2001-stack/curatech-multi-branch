const { contextBridge } = require("electron");
const config = require("./config.json");

contextBridge.exposeInMainWorld("curatechDesktop", {
  isDesktop: true,
  runtime: "electron",
  platform: process.platform,
  vercelUrl: process.env.CURATECH_APP_URL || config.vercelUrl,
  version: process.env.npm_package_version || "1.0.0",
});
