const { app, BrowserWindow, Tray, Menu, nativeImage, shell, dialog, screen } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { fileURLToPath } = require("node:url");
const appConfig = require("./config.json");

const APP_TITLE = "CuraTech Pharmacy Management System";
const RAW_REMOTE_URL = (process.env.CURATECH_APP_URL || appConfig.vercelUrl || "https://curatech-multi-branch.vercel.app").replace(/\/+$/, "");
const REMOTE_URL = (() => {
  try {
    const u = new URL(RAW_REMOTE_URL);
    if (u.protocol === "https:") return u.toString().replace(/\/+$/, "");
  } catch {
    // Fallback to hardcoded HTTPS portal
  }
  return "https://curatech-multi-branch.vercel.app";
})();
const DEV_URL = (() => {
  const raw = process.env.ELECTRON_DEV_URL;
  if (!raw) return "";
  try {
    const u = new URL(raw);
    if (u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1")) {
      return u.toString();
    }
  } catch {
    // Ignore untrusted or malformed dev URL
  }
  return "";
})();

function resolveAsset(...segments) {
  const appBase = app.isPackaged ? app.getAppPath() : path.join(__dirname, "..");
  return path.join(appBase, ...segments);
}

const LOCAL_DIST_HTML = resolveAsset("dist", "index.html");
const ICON_PATH = resolveAsset("build", process.platform === "win32" ? "icon.ico" : "icon.png");
const PNG_ICON_PATH = resolveAsset("build", "icon.png");
const TRAY_ICON_PATH = path.join(__dirname, "tray.png");

let mainWindow = null;
let tray = null;
let isQuitting = false;
let usingOfflineFallback = false;
let loadWatchdogTimer = null;

// Keep Chromium sandbox enabled unless explicitly opted out for legacy Linux hosts
if (process.platform === "linux" && process.env.ELECTRON_DISABLE_SANDBOX === "1") {
  app.commandLine.appendSwitch("no-sandbox");
}

// Single-instance application lock
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
  process.exit(0);
}

app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  }
});

function getWindowIcon() {
  if (fs.existsSync(ICON_PATH)) return nativeImage.createFromPath(ICON_PATH);
  if (fs.existsSync(PNG_ICON_PATH)) return nativeImage.createFromPath(PNG_ICON_PATH);
  return undefined;
}

function clearWatchdog() {
  if (loadWatchdogTimer) {
    clearTimeout(loadWatchdogTimer);
    loadWatchdogTimer = null;
  }
}

function loadLocalFallback(win) {
  clearWatchdog();
  if (!win || win.isDestroyed()) return;
  if (usingOfflineFallback) return;
  if (fs.existsSync(LOCAL_DIST_HTML)) {
    usingOfflineFallback = true;
    win.loadFile(LOCAL_DIST_HTML).catch(() => {});
  }
}

function isRemoteHostUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const remote = new URL(REMOTE_URL);
    return parsed.origin === remote.origin || parsed.host === remote.host;
  } catch {
    return false;
  }
}

async function isRemotePortalHealthy(urlStr) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(urlStr, {
      method: "GET",
      redirect: "follow",
      signal: controller.signal,
      headers: { Accept: "text/html,*/*;q=0.8" },
    });
    const vercelErr = res.headers.get("x-vercel-error") || "";
    if (!res.ok || res.status >= 400 || /DEPLOYMENT_NOT_FOUND/i.test(vercelErr)) {
      return false;
    }
    const text = await res.text();
    if (/DEPLOYMENT_NOT_FOUND/i.test(text) || !text.includes("root")) {
      return false;
    }
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function loadPrimaryOrFallback(win, forceLocal = false) {
  clearWatchdog();
  if (!win || win.isDestroyed()) return;

  if (DEV_URL) {
    usingOfflineFallback = false;
    win.loadURL(DEV_URL);
    return;
  }

  if (!forceLocal && REMOTE_URL) {
    // Check remote health first so Vercel 404 DEPLOYMENT_NOT_FOUND / outages never flash an error screen
    const healthy = fs.existsSync(LOCAL_DIST_HTML) ? await isRemotePortalHealthy(REMOTE_URL) : true;
    if (!win || win.isDestroyed()) return;
    if (!healthy && fs.existsSync(LOCAL_DIST_HTML)) {
      loadLocalFallback(win);
      return;
    }

    usingOfflineFallback = false;
    // Watchdog: if remote DNS/TLS stalls beyond 8s without completing, fall back cleanly to bundled app
    loadWatchdogTimer = setTimeout(() => {
      if (!usingOfflineFallback && mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isLoadingMainFrame()) {
        loadLocalFallback(mainWindow);
      }
    }, 8000);

    win.loadURL(REMOTE_URL).catch(() => {
      loadLocalFallback(win);
    });
    return;
  }

  loadLocalFallback(win);
}

