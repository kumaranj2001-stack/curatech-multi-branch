/**
 * Support, Knowledge Base, Desktop Portal & GST Filing Handler for CuraTech Pharmacy ERP.
 * Provides unified backend logic for Live Chat FAQ retrieval, WhatsApp Helpdesk metadata,
 * Direct Native Installer resolution (Windows, macOS, Linux, Android APK), and GST calculations.
 */
import fs from "node:fs";
import path from "node:path";
import { config, getSealedVercelBlobCredentials } from "./config.mjs";
import { isTrustedOriginUrl } from "./securityMiddleware.mjs";

export const WHATSAPP_SUPPORT_NUMBER = "+91 89407 12139";
export const WHATSAPP_SUPPORT_DIGITS = "918940712139";

export const SUPPORT_KNOWLEDGE_BASE = [
  {
    id: "grn-entry",
    category: "Purchases & GRN",
    title: "How to Perform Goods Receipt Note (GRN) Entries",
    summary: "Step-by-step workflow to receive supplier stock, validate batches, and submit GRNs for approval.",
    keywords: ["grn", "goods receipt", "purchase", "supplier invoice", "receive", "stock entry", "autofill", "auto-fill", "add medicine", "approval"],
    steps: [
      "Navigate to Purchases / GRN from the left sidebar.",
      "Select the registered Supplier and enter the Supplier Invoice Number and Invoice Date.",
      "Optional: Use 'Auto-fill from supplier invoice' (PDF/Excel/Image) to extract line items automatically, or add items manually.",
      "Search for the medicine in the Product Name dropdown. If it does not exist, click '+ Add New Medicine', enter Medicine Name, Classification (Narcotic / Non-Narcotic), and Minimum Stock Level, then click 'Add Medicine'.",
      "Enter Batch Number, Expiry Date, Receiving Quantity, PTR (Purchase Rate), MRP/Selling Price, and GST % for each item.",
      "Review any Agency Discount Fixation and verify totals, then click 'Submit GRN'.",
      "Once a Super Admin or Developer approves the GRN under GRN Approvals, inventory stock updates automatically across the active branch."
    ],
  },
  {
    id: "sales-order",
    category: "Billing & Sales",
    title: "How to Generate Sales Orders & Tax Invoices",
    summary: "Create GST-compliant customer bills, verify narcotic prescriptions, and share/print invoices.",
    keywords: ["sales", "sales order", "bill", "billing", "invoice", "customer", "patient", "checkout", "pos", "upi", "print", "whatsapp", "prescription", "narcotic"],
    steps: [
      "Open New Billing from the left navigation sidebar.",
      "Search for an existing Patient by name/phone, or enter new patient details directly.",
      "Search and select medicines from available batches (FEFO — earliest expiry is highlighted first) and enter selling quantity.",
      "If any medicine in the cart is classified as Narcotic (and mandatory prescription is enabled), enter Doctor Name, Registration No., Prescription Date/Number, or attach the prescription file.",
      "Apply any fixed or percentage discount if permitted, then select Payment Method (Cash, UPI QR, or POS Swipe Machine).",
      "Click 'Generate Bill' to commit the invoice and deduct batch stock atomically.",
      "Use 'Print Invoice', 'Save as PDF', or 'Share on WhatsApp' directly from the generated invoice view."
    ],
  },
  {
    id: "batch-inventory",
    category: "Inventory Control",
    title: "How to Add Multi-Product Batch Stock Directly in Inventory",
    summary: "Queue multiple medicines under a single supplier when GRN Entry & Approvals is disabled.",
    keywords: ["inventory", "batch", "stock", "multi-product", "add to list", "expiry", "low stock", "minimum stock", "filter"],
    steps: [
      "When GRN Entry & Approvals is turned off in Settings -> Feature Controls, open Inventory.",
      "Click '+ Add Medicine' to open the multi-product batch entry form.",
      "Select the Supplier once at the top level.",
      "Enter each medicine's Name, Narcotic/Non-Narcotic classification, Minimum Stock Level, Batch, Quantity, Mfg/Expiry Dates, Buying & Selling Prices, and GST %.",
      "Click 'Add to List' to queue the item into the staged product table — product fields clear automatically while keeping the selected supplier.",
      "Review, edit, or remove rows in the staged list, then click 'Save' to commit all queued items in one batch."
    ],
  },
  {
    id: "gst-filing",
    category: "Tax & Compliance",
    title: "How to Inspect & Export GST Filings (GSTR-1 & GSTR-3B)",
    summary: "Review outward GST liability, approved purchase ITC, and slab-wise tax breakdowns.",
    keywords: ["gst", "tax", "gstr1", "gstr-1", "gstr3b", "gstr-3b", "itc", "filing", "cgst", "sgst", "gstin", "return"],
    steps: [
      "Open Settings -> Support & Operational Utilities and click 'GST Filing Utility'.",
      "Select your desired Filing Period (This Month, Last Month, Current Quarter, or Custom Date Range).",
      "Inspect the GSTR-3B summary showing Outward Taxable Supplies, Output GST (CGST + SGST), Eligible Purchase ITC from Approved GRNs, and Net GST Payable.",
      "Switch between the Slab Summary (0%, 5%, 12%, 18%, 28%), GSTR-1 Invoice Register, and Approved Purchase ITC tabs to verify line-level taxes.",
      "Export GSTR-1 CSV, GSTR-3B JSON, or a branded GST Filing PDF for your accountant or GST portal upload."
    ],
  },
  {
    id: "returns-handling",
    category: "Returns & Adjustments",
    title: "How to Process Sales Returns & Short-Expiry Purchase Returns",
    summary: "Issue customer credit adjustments and track damaged or near-expiry returns to suppliers.",
    keywords: ["return", "sales return", "purchase return", "short expiry", "expired", "refund", "credit"],
    steps: [
      "For customer returns, open Sales Return, locate the original invoice or medicine batch, enter return quantity and reason, and submit.",
      "For supplier / short-expiry stock returns, open Returns, select Return Type ('purchase' or 'short-expiry'), pick the batch, and record the quantity.",
      "Stock levels and audit logs update automatically upon submission."
    ],
  },
  {
    id: "store-profile-branch",
    category: "Store & Branch Settings",
    title: "Configuring Store Profile & Multi-Branch Mode",
    summary: "Switch between multi-branch ERP and single-store pharmacy mode with invoice header customization.",
    keywords: ["branch", "multi-branch", "single store", "store profile", "address", "phone", "invoice header", "white label"],
    steps: [
      "Developers can toggle 'Multi-Branch Management' inside Settings -> Feature Controls -> Branch Controls.",
      "When Multi-Branch is disabled, all branch selectors hide and the 'Store Profile' card appears directly above Staff Management in Settings.",
      "Update Pharmacy Display Name, GSTIN, Registered Address, and Phone Number in Store Profile and click 'Save Store Profile' to update all printed invoices."
    ],
  },
  {
    id: "urgent-support",
    category: "Helpdesk & Desktop Client",
    title: "Contacting Urgent WhatsApp Helpdesk or Installing Desktop App",
    summary: "Escalate critical issues to +91 89407 12139 or deploy the CuraTech Desktop launcher.",
    keywords: ["whatsapp", "help", "support", "contact", "phone", "desktop", "install", "app", "download", "offline", "sync", "error", "bug"],
    steps: [
      "For urgent troubleshooting, click 'WhatsApp Helpdesk' in Settings -> Support & Operational Utilities to message +91 89407 12139 directly with your store context pre-filled.",
      "To install CuraTech as a standalone desktop window, open 'Desktop App Portal' and choose Install PWA App or download the Windows (.url) / macOS (.webloc) launcher."
    ],
  },
];

