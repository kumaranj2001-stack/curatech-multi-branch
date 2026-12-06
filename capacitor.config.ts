const vercelUrl = process.env.CURATECH_APP_URL || "https://cura-tech-multi-branch.vercel.app";
const vercelHost = new URL(vercelUrl).host;

const config = {
  appId: "com.curatech.pharmacy",
  appName: "CuraTech Pharmacy",
  webDir: "dist",
  server: {
    androidScheme: "https",
    allowNavigation: [
      vercelHost,
      "*.vercel.app",
      "*.googleapis.com",
      "*.firebaseio.com",
      "*.firebasestorage.app",
      "wa.me",
    ],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
    adjustMarginsForEdgeToEdge: "auto",
  },
};

export default config;