function isAllowedInternalUrl(targetUrl) {
  try {
    const u = new URL(targetUrl);
    if (u.protocol === "file:") {
      return path.resolve(fileURLToPath(u)) === path.resolve(LOCAL_DIST_HTML);
    }
    const remote = new URL(REMOTE_URL);
    if (u.origin === remote.origin && u.protocol === "https:") return true;
    if (DEV_URL && u.origin === new URL(DEV_URL).origin) return true;
  } catch {
    return false;
  }
  return false;
}

function isAllowedExternalUrl(targetUrl) {
  try {
    const u = new URL(targetUrl);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

function setupApplicationMenu() {
  const isMac = process.platform === "darwin";
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              {
                label: "Quit CuraTech",
                accelerator: "Command+Q",
                click: () => {
                  isQuitting = true;
                  app.quit();
                },
              },
            ],
          },
        ]
      : []),
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { type: "separator" },
        {
          label: "Connect Live Vercel Portal",
          click: () => mainWindow && loadPrimaryOrFallback(mainWindow, false),
        },
        {
          label: "Use Bundled Standalone App",
          click: () => {
            usingOfflineFallback = false;
            mainWindow && loadPrimaryOrFallback(mainWindow, true);
          },
        },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function computeResponsiveBounds() {
  const display = screen.getPrimaryDisplay();
  const workArea = display?.workAreaSize || { width: 1366, height: 840 };
  const desiredWidth = appConfig.window?.width || 1366;
  const desiredHeight = appConfig.window?.height || 840;
  const minWidth = Math.min(appConfig.window?.minWidth || 360, workArea.width);
  const minHeight = Math.min(appConfig.window?.minHeight || 500, workArea.height);
  const width = Math.min(workArea.width, Math.max(minWidth, Math.min(desiredWidth, Math.round(workArea.width * 0.92))));
  const height = Math.min(workArea.height, Math.max(minHeight, Math.min(desiredHeight, Math.round(workArea.height * 0.92))));
  return { width, height, minWidth, minHeight };
}