export function queryKnowledgeBase(rawQuery = "") {
  const query = String(rawQuery || "").trim().toLowerCase();
  if (!query) {
    return {
      matched: false,
      answer: "Welcome to CuraTech Support! Ask me about GRN entries, generating sales orders/invoices, batch inventory, GST filing, or store settings.",
      articles: SUPPORT_KNOWLEDGE_BASE.slice(0, 3),
      suggestions: [
        "How to perform GRN entry?",
        "How to generate a sales order?",
        "How to inspect GST filings?",
        "How to add batch stock in inventory?",
      ],
    };
  }

  const tokens = query
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2);

  const scored = SUPPORT_KNOWLEDGE_BASE.map((article) => {
    let score = 0;
    const titleLower = article.title.toLowerCase();
    const summaryLower = article.summary.toLowerCase();
    const stepsLower = article.steps.join(" ").toLowerCase();

    for (const kw of article.keywords) {
      if (query.includes(kw)) score += kw.includes(" ") ? 12 : 8;
    }
    for (const tok of tokens) {
      if (titleLower.includes(tok)) score += 5;
      if (summaryLower.includes(tok)) score += 3;
      if (article.keywords.some((kw) => kw.includes(tok))) score += 4;
      if (stepsLower.includes(tok)) score += 1;
    }
    return { article, score };
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      matched: false,
      answer: `I couldn't find an exact Knowledge Base guide for "${String(rawQuery).trim()}". Here are our top operational guides, or you can message our WhatsApp Helpdesk at ${WHATSAPP_SUPPORT_NUMBER} for urgent assistance.`,
      articles: SUPPORT_KNOWLEDGE_BASE.slice(0, 3),
      suggestions: [
        "How to perform GRN entry?",
        "How to generate a sales order?",
        "How to inspect GST filings?",
        "Contact WhatsApp Helpdesk",
      ],
    };
  }

  const top = scored[0].article;
  const related = scored.slice(1, 3).map((s) => s.article);
  const formattedSteps = top.steps.map((s, idx) => `${idx + 1}. ${s}`).join("\n");

  return {
    matched: true,
    answer: `**${top.title}**\n${top.summary}\n\n${formattedSteps}`,
    primaryArticle: top,
    articles: scored.slice(0, 3).map((s) => s.article),
    suggestions: related.length
      ? related.map((r) => r.title)
      : ["How to perform GRN entry?", "How to generate a sales order?", "How to inspect GST filings?"],
  };
}

export const DEFAULT_VERCEL_URL =
  process.env.CURATECH_APP_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
  "https://curatech-multi-branch.vercel.app";

export const INSTALLER_BASE_URL = (process.env.INSTALLER_BASE_URL || process.env.VITE_INSTALLER_BASE_URL || "").replace(/\/+$/, "");

export const GITHUB_REPO = "kumaranj2001-stack/curatech-multi-branch";
export const GITHUB_RELEASES_URL = `https://github.com/${GITHUB_REPO}/releases`;
export const GITHUB_ACTIONS_URL = `https://github.com/${GITHUB_REPO}/actions/workflows/build-native-apps.yml`;

const INSTALLER_CATALOG = [
  {
    id: "windows-exe",
    platform: "Windows 10 / 11 — Setup (.exe)",
    badge: "Electron · Win64",
    ext: ".exe",
    mime: "application/vnd.microsoft.portable-executable",
    fallbackSize: "NSIS Installer",
    defaultFilename: (v) => `CuraTech-Pharmacy-Setup-${v}-x64.exe`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-Setup-${v}-x64.exe`, `CuraTech-Pharmacy-Setup-${v}.exe`, `CuraTech-Setup-${v}.exe`],
    description: "Standalone Electron desktop wrapper for the Vercel web portal with window isolation, taskbar icon, and system tray.",
  },
  {
    id: "windows-msi",
    platform: "Windows 10 / 11 — Enterprise (.msi)",
    badge: "Electron · MSI",
    ext: ".msi",
    mime: "application/x-msi",
    fallbackSize: "MSI Package",
    defaultFilename: (v) => `CuraTech-Pharmacy-Setup-${v}-x64.msi`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-Setup-${v}-x64.msi`, `CuraTech-Pharmacy-Setup-${v}.msi`],
    description: "Per-machine Windows Installer package for silent IT deployment across pharmacy counters.",
  },
  {
    id: "macos-dmg",
    platform: "macOS — Apple Silicon & Intel (.dmg)",
    badge: "Electron · macOS",
    ext: ".dmg",
    mime: "application/x-apple-diskimage",
    fallbackSize: "macOS DMG",
    defaultFilename: (v) => `CuraTech-Pharmacy-${v}-arm64.dmg`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-${v}-arm64.dmg`, `CuraTech-Pharmacy-${v}-x64.dmg`, `CuraTech-Pharmacy-${v}.dmg`, `CuraTech-${v}.dmg`],
    description: "Native macOS Electron application bundle with Dock badge, menu tray, and auto-connect to Vercel portal.",
  },
  {
    id: "linux-deb",
    platform: "Linux — Ubuntu / Debian (.deb)",
    badge: "Electron · DEB",
    ext: ".deb",
    mime: "application/vnd.debian.binary-package",
    fallbackSize: "Debian Package",
    defaultFilename: (v) => `CuraTech-Pharmacy-${v}-amd64.deb`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-${v}-amd64.deb`, `CuraTech-Pharmacy-${v}-x64.deb`],
    description: "Native Debian package with desktop entry and system tray integration for Ubuntu/Debian workstations.",
  },
  {
    id: "linux-rpm",
    platform: "Linux — Fedora / RHEL (.rpm)",
    badge: "Electron · RPM",
    ext: ".rpm",
    mime: "application/x-rpm",
    fallbackSize: "RPM Package",
    defaultFilename: (v) => `CuraTech-Pharmacy-${v}-x86_64.rpm`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-${v}-x86_64.rpm`, `CuraTech-Pharmacy-${v}-x64.rpm`],
    description: "Native RPM package built for Fedora, Rocky Linux, and RHEL systems.",
  },
  {
    id: "android-apk",
    platform: "Android — Native App (.apk)",
    badge: "Capacitor · APK",
    ext: ".apk",
    mime: "application/vnd.android.package-archive",
    fallbackSize: "Android APK",
    defaultFilename: (v) => `CuraTech-Pharmacy-v${v}.apk`,
    candidateFilenames: (v) => [`CuraTech-Pharmacy-v${v}.apk`, `CuraTech-v${v}.apk`, `CuraTech-Pharmacy.apk`],
    description: "Native Android APK compiled with Capacitor sharing the exact Firebase & Vercel backend logic.",
  },
];

function findLocalHostedBinary(ext) {
  try {
    const downloadsDir = path.join(process.cwd(), "public", "downloads");
    if (!fs.existsSync(downloadsDir)) return null;
    const files = fs.readdirSync(downloadsDir);
    const match = files.find((f) => f.toLowerCase().endsWith(ext.toLowerCase()));
    if (!match) return null;
    const fullPath = path.join(downloadsDir, path.basename(match));
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size < 1024) return null;
    return { name: match, size: stat.size, localPath: fullPath };
  } catch {
    return null;
  }
}

async function checkRemoteHead(url) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(url, { method: "HEAD", signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    // Ensure a SPA rewrite returning HTML is never mistaken for a binary installer
    if (ct.includes("text/html")) return null;
    const len = Number(res.headers.get("content-length") || 0);
    return { size: Number.isFinite(len) ? len : 0 };
  } catch {
    return null;
  }
}

async function fetchVercelBlobInstallers() {
  const { token } = getSealedVercelBlobCredentials();
  if (!config.vercelBlob?.isConfigured || !token) return [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const resp = await fetch(`${config.vercelBlob.apiEndpoint}?prefix=releases/&limit=100`, {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        "x-api-version": "7",
      },
    });
    clearTimeout(timer);
    if (!resp.ok) return [];
    const data = await resp.json();
    return Array.isArray(data?.blobs) ? data.blobs : [];
  } catch {
    return [];
  }
}

function pickPreferredBlobAsset(blobFiles, spec) {
  const candidates = (Array.isArray(blobFiles) ? blobFiles : []).filter((b) => {
    const pname = String(b?.pathname || b?.url || "").toLowerCase();
    return pname.endsWith(spec.ext.toLowerCase()) && (b?.downloadUrl || b?.url);
  });
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  // Prefer x64/amd64/x86_64 for Windows & Linux installers instead of alphabetical arm64 match
  if (spec.id === "windows-exe" || spec.id === "windows-msi" || spec.id === "linux-deb" || spec.id === "linux-rpm") {
    const x64Match = candidates.find((b) => {
      const n = String(b.pathname || b.url).toLowerCase();
      return n.includes("x64") || n.includes("amd64") || n.includes("x86_64");
    });
    if (x64Match) return x64Match;
    const nonArmMatch = candidates.find((b) => !String(b.pathname || b.url).toLowerCase().includes("arm64"));
    if (nonArmMatch) return nonArmMatch;
  }

  // For macOS DMG prefer Apple Silicon (arm64) or universal first, otherwise x64
  if (spec.id === "macos-dmg") {
    const armOrUniv = candidates.find((b) => {
      const n = String(b.pathname || b.url).toLowerCase();
      return n.includes("arm64") || n.includes("universal");
    });
    if (armOrUniv) return armOrUniv;
  }

  return candidates[0];
}

async function createPresignedBlobDownloadUrl(pathname) {
  const { token } = getSealedVercelBlobCredentials();
  if (!token || !pathname) return "";
  try {
    const { issueSignedToken, presignUrl } = await import("@vercel/blob");
    const validUntil = Date.now() + 15 * 60 * 1000;
    const signed = await issueSignedToken({
      token,
      pathname,
      operations: ["get", "head"],
      validUntil,
    });
    const { presignedUrl } = await presignUrl(signed, {
      operation: "get",
      pathname,
      access: "private",
      validUntil,
    });
    return presignedUrl || "";
  } catch {
    return "";
  }
}

export function sanitizeTrustedOrigin(originUrl = DEFAULT_VERCEL_URL) {
  const raw = String(originUrl || "").trim();
  if (raw && isTrustedOriginUrl(raw)) {
    try {
      return new URL(raw).origin;
    } catch {}
  }
  try {
    return new URL(DEFAULT_VERCEL_URL).origin;
  } catch {
    return "https://curatech-multi-branch.vercel.app";
  }
}

export async function getDesktopReleases(originUrl = DEFAULT_VERCEL_URL) {
  const cleanOrigin = sanitizeTrustedOrigin(originUrl);
  const vercelUrl = cleanOrigin.includes("vercel.app") ? cleanOrigin : DEFAULT_VERCEL_URL;

  let releaseTag = "v1.0.0";
  let publishedAssets = [];

  const [blobFiles, ghResp] = await Promise.all([
    fetchVercelBlobInstallers(),
    (async () => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const resp = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases/latest`, {
          signal: controller.signal,
          headers: { Accept: "application/vnd.github+json", "User-Agent": "CuraTech-Pharmacy-ERP" },
        });
        clearTimeout(timer);
        if (resp.ok) return await resp.json();
      } catch {
        // Fallback cleanly to local/Blob/CDN installer checks
      }
      return null;
    })(),
  ]);

  if (ghResp?.tag_name) releaseTag = ghResp.tag_name;
  if (Array.isArray(ghResp?.assets)) publishedAssets = ghResp.assets;

  const version = releaseTag.replace(/^v/i, "");
  const formatSize = (bytes, fallbackLabel) =>
    bytes && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : fallbackLabel;

  const installerItems = await Promise.all(
    INSTALLER_CATALOG.map(async (spec) => {
      const defaultName = spec.defaultFilename(version);

      // 1. Check self-hosted local binaries in public/downloads/
      const localBin = findLocalHostedBinary(spec.ext);
      if (localBin) {
        return {
          id: spec.id,
          platform: spec.platform,
          badge: spec.badge,
          size: formatSize(localBin.size, spec.fallbackSize),
          filename: localBin.name,
          downloadUrl: `/api/support/download?platform=${encodeURIComponent(spec.id)}`,
          localPath: localBin.localPath,
          mime: spec.mime,
          ready: true,
          source: "hosted",
          description: spec.description,
          actionType: "installer",
        };
      }

      // 2. Check linked Vercel Blob Store binaries (queried server-side via protected token)
      const blobMatch = pickPreferredBlobAsset(blobFiles, spec);
      if (blobMatch) {
        const blobName = path.posix.basename(String(blobMatch.pathname || defaultName));
        const rawUrl = String(blobMatch.downloadUrl || blobMatch.url || "");
        const isPrivate = rawUrl.includes(".private.blob.vercel-storage.com");
        return {
          id: spec.id,
          platform: spec.platform,
          badge: spec.badge,
          size: formatSize(blobMatch.size, spec.fallbackSize),
          filename: blobName,
          downloadUrl: `/api/support/download?platform=${encodeURIComponent(spec.id)}`,
          _blobPathname: blobMatch.pathname,
          _blobRawUrl: rawUrl,
          _isPrivateBlob: isPrivate,
          mime: spec.mime,
          ready: true,
          source: "vercel-blob",
          description: spec.description,
          actionType: "installer",
        };
      }

      // 3. Check Vercel public/downloads/ static Edge CDN URL directly if hosted remotely
      if (cleanOrigin && /^https?:\/\//i.test(cleanOrigin)) {
        const candidates = spec.candidateFilenames ? spec.candidateFilenames(version) : [defaultName];
        for (const candidate of candidates) {
          const publicStaticUrl = `${cleanOrigin}/downloads/${encodeURIComponent(candidate)}`;
          const staticHead = await checkRemoteHead(publicStaticUrl);
          if (staticHead && staticHead.size >= 1024) {
            return {
              id: spec.id,
              platform: spec.platform,
              badge: spec.badge,
              size: formatSize(staticHead.size, spec.fallbackSize),
              filename: candidate,
              downloadUrl: `/downloads/${encodeURIComponent(candidate)}`,
              mime: spec.mime,
              ready: true,
              source: "vercel-public",
              description: spec.description,
              actionType: "installer",
            };
          }
        }
      }

      // 2. Check configured CDN / Vercel Blob base URL
      if (INSTALLER_BASE_URL) {
        const cdnUrl = `${INSTALLER_BASE_URL}/${encodeURIComponent(defaultName)}`;
        const head = await checkRemoteHead(cdnUrl);
        if (head) {
          return {
            id: spec.id,
            platform: spec.platform,
            badge: spec.badge,
            size: formatSize(head.size, spec.fallbackSize),
            filename: defaultName,
            downloadUrl: cdnUrl,
            mime: spec.mime,
            ready: true,
            source: "cdn",
            description: spec.description,
            actionType: "installer",
          };
        }
      }

      // 3. Check compiled binary asset attached to GitHub Releases (direct binary URL only, never repo HTML page)
      const ghAsset = publishedAssets.find(
        (a) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(spec.ext.toLowerCase()) && a.browser_download_url
      );
      if (ghAsset) {
        return {
          id: spec.id,
          platform: spec.platform,
          badge: spec.badge,
          size: formatSize(ghAsset.size, spec.fallbackSize),
          filename: ghAsset.name,
          downloadUrl: ghAsset.browser_download_url,
          mime: spec.mime,
          ready: true,
          source: "release-asset",
          description: spec.description,
          actionType: "installer",
        };
      }

      // 4. Not yet published — never redirect end-users to external repo HTML pages
      return {
        id: spec.id,
        platform: spec.platform,
        badge: spec.badge,
        size: spec.fallbackSize,
        filename: defaultName,
        downloadUrl: "",
        mime: spec.mime,
        ready: false,
        source: "none",
        description: spec.description,
        actionType: "installer",
      };
    })
  );

  const sanitizedReleases = [
    ...installerItems.map(({ _blobPathname, _blobRawUrl, _isPrivateBlob, ...pub }) => pub),
    {
      id: "pwa-browser",
      platform: "Web / iOS Safari / Chrome App",
      badge: "Vercel Live",
      size: "Instant Launch",
      downloadUrl: vercelUrl,
      ready: true,
      description: "Access CuraTech directly at your Vercel link on any device, or install as an iOS Home Screen / Desktop PWA.",
      actionType: "pwa",
    },
  ];

  return {
    appName: "CuraTech Pharmacy Native Suite",
    version,
    releaseTag,
    updatedAt: "2026-12-04",
    appUrl: vercelUrl,
    blobConfigured: Boolean(config.vercelBlob?.isConfigured),
    _internalBlobs: installerItems.reduce((acc, it) => {
      if (it._blobPathname || it._blobRawUrl) {
        acc[it.id] = {
          pathname: it._blobPathname || "",
          rawUrl: it._blobRawUrl || "",
          isPrivate: Boolean(it._isPrivateBlob),
        };
      }
      return acc;
    }, {}),
    releases: sanitizedReleases,
  };
}