function createWindow() {
  const bounds = computeResponsiveBounds();

  mainWindow = new BrowserWindow({
    width: bounds.width,
    height: bounds.height,
    minWidth: bounds.minWidth,
    minHeight: bounds.minHeight,
    title: APP_TITLE,
    icon: getWindowIcon(),
    backgroundColor: "#f6f9fc",
    autoHideMenuBar: process.platform !== "darwin",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  const revealWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
    }
  };

  mainWindow.once("ready-to-show", revealWindow);
  // Safety reveal guarantee so slow networks never leave the desktop process invisible
  setTimeout(revealWindow, 2500);

  // Deny browser device/media/location permission prompts inside wrapper shell
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });

  // Intercept HTTP >= 400 (e.g., 404 DEPLOYMENT_NOT_FOUND) on main frame so remote 404 never displays
  mainWindow.webContents.session.webRequest.onCompleted(
    { urls: ["http://*/*", "https://*/*"] },
    (details) => {
      if (details.resourceType === "mainFrame" && details.statusCode >= 400 && isRemoteHostUrl(details.url)) {
        loadLocalFallback(mainWindow);
      }
    }
  );

  mainWindow.webContents.on("did-navigate", (_event, navUrl, httpResponseCode) => {
    if (httpResponseCode >= 400 && isRemoteHostUrl(navUrl)) {
      loadLocalFallback(mainWindow);
    }
  });

  mainWindow.webContents.on("did-finish-load", async () => {
    clearWatchdog();
    if (!usingOfflineFallback && mainWindow && !mainWindow.isDestroyed()) {
      const currentUrl = mainWindow.webContents.getURL();
      if (currentUrl && !currentUrl.startsWith("file://")) {
        try {
          const ok = await mainWindow.webContents.executeJavaScript(
            "Boolean(document.getElementById('root')) && !/DEPLOYMENT_NOT_FOUND|404: NOT_FOUND/i.test(document.body?.innerText || '')"
          );
          if (!ok) {
            loadLocalFallback(mainWindow);
            return;
          }
        } catch {
          // Ignore inspection errors
        }
      }
    }
    revealWindow();
  });

  // Handle network/DNS/TLS failures cleanly by falling back to bundled dist/index.html
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || usingOfflineFallback) return;
    if (errorCode === -3) return; // ERR_ABORTED
    if (validatedURL && !validatedURL.startsWith("file://")) {
      loadLocalFallback(mainWindow);
    }
  });

  // Open WhatsApp Helpdesk & external links cleanly in OS default browser/app
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedInternalUrl(url)) {
      return { action: "allow" };
    }
    if (isAllowedExternalUrl(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedInternalUrl(url)) {
      event.preventDefault();
      if (isAllowedExternalUrl(url)) {
        shell.openExternal(url);
      }
    }
  });

  // Minimize to System Tray on close unless quitting
  mainWindow.on("close", (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.on("closed", () => {
    clearWatchdog();
    mainWindow = null;
  });

  loadPrimaryOrFallback(mainWindow);
}

function createTray() {
  const iconFile = fs.existsSync(TRAY_ICON_PATH) ? TRAY_ICON_PATH : PNG_ICON_PATH;
  if (!fs.existsSync(iconFile)) return;

  const trayImg = nativeImage.createFromPath(iconFile).resize({ width: 16, height: 16 });
  tray = new Tray(trayImg);
  tray.setToolTip("CuraTech Pharmacy ERP");

  const contextMenu = Menu.buildFromTemplate([
    {
      label: "Open CuraTech Pharmacy",
      click: () => {
        if (!mainWindow) createWindow();
        if (mainWindow) {
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.show();
          mainWindow.focus();
        }
      },
    },
    {
      label: "Reconnect to Live Vercel Portal",
      click: () => {
        if (mainWindow) {
          usingOfflineFallback = false;
          loadPrimaryOrFallback(mainWindow, false);
          mainWindow.show();
        }
      },
    },
    {
      label: "Switch to Standalone Offline App",
      click: () => {
        if (mainWindow) {
          usingOfflineFallback = false;
          loadPrimaryOrFallback(mainWindow, true);
          mainWindow.show();
        }
      },
    },
    {
      label: "Open Web Portal in Browser",
      click: () => {
        if (isAllowedExternalUrl(REMOTE_URL)) {
          shell.openExternal(REMOTE_URL);
        }
      },
    },
    { type: "separator" },
    {
      label: "About CuraTech Desktop",
      click: () => {
        dialog.showMessageBox({
          type: "info",
          title: "CuraTech Pharmacy Desktop",
          message: "CuraTech Pharmacy Management System",
          detail: `Version: ${app.getVersion()}\nArch: ${process.arch} (${process.platform})\nMode: ${usingOfflineFallback ? "Standalone Bundled" : "Live Portal"}\nPortal: ${REMOTE_URL}`,
        });
      },
    },
    {
      label: "Quit CuraTech",
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on("click", () => {
    if (!mainWindow) return;
    if (mainWindow.isVisible()) {
      mainWindow.focus();
    } else {
      mainWindow.show();
    }
  });
  tray.on("double-click", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });
}

app.whenReady().then(() => {
  app.setName("CuraTech Pharmacy");
  setupApplicationMenu();
  createWindow();
  createTray();
});

app.on("activate", () => {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
});

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