export async function resolveDirectInstaller(platformId = "", originUrl = DEFAULT_VERCEL_URL) {
  const catalogData = await getDesktopReleases(originUrl);
  const safeOrigin = sanitizeTrustedOrigin(originUrl);
  const item = catalogData.releases.find((r) => r.id === platformId && r.actionType === "installer");
  if (!item || !item.ready) {
    return {
      ready: false,
      filename: item?.filename || null,
      error: item
        ? `Compiled binary "${item.filename}" is not yet hosted on the download server.`
        : `Unknown platform target "${platformId}".`,
    };
  }

  let finalDownloadUrl = item.downloadUrl;
  if (item.source === "vercel-public" && item.downloadUrl?.startsWith("/")) {
    finalDownloadUrl = `${safeOrigin}${item.downloadUrl}`;
  } else if (item.source === "vercel-blob") {
    const blobMeta = catalogData._internalBlobs?.[platformId];
    if (blobMeta?.isPrivate && blobMeta.pathname) {
      const signed = await createPresignedBlobDownloadUrl(blobMeta.pathname);
      if (!signed) {
        return {
          ready: false,
          filename: item.filename,
          error: "Unable to sign private Blob download URL. Verify BLOB_READ_WRITE_TOKEN in server environment.",
        };
      }
      finalDownloadUrl = signed;
    } else if (blobMeta?.rawUrl) {
      finalDownloadUrl = blobMeta.rawUrl;
    }
  }

  return {
    ready: true,
    filename: item.filename,
    downloadUrl: finalDownloadUrl,
    localPath: item.localPath || null,
    mime: item.mime || "application/octet-stream",
    source: item.source,
  };
}

export function buildDesktopLauncherFile(platform = "windows", originUrl = DEFAULT_VERCEL_URL) {
  const safeUrl = sanitizeTrustedOrigin(originUrl).replace(/[\r\n\t\s"'<>\\]/g, "");

  const p = String(platform || "windows").toLowerCase();
  if (p === "macos" || p === "mac") {
    const escaped = safeUrl.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    return {
      filename: "CuraTech-Pharmacy.webloc",
      contentType: "application/xml; charset=utf-8",
      content: `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n\t<key>URL</key>\n\t<string>${escaped}</string>\n</dict>\n</plist>\n`,
    };
  }
  if (p === "linux") {
    return {
      filename: "curatech-pharmacy.desktop",
      contentType: "text/plain; charset=utf-8",
      content: `[Desktop Entry]\nVersion=1.0\nType=Application\nName=CuraTech Pharmacy ERP\nComment=CuraTech Pharmacy Management System\nExec=xdg-open '${safeUrl}'\nTerminal=false\nCategories=Office;MedicalSoftware;\n`,
    };
  }
  return {
    filename: "CuraTech-Pharmacy.url",
    contentType: "text/plain; charset=utf-8",
    content: `[InternetShortcut]\nURL=${safeUrl}\n`,
  };
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export function computeGstFilingSummary({ invoices = [], grns = [], from = "", to = "", branchId = "" } = {}) {
  const parseDateBound = (val, isEnd) => {
    if (!val) return null;
    const s = String(val).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return NaN;
    return new Date(`${s}T${isEnd ? "23:59:59.999" : "00:00:00.000"}Z`).getTime();
  };
  const fromMs = parseDateBound(from, false);
  const toMs = parseDateBound(to, true);
  if ((from && !Number.isFinite(fromMs)) || (to && !Number.isFinite(toMs))) {
    throw new Error("Invalid date filter format. Expected YYYY-MM-DD.");
  }

  const inRange = (dateStr) => {
    if (!dateStr) return fromMs === null && toMs === null;
    const raw = String(dateStr).trim();
    const ms = /^\d{4}-\d{2}-\d{2}$/.test(raw)
      ? new Date(`${raw}T12:00:00.000Z`).getTime()
      : new Date(raw).getTime();
    if (!Number.isFinite(ms)) return false;
    if (fromMs !== null && ms < fromMs) return false;
    if (toMs !== null && ms > toMs) return false;
    return true;
  };

  const matchBranch = (row) => !branchId || !row?.branchId || row.branchId === branchId;

  const filteredInvoices = (Array.isArray(invoices) ? invoices : []).filter(
    (inv) => inv && matchBranch(inv) && inRange(inv.date)
  );
  const filteredApprovedGrns = (Array.isArray(grns) ? grns : []).filter(
    (g) => g && g.status === "approved" && matchBranch(g) && inRange(g.date)
  );

  const slabMap = new Map();
  for (const rate of [0, 5, 12, 18, 28]) {
    slabMap.set(rate, { rate, taxableValue: 0, cgst: 0, sgst: 0, totalTax: 0, invoiceCount: 0, itemCount: 0 });
  }

  let totalTaxableOutward = 0;
  let totalOutputTax = 0;
  let totalDiscountOutward = 0;
  let totalGrossSales = 0;

  const outwardInvoices = filteredInvoices.map((inv) => {
    const items = Array.isArray(inv.items) ? inv.items : [];
    let invTaxable = 0;
    let invTax = Number(inv.taxAmount) || 0;
    const invSlabs = new Set();

    if (items.length > 0) {
      const rawSubtotal = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
      const discRatio = rawSubtotal > 0 && (Number(inv.discount) || 0) > 0
        ? Math.max(0, 1 - (Number(inv.discount) || 0) / rawSubtotal)
        : 1;

      let computedTaxSum = 0;
      const isTaxInclusiveMrp = !inv.taxAmount;
      for (const it of items) {
        const lineGross = (Number(it.qty) || 0) * (Number(it.price) || 0) * discRatio;
        const rate = Math.max(0, Number(it.gst) || 0);
        const lineTax = isTaxInclusiveMrp
          ? (rate > 0 ? (lineGross * rate) / (100 + rate) : 0)
          : (lineGross * rate) / 100;
        const lineTaxable = isTaxInclusiveMrp ? lineGross - lineTax : lineGross;
        invTaxable += lineTaxable;
        computedTaxSum += lineTax;

        if (!slabMap.has(rate)) {
          slabMap.set(rate, { rate, taxableValue: 0, cgst: 0, sgst: 0, totalTax: 0, invoiceCount: 0, itemCount: 0 });
        }
        const entry = slabMap.get(rate);
        entry.taxableValue += lineTaxable;
        entry.cgst += lineTax / 2;
        entry.sgst += lineTax / 2;
        entry.totalTax += lineTax;
        entry.itemCount += 1;
        invSlabs.add(rate);
      }
      if (isTaxInclusiveMrp && computedTaxSum > 0) invTax = computedTaxSum;
    } else {
      invTaxable = Math.max(0, (Number(inv.subtotal) || 0) - (Number(inv.discount) || 0));
      const entry = slabMap.get(0);
      entry.taxableValue += invTaxable;
      invSlabs.add(0);
    }

    for (const r of invSlabs) {
      const entry = slabMap.get(r);
      if (entry) entry.invoiceCount += 1;
    }

    totalTaxableOutward += invTaxable;
    totalOutputTax += invTax;
    totalDiscountOutward += Number(inv.discount) || 0;
    totalGrossSales += Number(inv.total) || invTaxable + invTax;

    return {
      id: inv.id,
      number: inv.number || inv.id,
      date: inv.date,
      patientName: inv.patientName || "Walk-in Customer",
      taxableValue: round2(invTaxable),
      cgst: round2(invTax / 2),
      sgst: round2(invTax / 2),
      taxAmount: round2(invTax),
      total: round2(Number(inv.total) || invTaxable + invTax),
      paymentMethod: inv.paymentMethod || "cash",
    };
  });

  let totalInwardTaxable = 0;
  let totalInputItc = 0;
  const purchaseItcRegister = filteredApprovedGrns.map((g) => {
    const taxable = Math.max(0, (Number(g.subtotal) || 0) - (Number(g.agencyDiscountAmt) || 0) - (Number(g.specialDiscount) || 0));
    const tax = Number(g.taxAmount) || 0;
    totalInwardTaxable += taxable;
    totalInputItc += tax;
    return {
      id: g.id,
      grnNumber: g.number || g.grnNumber || g.id,
      invoiceNumber: g.invoiceNumber || "—",
      supplierName: g.supplierName || "Supplier",
      date: g.date,
      taxableValue: round2(taxable),
      cgst: round2(tax / 2),
      sgst: round2(tax / 2),
      itcAmount: round2(tax),
      total: round2(Number(g.total) || taxable + tax),
    };
  });

  const slabs = Array.from(slabMap.values())
    .sort((a, b) => a.rate - b.rate)
    .map((s) => ({
      rate: s.rate,
      taxableValue: round2(s.taxableValue),
      cgst: round2(s.cgst),
      sgst: round2(s.sgst),
      totalTax: round2(s.totalTax),
      invoiceCount: s.invoiceCount,
      itemCount: s.itemCount,
    }));

  const netPayable = round2(Math.max(0, totalOutputTax - totalInputItc));
  const itcCarryForward = round2(Math.max(0, totalInputItc - totalOutputTax));

  return {
    period: { from: from || null, to: to || null, branchId: branchId || "all" },
    gstr3b: {
      outwardTaxableSupplies: round2(totalTaxableOutward),
      outputCgst: round2(totalOutputTax / 2),
      outputSgst: round2(totalOutputTax / 2),
      totalOutputGst: round2(totalOutputTax),
      totalDiscount: round2(totalDiscountOutward),
      totalGrossSales: round2(totalGrossSales),
      inwardTaxablePurchases: round2(totalInwardTaxable),
      eligibleInputItc: round2(totalInputItc),
      inputCgst: round2(totalInputItc / 2),
      inputSgst: round2(totalInputItc / 2),
      netGstPayable: netPayable,
      itcCarryForward,
      invoiceCount: filteredInvoices.length,
      approvedGrnCount: filteredApprovedGrns.length,
    },
    slabs,
    outwardInvoices,
    purchaseItcRegister,
  };
}
