import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  MessageSquareText,
  MessageCircle,
  MonitorDown,
  FileSpreadsheet,
  Send,
  BookOpen,
  ExternalLink,
  Download,
  FileDown,
  FileJson,
  Sparkles,
  CheckCircle2,
  ChevronRight,
  Search,
  Laptop,
  Shield,
  Copy,
  Globe,
  Smartphone,
} from "lucide-react";
import { useStore } from "../store/store";
import type { GRN, Invoice } from "../store/types";
import { Card, CardBody, Button, Modal, Input, Label, Badge } from "./ui";
import { fmtCurrency, fmtDate, downloadCSV, downloadJSON, downloadPDF, flashToast, today as todayLocal } from "../utils/helpers";
import { getSessionAuthHeaders, sanitizeSafeUrl } from "../utils/security";

export const WHATSAPP_HELPDESK_DISPLAY = "+91 89407 12139";
export const WHATSAPP_HELPDESK_DIGITS = "918940712139";

interface KbArticle {
  id: string;
  category: string;
  title: string;
  summary: string;
  keywords: string[];
  steps: string[];
}

const LOCAL_KB: KbArticle[] = [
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
      "Search for the medicine in the Product Name dropdown. If missing, click '+ Add New Medicine', enter Medicine Name, Classification (Narcotic / Non-Narcotic), and Minimum Stock Level, then click 'Add Medicine'.",
      "Enter Batch Number, Expiry Date, Receiving Quantity, PTR (Purchase Rate), MRP/Selling Price, and GST % for each item.",
      "Review Agency Discount Fixation and verify totals, then click 'Submit GRN'.",
      "Once approved under GRN Approvals, inventory stock synchronizes automatically."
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
      "Select medicines from available batches (FEFO highlights earliest expiry first) and enter selling quantity.",
      "For Narcotic items (when mandatory prescription is active), enter Doctor Name, Reg. No., Prescription Date/No., or upload the prescription.",
      "Apply any authorized discount and choose Cash, UPI QR, or POS Swipe Machine.",
      "Click 'Generate Bill' to create the invoice and deduct stock atomically.",
      "Print, Save as PDF, or Share on WhatsApp directly from the invoice view."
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
      "Click '+ Add Medicine' to open the multi-product batch entry form and select the Supplier once at the top.",
      "Enter medicine details (Name, Narcotic status, Min Stock, Batch, Qty, Mfg/Expiry, Buying/Selling Prices, GST %) and click 'Add to List'.",
      "Review, edit, or remove staged rows in the in-form list, then click 'Save' to commit all queued items together."
    ],
  },
  {
    id: "gst-filing",
    category: "Tax & Compliance",
    title: "How to Inspect & Export GST Filings (GSTR-1 & GSTR-3B)",
    summary: "Review outward GST liability, approved purchase ITC, and slab-wise tax breakdowns.",
    keywords: ["gst", "tax", "gstr1", "gstr-1", "gstr3b", "gstr-3b", "itc", "filing", "cgst", "sgst", "gstin", "return"],
    steps: [
      "Open GST Filing Utility from Settings -> Support & Operational Utilities.",
      "Choose your Filing Period (This Month, Last Month, Current Quarter, or Custom Date Range).",
      "Inspect the GSTR-3B overview: Outward Taxable Supplies, Output CGST/SGST, Eligible Input ITC from Approved GRNs, and Net Payable.",
      "Switch tabs to inspect Slab-Wise Summary, GSTR-1 Invoices, or Approved Purchase ITC.",
      "Export GSTR-1 CSV, GSTR-3B JSON, or a branded GST Filing PDF."
    ],
  },
  {
    id: "returns-handling",
    category: "Returns & Adjustments",
    title: "How to Process Sales Returns & Short-Expiry Purchase Returns",
    summary: "Issue customer credit adjustments and track damaged or near-expiry returns to suppliers.",
    keywords: ["return", "sales return", "purchase return", "short expiry", "expired", "refund", "credit"],
    steps: [
      "For customer returns, open Sales Return, pick the invoice or medicine batch, enter quantity and reason, and submit.",
      "For supplier / short-expiry returns, open Returns, select Purchase or Short-Expiry type, pick the batch, and record quantity."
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
      "When disabled, branch menus hide and the 'Store Profile' card appears above Staff Management to configure Display Name, GSTIN, Address, and Phone for printed invoices."
    ],
  },
];

function matchLocalKb(rawQuery: string) {
  const query = rawQuery.trim().toLowerCase();
  if (!query) {
    return {
      answer: "Welcome to CuraTech Support. Ask about GRN entries, generating sales orders/invoices, batch inventory, or GST filings.",
      primaryArticle: undefined as KbArticle | undefined,
      articles: LOCAL_KB.slice(0, 3),
      suggestions: [
        "How to perform GRN entry?",
        "How to generate a sales order?",
        "How to inspect GST filings?",
        "How to add batch stock in inventory?",
      ],
    };
  }
  const tokens = query.replace(/[^a-z0-9\s-]/g, " ").split(/\s+/).filter((t) => t.length >= 2);
  const scored = LOCAL_KB.map((article) => {
    let score = 0;
    const titleL = article.title.toLowerCase();
    const sumL = article.summary.toLowerCase();
    const stepsL = article.steps.join(" ").toLowerCase();
    for (const kw of article.keywords) {
      if (query.includes(kw)) score += kw.includes(" ") ? 12 : 8;
    }
    for (const tok of tokens) {
      if (titleL.includes(tok)) score += 5;
      if (sumL.includes(tok)) score += 3;
      if (article.keywords.some((kw) => kw.includes(tok))) score += 4;
      if (stepsL.includes(tok)) score += 1;
    }
    return { article, score };
  })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return {
      answer: `I couldn't find an exact Knowledge Base guide for "${rawQuery.trim()}". Select a topic below or contact WhatsApp Helpdesk at ${WHATSAPP_HELPDESK_DISPLAY} for urgent troubleshooting.`,
      primaryArticle: undefined,
      articles: LOCAL_KB.slice(0, 3),
      suggestions: ["How to perform GRN entry?", "How to generate a sales order?", "How to inspect GST filings?"],
    };
  }
  const top = scored[0].article;
  const related = scored.slice(1, 3).map((s) => s.article);
  return {
    answer: top.summary,
    primaryArticle: top,
    articles: scored.slice(0, 3).map((s) => s.article),
    suggestions: related.length
      ? related.map((r) => r.title)
      : ["How to perform GRN entry?", "How to generate a sales order?", "How to inspect GST filings?"],
  };
}

interface ChatMessage {
  id: string;
  sender: "bot" | "user";
  text: string;
  article?: KbArticle;
  suggestions?: string[];
  time: string;
}

interface GstSlabRow {
  rate: number;
  taxableValue: number;
  cgst: number;
  sgst: number;
  totalTax: number;
  invoiceCount: number;
  itemCount: number;
}

interface GstSummaryData {
  gstr3b: {
    outwardTaxableSupplies: number;
    outputCgst: number;
    outputSgst: number;
    totalOutputGst: number;
    totalDiscount: number;
    totalGrossSales: number;
    inwardTaxablePurchases: number;
    eligibleInputItc: number;
    inputCgst: number;
    inputSgst: number;
    netGstPayable: number;
    itcCarryForward: number;
    invoiceCount: number;
    approvedGrnCount: number;
  };
  slabs: GstSlabRow[];
  outwardInvoices: {
    id: string;
    number: string;
    date: string;
    patientName: string;
    taxableValue: number;
    cgst: number;
    sgst: number;
    taxAmount: number;
    total: number;
    paymentMethod: string;
  }[];
  purchaseItcRegister: {
    id: string;
    grnNumber: string;
    invoiceNumber: string;
    supplierName: string;
    date: string;
    taxableValue: number;
    cgst: number;
    sgst: number;
    itcAmount: number;
    total: number;
  }[];
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

function computeLocalGstSummary(invoices: Invoice[], grns: GRN[], from: string, to: string, branchId: string): GstSummaryData {
  const fromMs = from ? new Date(`${from}T00:00:00`).getTime() : null;
  const toMs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
  const inRange = (d?: string) => {
    if (!d) return !fromMs && !toMs;
    const ms = new Date(d).getTime();
    if (!Number.isFinite(ms)) return false;
    if (fromMs !== null && ms < fromMs) return false;
    if (toMs !== null && ms > toMs) return false;
    return true;
  };
  const matchBr = (row: { branchId?: string }) => !branchId || !row.branchId || row.branchId === branchId;

  const invList = invoices.filter((i) => matchBr(i) && inRange(i.date));
  const grnList = grns.filter((g) => g.status === "approved" && matchBr(g) && inRange(g.date));

  const slabMap = new Map<number, GstSlabRow>();
  for (const rate of [0, 5, 12, 18, 28]) {
    slabMap.set(rate, { rate, taxableValue: 0, cgst: 0, sgst: 0, totalTax: 0, invoiceCount: 0, itemCount: 0 });
  }

  let totalTaxableOutward = 0;
  let totalOutputTax = 0;
  let totalDiscountOutward = 0;
  let totalGrossSales = 0;

  const outwardInvoices = invList.map((inv) => {
    const items = inv.items || [];
    let invTaxable = 0;
    let invTax = Number(inv.taxAmount) || 0;
    const invSlabs = new Set<number>();

    if (items.length > 0) {
      const rawSub = items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.price) || 0), 0);
      const discRatio = rawSub > 0 && (Number(inv.discount) || 0) > 0 ? Math.max(0, 1 - (Number(inv.discount) || 0) / rawSub) : 1;
      let computedTax = 0;
      for (const it of items) {
        const lineGross = (Number(it.qty) || 0) * (Number(it.price) || 0) * discRatio;
        const rate = Number(it.gst) || 0;
        // Medicine retail MRP includes GST: extract inclusive tax portion (gross * rate / (100 + rate))
        const lineTax = rate > 0 ? (lineGross * rate) / (100 + rate) : 0;
        const lineTaxable = lineGross - lineTax;
        invTaxable += lineTaxable;
        computedTax += lineTax;
        if (!slabMap.has(rate)) {
          slabMap.set(rate, { rate, taxableValue: 0, cgst: 0, sgst: 0, totalTax: 0, invoiceCount: 0, itemCount: 0 });
        }
        const entry = slabMap.get(rate)!;
        entry.taxableValue += lineTaxable;
        entry.cgst += lineTax / 2;
        entry.sgst += lineTax / 2;
        entry.totalTax += lineTax;
        entry.itemCount += 1;
        invSlabs.add(rate);
      }
      if (!inv.taxAmount && computedTax > 0) invTax = computedTax;
    } else {
      invTaxable = Math.max(0, (Number(inv.subtotal) || 0) - (Number(inv.discount) || 0));
      slabMap.get(0)!.taxableValue += invTaxable;
      invSlabs.add(0);
    }
    invSlabs.forEach((rate) => {
      const e = slabMap.get(rate);
      if (e) e.invoiceCount += 1;
    });

    totalTaxableOutward += invTaxable;
    totalOutputTax += invTax;
    totalDiscountOutward += Number(inv.discount) || 0;
    totalGrossSales += Number(inv.total) || invTaxable + invTax;

    return {
      id: inv.id,
      number: inv.number || inv.id,
      date: inv.date,
      patientName: inv.patientName || "Walk-in Customer",
      taxableValue: r2(invTaxable),
      cgst: r2(invTax / 2),
      sgst: r2(invTax / 2),
      taxAmount: r2(invTax),
      total: r2(Number(inv.total) || invTaxable + invTax),
      paymentMethod: inv.paymentMethod || "cash",
    };
  });

  let totalInwardTaxable = 0;
  let totalInputItc = 0;
  const purchaseItcRegister = grnList.map((g) => {
    const taxable = Math.max(0, (Number(g.subtotal) || 0) - (Number(g.agencyDiscountAmt) || 0) - (Number(g.specialDiscount) || 0));
    const tax = Number(g.taxAmount) || 0;
    totalInwardTaxable += taxable;
    totalInputItc += tax;
    return {
      id: g.id,
      grnNumber: g.number || g.id,
      invoiceNumber: g.invoiceNumber || "—",
      supplierName: g.supplierName || "Supplier",
      date: g.date,
      taxableValue: r2(taxable),
      cgst: r2(tax / 2),
      sgst: r2(tax / 2),
      itcAmount: r2(tax),
      total: r2(Number(g.total) || taxable + tax),
    };
  });

  return {
    gstr3b: {
      outwardTaxableSupplies: r2(totalTaxableOutward),
      outputCgst: r2(totalOutputTax / 2),
      outputSgst: r2(totalOutputTax / 2),
      totalOutputGst: r2(totalOutputTax),
      totalDiscount: r2(totalDiscountOutward),
      totalGrossSales: r2(totalGrossSales),
      inwardTaxablePurchases: r2(totalInwardTaxable),
      eligibleInputItc: r2(totalInputItc),
      inputCgst: r2(totalInputItc / 2),
      inputSgst: r2(totalInputItc / 2),
      netGstPayable: r2(Math.max(0, totalOutputTax - totalInputItc)),
      itcCarryForward: r2(Math.max(0, totalInputItc - totalOutputTax)),
      invoiceCount: invList.length,
      approvedGrnCount: grnList.length,
    },
    slabs: Array.from(slabMap.values())
      .sort((a, b) => a.rate - b.rate)
      .map((s) => ({
        ...s,
        taxableValue: r2(s.taxableValue),
        cgst: r2(s.cgst),
        sgst: r2(s.sgst),
        totalTax: r2(s.totalTax),
      })),
    outwardInvoices,
    purchaseItcRegister,
  };
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

const DEFAULT_VERCEL_URL = "https://curatech-multi-branch.vercel.app";
const INSTALLER_CDN_BASE = (import.meta.env.VITE_INSTALLER_BASE_URL || "").replace(/\/+$/, "");

interface DesktopReleaseItem {
  id: string;
  platform: string;
  badge: string;
  size: string;
  filename?: string;
  downloadUrl?: string;
  ready?: boolean;
  source?: string;
  description: string;
  actionType: "pwa" | "installer";
}

export const SupportUtilities: React.FC = () => {
  const { data, currentUser, currentBranch, viewBranchId, branchProfiles, flags, log } = useStore();

  const showLiveChat = flags.utilLiveChat !== false;
  const showWhatsapp = flags.utilWhatsapp !== false;
  const showNativeApps = flags.utilNativeApps !== false;
  const showGstFiling = flags.utilGstFiling !== false;

  // Active branch/store context for WhatsApp prefill & GST scoping
  const activeBranchId = useMemo(() => {
    if (flags.multiBranch === false) return data.branches[0]?.id || "br_main";
    if (viewBranchId) return viewBranchId;
    if (currentUser?.branchId) return currentUser.branchId;
    if (currentBranch?.id) return currentBranch.id;
    return "";
  }, [flags.multiBranch, viewBranchId, currentUser?.branchId, currentBranch?.id, data.branches]);

  const activeStoreName = useMemo(() => {
    const bId = activeBranchId || data.branches[0]?.id || "br_main";
    const bp = branchProfiles[bId];
    const br = data.branches.find((b) => b.id === bId);
    return bp?.name || br?.storeName || br?.name || "CuraTech Pharmacy";
  }, [activeBranchId, branchProfiles, data.branches]);

  const activeGstNumber = useMemo(() => {
    const bId = activeBranchId || data.branches[0]?.id || "br_main";
    const bp = branchProfiles[bId];
    const br = data.branches.find((b) => b.id === bId);
    return bp?.gstNumber || br?.gstNumber || "";
  }, [activeBranchId, branchProfiles, data.branches]);

  // ── 1. WhatsApp Helpdesk URL (+91 89407 12139) ─────────────────────────
  const launchWhatsAppHelpdesk = (customNote?: string) => {
    if (!showWhatsapp) return;
    const lines = [
      "Hello CuraTech Pharmacy Support,",
      `Store: ${activeStoreName}`,
      `User: ${currentUser?.name || "Staff"} (${currentUser?.role || "staff"})`,
      customNote ? `Issue: ${customNote}` : "Need urgent troubleshooting assistance.",
    ];
    const url = `https://wa.me/${WHATSAPP_HELPDESK_DIGITS}?text=${encodeURIComponent(lines.join("\n"))}`;
    window.open(url, "_blank", "noopener,noreferrer");
    log("SUPPORT_WHATSAPP", `Opened WhatsApp Helpdesk (${WHATSAPP_HELPDESK_DISPLAY})`);
  };

  // ── 2. Live Chat & Knowledge Base Modal State ───────────────────────────
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [kbFilter, setKbFilter] = useState("");
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: "welcome",
      sender: "bot",
      text: "Welcome to CuraTech Live Support! Type a question or select a guide below to view step-by-step pharmacy workflows (GRN entries, sales orders, batch stock, GST filings).",
      suggestions: [
        "How to perform GRN entry?",
        "How to generate a sales order?",
        "How to add batch stock in inventory?",
        "How to inspect GST filings?",
      ],
      time: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
    },
  ]);
  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (chatOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, chatOpen]);

  const sendChatQuery = async (textOverride?: string) => {
    const q = (textOverride ?? chatInput).trim();
    if (!q || chatLoading) return;
    const nowTime = new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });

    setMessages((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, sender: "user", text: q, time: nowTime },
    ]);
    if (!textOverride) setChatInput("");
    setChatLoading(true);

    let botReply = matchLocalKb(q);
    try {
      const res = await fetch("/api/support/chat", {
        method: "POST",
        headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          message: q,
          userRole: currentUser?.role || "staff",
          branchName: activeStoreName,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        if (json?.success) {
          botReply = {
            answer: json.primaryArticle?.summary || json.answer || botReply.answer,
            primaryArticle: json.primaryArticle || botReply.primaryArticle,
            articles: Array.isArray(json.articles) ? json.articles : botReply.articles,
            suggestions: Array.isArray(json.suggestions) ? json.suggestions : botReply.suggestions,
          };
        }
      }
    } catch {
      // Seamless local KB fallback already populated
    } finally {
      setMessages((prev) => [
        ...prev,
        {
          id: `b_${Date.now() + 1}`,
          sender: "bot",
          text: botReply.answer,
          article: botReply.primaryArticle,
          suggestions: botReply.suggestions,
          time: new Date().toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
      setChatLoading(false);
    }
  };

  const filteredKbArticles = useMemo(() => {
    const q = kbFilter.trim().toLowerCase();
    if (!q) return LOCAL_KB;
    return LOCAL_KB.filter(
      (a) =>
        a.title.toLowerCase().includes(q) ||
        a.summary.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.keywords.some((k) => k.includes(q))
    );
  }, [kbFilter]);

  // ── 3. Desktop & Mobile Application Download Portal State ───────────────
  const [desktopOpen, setDesktopOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [desktopReleases, setDesktopReleases] = useState<DesktopReleaseItem[]>([]);
  const [desktopLoading, setDesktopLoading] = useState(false);
  const [binaryAlert, setBinaryAlert] = useState<string | null>(null);
  const [portalUrl, setPortalUrl] = useState<string>(() => {
    if (typeof window !== "undefined" && window.location.hostname.includes("vercel.app")) {
      return window.location.origin;
    }
    return DEFAULT_VERCEL_URL;
  });

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", handler);
    return () => window.removeEventListener("beforeinstallprompt", handler);
  }, []);

  const buildFallbackNativeReleases = (
    appUrl: string,
    assets: { name?: string; size?: number; browser_download_url?: string }[] = []
  ): DesktopReleaseItem[] => {
    const findExt = (ext: string) =>
      assets.find((a) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(ext) && a.browser_download_url);
    const fmtSz = (bytes: number | undefined, fb: string) => (bytes && bytes > 0 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : fb);
    const exe = findExt(".exe");
    const msi = findExt(".msi");
    const dmg = findExt(".dmg");
    const deb = findExt(".deb");
    const rpm = findExt(".rpm");
    const apk = findExt(".apk");

    const cdnOrAsset = (asset: { name?: string; browser_download_url?: string } | undefined, defaultName: string) => {
      if (asset?.browser_download_url) return { url: asset.browser_download_url, ready: true, name: asset.name || defaultName };
      if (INSTALLER_CDN_BASE) return { url: `${INSTALLER_CDN_BASE}/${encodeURIComponent(defaultName)}`, ready: true, name: defaultName };
      return { url: "", ready: false, name: defaultName };
    };

    const rExe = cdnOrAsset(exe, "CuraTech-Pharmacy-Setup-1.0.0-x64.exe");
    const rMsi = cdnOrAsset(msi, "CuraTech-Pharmacy-Setup-1.0.0-x64.msi");
    const rDmg = cdnOrAsset(dmg, "CuraTech-Pharmacy-1.0.0-arm64.dmg");
    const rDeb = cdnOrAsset(deb, "CuraTech-Pharmacy-1.0.0-amd64.deb");
    const rRpm = cdnOrAsset(rpm, "CuraTech-Pharmacy-1.0.0-x86_64.rpm");
    const rApk = cdnOrAsset(apk, "CuraTech-Pharmacy-v1.0.0.apk");

    return [
      {
        id: "windows-exe",
        platform: "Windows 10 / 11 — Setup (.exe)",
        badge: "Electron · Win64",
        size: fmtSz(exe?.size, "NSIS Installer"),
        filename: rExe.name,
        downloadUrl: rExe.url,
        ready: rExe.ready,
        description: "Standalone Electron desktop wrapper for your Vercel web portal with window isolation, taskbar icon, and system tray.",
        actionType: "installer",
      },
      {
        id: "windows-msi",
        platform: "Windows 10 / 11 — Enterprise (.msi)",
        badge: "Electron · MSI",
        size: fmtSz(msi?.size, "MSI Package"),
        filename: rMsi.name,
        downloadUrl: rMsi.url,
        ready: rMsi.ready,
        description: "Per-machine Windows Installer package for silent multi-counter deployment.",
        actionType: "installer",
      },
      {
        id: "macos-dmg",
        platform: "macOS — Apple Silicon & Intel (.dmg)",
        badge: "Electron · macOS",
        size: fmtSz(dmg?.size, "macOS DMG"),
        filename: rDmg.name,
        downloadUrl: rDmg.url,
        ready: rDmg.ready,
        description: "Native macOS Electron application bundle with Dock badge and system tray integration.",
        actionType: "installer",
      },
      {
        id: "linux-deb",
        platform: "Linux — Ubuntu / Debian (.deb)",
        badge: "Electron · DEB",
        size: fmtSz(deb?.size, "Debian Package"),
        filename: rDeb.name,
        downloadUrl: rDeb.url,
        ready: rDeb.ready,
        description: "Native Debian package for Ubuntu and Debian pharmacy workstations.",
        actionType: "installer",
      },
      {
        id: "linux-rpm",
        platform: "Linux — Fedora / RHEL (.rpm)",
        badge: "Electron · RPM",
        size: fmtSz(rpm?.size, "RPM Package"),
        filename: rRpm.name,
        downloadUrl: rRpm.url,
        ready: rRpm.ready,
        description: "Native RPM package automated for Fedora, Rocky Linux & RHEL workstations.",
        actionType: "installer",
      },
      {
        id: "android-apk",
        platform: "Android — Native App (.apk)",
        badge: "Capacitor · APK",
        size: fmtSz(apk?.size, "Android APK"),
        filename: rApk.name,
        downloadUrl: rApk.url,
        ready: rApk.ready,
        description: "Native Android APK compiled via Capacitor sharing full Firebase cloud sync and billing workflows.",
        actionType: "installer",
      },
      {
        id: "pwa-browser",
        platform: "Web / iOS Safari / Chrome App",
        badge: "Vercel Live",
        size: "Instant Launch",
        downloadUrl: appUrl,
        ready: true,
        description: "Run directly via your live Vercel web link or install to iOS Home Screen / Chrome App.",
        actionType: "pwa",
      },
    ];
  };

  const probeStaticPublicDownloads = async (items: DesktopReleaseItem[]): Promise<DesktopReleaseItem[]> => {
    if (typeof window === "undefined" || !/^https?:$/i.test(window.location.protocol)) {
      return items;
    }
    const candidateMap: Record<string, string[]> = {
      "windows-exe": ["CuraTech-Pharmacy-Setup-1.0.0-x64.exe", "CuraTech-Pharmacy-Setup-1.0.0.exe", "CuraTech-Setup-1.0.0.exe"],
      "windows-msi": ["CuraTech-Pharmacy-Setup-1.0.0-x64.msi", "CuraTech-Pharmacy-Setup-1.0.0.msi"],
      "macos-dmg": ["CuraTech-Pharmacy-1.0.0-arm64.dmg", "CuraTech-Pharmacy-1.0.0-x64.dmg", "CuraTech-Pharmacy-1.0.0.dmg", "CuraTech-1.0.0.dmg"],
      "linux-deb": ["CuraTech-Pharmacy-1.0.0-amd64.deb", "CuraTech-Pharmacy-1.0.0-x64.deb"],
      "linux-rpm": ["CuraTech-Pharmacy-1.0.0-x86_64.rpm", "CuraTech-Pharmacy-1.0.0-x64.rpm"],
      "android-apk": ["CuraTech-Pharmacy-v1.0.0.apk", "CuraTech-v1.0.apk", "CuraTech-Pharmacy.apk"],
    };

    return Promise.all(
      items.map(async (item) => {
        if (item.actionType !== "installer" || item.ready) return item;
        const candidates = candidateMap[item.id] || (item.filename ? [item.filename] : []);
        for (const fname of candidates) {
          try {
            const url = `/downloads/${encodeURIComponent(fname)}`;
            const headRes = await fetch(url, { method: "HEAD" });
            const ct = (headRes.headers.get("content-type") || "").toLowerCase();
            const len = Number(headRes.headers.get("content-length") || 0);
            if (headRes.ok && !ct.includes("text/html") && len >= 1024) {
              return {
                ...item,
                filename: fname,
                downloadUrl: url,
                size: `${(len / (1024 * 1024)).toFixed(1)} MB`,
                ready: true,
                source: "vercel-public",
              };
            }
          } catch {
            // Continue probing next candidate
          }
        }
        return item;
      })
    );
  };

  const openDesktopPortal = async () => {
    if (!showNativeApps) return;
    setBinaryAlert(null);
    setDesktopOpen(true);
    setDesktopLoading(true);
    const currentHrefOrigin =
      typeof window !== "undefined" && /^https?:$/i.test(window.location.protocol)
        ? window.location.origin
        : DEFAULT_VERCEL_URL;
    const activeOrigin = window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? DEFAULT_VERCEL_URL
      : currentHrefOrigin;
    setPortalUrl(activeOrigin);
    try {
      const res = await fetch(`/api/support/desktop-releases?origin=${encodeURIComponent(currentHrefOrigin)}`);
      if (res.ok && res.headers.get("content-type")?.includes("application/json")) {
        const json = await res.json();
        if (Array.isArray(json.releases) && json.releases.length > 0) {
          const safeAppUrl = sanitizeSafeUrl(json.appUrl, { allowDataImage: false, allowDataPdf: false, allowHttps: true });
          if (safeAppUrl) setPortalUrl(safeAppUrl);
          const resolved = await probeStaticPublicDownloads(json.releases);
          setDesktopReleases(resolved);
          if (json.blobConfigured === false && resolved.every((r) => r.actionType !== "installer" || !r.ready)) {
            setBinaryAlert(
              "Cloud package storage is not configured on this server deployment yet. Ask your administrator to configure Vercel Blob storage credentials and redeploy."
            );
          }
          setDesktopLoading(false);
          return;
        }
      }
    } catch {
      // Fall back to probing locally hosted static packages
    }

    const resolved = await probeStaticPublicDownloads(buildFallbackNativeReleases(activeOrigin));
    setDesktopReleases(resolved);
    setDesktopLoading(false);
  };

  const handleDesktopAction = async (item: DesktopReleaseItem) => {
    setBinaryAlert(null);
    if (item.actionType === "pwa") {
      if (installPrompt) {
        await installPrompt.prompt();
        const choice = await installPrompt.userChoice;
        if (choice.outcome === "accepted") {
          flashToast("CuraTech App installed", "ok");
          setInstallPrompt(null);
        }
        return;
      }
      flashToast("Use browser menu -> 'Install CuraTech' (Desktop) or Share -> 'Add to Home Screen' (iOS)", "ok");
      return;
    }

    if (!item.ready || !item.downloadUrl) {
      const msg = `Pre-compiled package "${item.filename}" has not been published to the download host yet. Install immediately via "Web / iOS Safari / Chrome App" below, or publish the CI build artifacts / Vercel Blob URLs to activate 1-click download.`;
      setBinaryAlert(msg);
      flashToast(`${item.filename} not yet hosted on server`, "warn");
      return;
    }

    // Trigger direct in-browser file download without navigating away to external repository pages
    const a = document.createElement("a");
    a.href = item.downloadUrl;
    if (item.filename) a.download = item.filename;
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
    flashToast(`Downloading ${item.filename || item.platform}...`, "ok");
    log("DESKTOP_PORTAL_DOWNLOAD", item.filename || item.id);
  };

  // ── 4. GST Filing Utility State & Sync ──────────────────────────────────
  const [gstOpen, setGstOpen] = useState(false);
  const [gstPeriodPreset, setGstPeriodPreset] = useState<"this_month" | "last_month" | "quarter" | "all" | "custom">("this_month");
  const [gstFrom, setGstFrom] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  });
  const toLocalYmd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  const [gstTo, setGstTo] = useState(() => todayLocal());
  const [gstTab, setGstTab] = useState<"slabs" | "gstr1" | "itc">("slabs");
  const [gstServerSummary, setGstServerSummary] = useState<GstSummaryData | null>(null);
  const [gstSyncing, setGstSyncing] = useState(false);

  const applyGstPreset = (preset: typeof gstPeriodPreset) => {
    setGstPeriodPreset(preset);
    const now = new Date();
    if (preset === "this_month") {
      setGstFrom(`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`);
      setGstTo(toLocalYmd(now));
    } else if (preset === "last_month") {
      const firstLast = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const endLast = new Date(now.getFullYear(), now.getMonth(), 0);
      setGstFrom(toLocalYmd(firstLast));
      setGstTo(toLocalYmd(endLast));
    } else if (preset === "quarter") {
      const qMonth = Math.floor(now.getMonth() / 3) * 3;
      const startQ = new Date(now.getFullYear(), qMonth, 1);
      setGstFrom(toLocalYmd(startQ));
      setGstTo(toLocalYmd(now));
    } else if (preset === "all") {
      setGstFrom("");
      setGstTo("");
    }
  };

  const localGstSummary = useMemo(
    () => computeLocalGstSummary(data.invoices, data.grns, gstFrom, gstTo, activeBranchId),
    [data.invoices, data.grns, gstFrom, gstTo, activeBranchId]
  );

  // Quick snapshot for the Settings summary row (current month)
  const currentMonthSnapshot = useMemo(() => {
    const now = new Date();
    const start = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
    const end = toLocalYmd(now);
    return computeLocalGstSummary(data.invoices, data.grns, start, end, activeBranchId).gstr3b;
  }, [data.invoices, data.grns, activeBranchId]);

  useEffect(() => {
    if (!gstOpen) return;
    let cancelled = false;
    setGstSyncing(true);
    fetch("/api/gst/summary", {
      method: "POST",
      headers: getSessionAuthHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        invoices: data.invoices,
        grns: data.grns,
        from: gstFrom,
        to: gstTo,
        branchId: activeBranchId,
      }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (!cancelled && json?.success && json.gstr3b) {
          setGstServerSummary({
            gstr3b: json.gstr3b,
            slabs: json.slabs,
            outwardInvoices: json.outwardInvoices,
            purchaseItcRegister: json.purchaseItcRegister,
          });
        }
      })
      .catch(() => {
        // Fallback to localGstSummary cleanly
      })
      .finally(() => {
        if (!cancelled) setGstSyncing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [gstOpen, data.invoices, data.grns, gstFrom, gstTo, activeBranchId]);

  const gstView = gstServerSummary || localGstSummary;

  const exportGstr1Csv = () => {
    const rows: (string | number)[][] = [
      ["Invoice No", "Date", "Patient / Customer", "Payment", "Taxable Value", "CGST", "SGST", "Total GST", "Invoice Total"],
      ...gstView.outwardInvoices.map((inv) => [
        inv.number,
        fmtDate(inv.date),
        inv.patientName,
        inv.paymentMethod.toUpperCase(),
        inv.taxableValue.toFixed(2),
        inv.cgst.toFixed(2),
        inv.sgst.toFixed(2),
        inv.taxAmount.toFixed(2),
        inv.total.toFixed(2),
      ]),
    ];
    downloadCSV(`curatech-gstr1-${gstFrom || "all"}-to-${gstTo || "now"}.csv`, rows);
    log("GST_EXPORT_CSV", `Exported GSTR-1 (${gstView.outwardInvoices.length} invoices)`);
  };

  const exportGstr3bJson = () => {
    downloadJSON(`curatech-gstr3b-${gstFrom || "all"}-to-${gstTo || "now"}.json`, {
      gstin: activeGstNumber || "UNREGISTERED",
      tradeName: activeStoreName,
      period: { from: gstFrom || "Beginning", to: gstTo || "Today" },
      generatedAt: new Date().toISOString(),
      gstr3b: gstView.gstr3b,
      slabBreakdown: gstView.slabs,
    });
    log("GST_EXPORT_JSON", "Exported GSTR-3B statutory JSON summary");
  };

  const exportGstPdf = () => {
    downloadPDF({
      filename: `curatech-gst-filing-${gstFrom || "all"}-to-${gstTo || "now"}.pdf`,
      title: "GST Filing Summary (GSTR-1 & GSTR-3B)",
      subtitle: `${activeStoreName}${activeGstNumber ? ` · GSTIN: ${activeGstNumber}` : ""} · Period: ${gstFrom || "Beginning"} to ${gstTo || "Today"}`,
      columns: ["GST Slab", "Taxable Value", "CGST", "SGST", "Total Output Tax", "Invoices", "Line Items"],
      rows: gstView.slabs.map((s) => [
        `${s.rate}%`,
        `Rs. ${s.taxableValue.toFixed(2)}`,
        `Rs. ${s.cgst.toFixed(2)}`,
        `Rs. ${s.sgst.toFixed(2)}`,
        `Rs. ${s.totalTax.toFixed(2)}`,
        String(s.invoiceCount),
        String(s.itemCount),
      ]),
      footer: [
        { label: "Outward Taxable Supplies", value: `Rs. ${gstView.gstr3b.outwardTaxableSupplies.toFixed(2)}` },
        { label: "Total Output GST", value: `Rs. ${gstView.gstr3b.totalOutputGst.toFixed(2)}` },
        { label: "Eligible Purchase ITC (Approved GRNs)", value: `Rs. ${gstView.gstr3b.eligibleInputItc.toFixed(2)}` },
        { label: "Net GST Payable", value: `Rs. ${gstView.gstr3b.netGstPayable.toFixed(2)}` },
      ],
    });
    log("GST_EXPORT_PDF", "Exported GST Filing PDF report");
  };

  if (!showLiveChat && !showWhatsapp && !showNativeApps && !showGstFiling) {
    return null;
  }

  return (
    <>
      {/* Support & Operational Utilities — accessible to ALL user roles */}
      <Card>
        <CardBody className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
            <div>
              <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Support & Operational Utilities
              </div>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Instant access to guided pharmacy workflows, WhatsApp helpdesk, desktop client deployment, and statutory GST filing tools.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-900/30 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 shrink-0 self-start">
              All Roles
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {/* 1. Live Chat & Knowledge Base */}
            {showLiveChat && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-4 flex flex-col justify-between gap-3 hover:border-sky-300 dark:hover:border-sky-700 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-sky-50 dark:bg-sky-900/40 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 border border-sky-100 dark:border-sky-800">
                  <MessageSquareText className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">Live Chat & Knowledge Base</div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Interactive helpdesk with step-by-step guides for GRN entries, sales orders, and batch inventory.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setChatOpen(true);
                      void sendChatQuery("How to perform GRN entry?");
                    }}
                    className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-sky-400 hover:text-sky-600 transition"
                  >
                    GRN Guide
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setChatOpen(true);
                      void sendChatQuery("How to generate a sales order?");
                    }}
                    className="text-[11px] font-medium px-2 py-0.5 rounded-md bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 text-slate-600 dark:text-slate-300 hover:border-sky-400 hover:text-sky-600 transition"
                  >
                    Sales Order Guide
                  </button>
                </div>
                <Button size="sm" onClick={() => setChatOpen(true)}>
                  Open Live Chat
                </Button>
              </div>
            </div>
            )}

            {/* 2. WhatsApp Helpdesk (+91 89407 12139) */}
            {showWhatsapp && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-4 flex flex-col justify-between gap-3 hover:border-emerald-300 dark:hover:border-emerald-700 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 border border-emerald-100 dark:border-emerald-800">
                  <MessageCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">WhatsApp Helpdesk</div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Direct priority escalation line for urgent billing, printer, or stock troubleshooting without manual dialing.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 px-2.5 py-1 rounded-lg">
                  {WHATSAPP_HELPDESK_DISPLAY}
                </span>
                <Button variant="success" size="sm" onClick={() => launchWhatsAppHelpdesk()}>
                  Message Support <ExternalLink className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
            )}

            {/* 3. Desktop & Mobile Application Download Portal */}
            {showNativeApps && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-4 flex flex-col justify-between gap-3 hover:border-sky-300 dark:hover:border-sky-700 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-900/40 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0 border border-indigo-100 dark:border-indigo-800">
                  <MonitorDown className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">Native Apps & Web Portal</div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Download Electron desktop installers (.exe, .msi, .dmg, .deb, .rpm), Android APK, or open the Vercel web portal.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Win / Mac / Linux / Android / Vercel
                </span>
                <Button variant="secondary" size="sm" onClick={() => void openDesktopPortal()}>
                  Download Portal <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
            )}

            {/* 4. GST Filing Utility */}
            {showGstFiling && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/60 dark:bg-slate-800/40 p-4 flex flex-col justify-between gap-3 hover:border-amber-300 dark:hover:border-amber-700 transition-colors">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 dark:bg-amber-900/40 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0 border border-amber-100 dark:border-amber-800">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="font-semibold text-sm text-slate-800 dark:text-slate-100">GST Filing Utility</div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed">
                    Inspect statutory GSTR-1 outward sales, GSTR-3B summaries, approved GRN Input Tax Credit, and export tax returns.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70 dark:border-slate-700/70">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                  Month Net: <b className="text-slate-800 dark:text-slate-100">{fmtCurrency(currentMonthSnapshot.netGstPayable)}</b>
                </span>
                <Button variant="secondary" size="sm" onClick={() => setGstOpen(true)}>
                  Inspect GST Filings <ChevronRight className="w-3.5 h-3.5" />
                </Button>
              </div>
            </div>
            )}
          </div>
        </CardBody>
      </Card>

      {/* ── MODAL 1: Live Chat & Integrated Knowledge Base ─────────────────── */}
      <Modal open={chatOpen && showLiveChat} onClose={() => setChatOpen(false)} title="CuraTech Live Support & Knowledge Base" size="lg">
        <div className="grid grid-cols-1 lg:grid-cols-[1.35fr_0.95fr] gap-4 min-h-0">
          {/* Conversational Window */}
          <div className="flex flex-col border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-slate-50/50 dark:bg-slate-900/40 h-[46vh] min-h-[260px] lg:h-[470px]">
            <div className="px-4 py-2.5 bg-white dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">CuraTech Support Desk</span>
              </div>
              {showWhatsapp && (
              <button
                type="button"
                onClick={() => launchWhatsAppHelpdesk("Escalated from Live Chat")}
                className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
              >
                <MessageCircle className="w-3.5 h-3.5" /> WhatsApp {WHATSAPP_HELPDESK_DISPLAY}
              </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
              {messages.map((m) => (
                <div key={m.id} className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}>
                  <div
                    className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm shadow-xs ${
                      m.sender === "user"
                        ? "bg-sky-600 text-white rounded-br-sm"
                        : "bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-bl-sm"
                    }`}
                  >
                    <p className="leading-relaxed">{m.text}</p>

                    {m.article && (
                      <div className="mt-2.5 rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/30 p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-sky-800 dark:text-sky-300">{m.article.title}</span>
                          <Badge tone="blue">{m.article.category}</Badge>
                        </div>
                        <ol className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside">
                          {m.article.steps.map((step, i) => (
                            <li key={i} className="leading-relaxed">{step}</li>
                          ))}
                        </ol>
                      </div>
                    )}

                    {m.suggestions && m.suggestions.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mt-2.5">
                        {m.suggestions.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => void sendChatQuery(s)}
                            className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-sky-100 hover:text-sky-700 dark:hover:bg-sky-900/50 transition"
                          >
                            {s}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                  <span className="text-[10px] text-slate-400 mt-1 px-1">{m.time}</span>
                </div>
              ))}
              {chatLoading && (
                <div className="text-xs text-slate-400 italic px-2">Searching Knowledge Base...</div>
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendChatQuery();
              }}
              className="p-2.5 bg-white dark:bg-slate-800 border-t border-slate-200 dark:border-slate-700 flex items-center gap-2"
            >
              <Input
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Ask e.g. 'How to enter GRN?' or 'Generate sales order'..."
                className="flex-1"
              />
              <Button type="submit" size="sm" disabled={!chatInput.trim() || chatLoading}>
                <Send className="w-4 h-4" />
              </Button>
            </form>
          </div>

          {/* Integrated Knowledge Base Browser */}
          <div className="flex flex-col border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden bg-white dark:bg-slate-800 h-[40vh] min-h-[220px] lg:h-[470px]">
            <div className="p-3 border-b border-slate-200 dark:border-slate-700 space-y-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                <BookOpen className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Knowledge Base & FAQs
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <Input
                  value={kbFilter}
                  onChange={(e) => setKbFilter(e.target.value)}
                  placeholder="Filter guides (GRN, Sales, GST)..."
                  className="pl-8 py-1.5 text-xs"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2">
              {filteredKbArticles.map((art) => (
                <button
                  key={art.id}
                  type="button"
                  onClick={() => void sendChatQuery(art.title)}
                  className="w-full text-left p-3 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-sky-300 dark:hover:border-sky-700 hover:bg-sky-50/40 dark:hover:bg-sky-950/20 transition group"
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-sky-600 dark:text-sky-400">
                      {art.category}
                    </span>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-sky-600 transition" />
                  </div>
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">{art.title}</div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">{art.summary}</p>
                </button>
              ))}
              {filteredKbArticles.length === 0 && (
                <div className="text-center text-xs text-slate-400 py-8">No guides match "{kbFilter}"</div>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {/* ── MODAL 2: Native Desktop, Mobile & Vercel Portal ──────────────── */}
      <Modal open={desktopOpen && showNativeApps} onClose={() => setDesktopOpen(false)} title="CuraTech Native Apps & Vercel Portal" size="lg">
        <div className="space-y-4">
          {/* Live Vercel Web Portal Access Banner */}
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/20 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <Globe className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300">
                  Live Vercel Web Portal
                </div>
                <a
                  href={portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs sm:text-sm font-semibold text-sky-700 dark:text-sky-300 hover:underline break-all"
                >
                  {portalUrl}
                </a>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  navigator.clipboard?.writeText(portalUrl);
                  flashToast("Vercel link copied", "ok");
                }}
              >
                <Copy className="w-3.5 h-3.5" /> Copy Link
              </Button>
              <Button
                size="sm"
                variant="success"
                onClick={() => window.open(portalUrl, "_blank", "noopener,noreferrer")}
              >
                Open <ExternalLink className="w-3.5 h-3.5" />
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/20 p-3.5 flex items-start gap-3">
            <Laptop className="w-5 h-5 text-sky-600 dark:text-sky-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Desktop installers wrap your hosted Vercel portal in an isolated <b>Electron</b> window with native taskbar icon and system tray support. Mobile Android packages compile natively via <b>Capacitor</b> while sharing the same backend.
            </div>
          </div>

          {binaryAlert && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30 p-3 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
              <b>Package Pending Publication:</b> {binaryAlert}
            </div>
          )}

          {desktopLoading ? (
            <div className="py-8 text-center text-sm text-slate-500">Checking native installer packages...</div>
          ) : (
            <div className="space-y-2.5">
              {desktopReleases.map((rel) => (
                <div
                  key={rel.id}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white dark:bg-slate-800"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-sm text-slate-800 dark:text-slate-100">{rel.platform}</span>
                      <Badge tone={rel.actionType === "pwa" ? "green" : rel.ready ? "blue" : "amber"}>{rel.badge}</Badge>
                      <span className="text-[11px] text-slate-400">{rel.size}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{rel.description}</p>
                  </div>
                  <Button
                    size="sm"
                    variant={rel.actionType === "pwa" ? "primary" : "secondary"}
                    onClick={() => void handleDesktopAction(rel)}
                    className="shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {rel.actionType === "pwa"
                      ? installPrompt
                        ? "Install App"
                        : "Web / iOS Guide"
                      : "Download"}
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-300">
            <div className="font-semibold text-slate-800 dark:text-slate-100 flex items-center gap-1.5">
              <Smartphone className="w-4 h-4 text-sky-600" /> iOS Responsive Web App & Browser Install
            </div>
            <p>
              <b>iPhone / iPad (Safari):</b> Open <b>{portalUrl}</b> in Safari, tap Share &rarr; <b>Add to Home Screen</b> for full-screen safe-area responsive view. <b>Chrome / Edge Desktop:</b> Click the Install icon in the address bar.
            </p>
            <div className="pt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              Automated builds (.exe, .msi, .dmg, .deb, .rpm, .apk) run via GitHub Actions on release tags.
            </div>
          </div>
        </div>
      </Modal>

      {/* ── MODAL 3: GST Filing Utility (GSTR-1 / GSTR-3B) ────────────────── */}
      <Modal open={gstOpen && showGstFiling} onClose={() => setGstOpen(false)} title="Statutory GST Filing Utility (GSTR-1 & GSTR-3B)" size="xl">
        <div className="space-y-4">
          {/* Header Metadata & Period Controls */}
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-700">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-slate-800 dark:text-slate-100">{activeStoreName}</span>
                <Badge tone={activeGstNumber ? "green" : "amber"}>
                  {activeGstNumber ? `GSTIN: ${activeGstNumber}` : "GSTIN Not Configured"}
                </Badge>
                {gstSyncing && <Badge tone="blue">Syncing server...</Badge>}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Computes outward GST liability from sales invoices and Input Tax Credit (ITC) from approved GRNs.
              </p>
            </div>

            <div className="flex flex-wrap items-end gap-2">
              <div className="flex flex-wrap gap-1">
                {[
                  { id: "this_month", label: "This Month" },
                  { id: "last_month", label: "Last Month" },
                  { id: "quarter", label: "This Quarter" },
                  { id: "all", label: "All Time" },
                ].map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyGstPreset(p.id as typeof gstPeriodPreset)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border transition ${
                      gstPeriodPreset === p.id
                        ? "bg-sky-600 text-white border-sky-600"
                        : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-sky-400"
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div>
                <Label className="mb-0.5 text-[10px]">From</Label>
                <Input
                  type="date"
                  value={gstFrom}
                  onChange={(e) => {
                    setGstPeriodPreset("custom");
                    setGstFrom(e.target.value);
                  }}
                  className="py-1 text-xs w-36"
                />
              </div>
              <div>
                <Label className="mb-0.5 text-[10px]">To</Label>
                <Input
                  type="date"
                  value={gstTo}
                  onChange={(e) => {
                    setGstPeriodPreset("custom");
                    setGstTo(e.target.value);
                  }}
                  className="py-1 text-xs w-36"
                />
              </div>
            </div>
          </div>

          {/* GSTR-3B Summary Tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/60 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Outward Taxable Sales
              </div>
              <div className="text-lg font-bold text-slate-800 dark:text-slate-100 mt-1">
                {fmtCurrency(gstView.gstr3b.outwardTaxableSupplies)}
              </div>
              <div className="text-[11px] text-slate-400 mt-0.5">{gstView.gstr3b.invoiceCount} Invoices</div>
            </div>

            <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/60 dark:bg-sky-950/20 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-300">
                Output GST (CGST + SGST)
              </div>
              <div className="text-lg font-bold text-sky-800 dark:text-sky-200 mt-1">
                {fmtCurrency(gstView.gstr3b.totalOutputGst)}
              </div>
              <div className="text-[11px] text-sky-600/80 dark:text-sky-400 mt-0.5">
                {fmtCurrency(gstView.gstr3b.outputCgst)} + {fmtCurrency(gstView.gstr3b.outputSgst)}
              </div>
            </div>

            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                Eligible Input ITC (GRN)
              </div>
              <div className="text-lg font-bold text-emerald-800 dark:text-emerald-200 mt-1">
                {fmtCurrency(gstView.gstr3b.eligibleInputItc)}
              </div>
              <div className="text-[11px] text-emerald-600/80 dark:text-emerald-400 mt-0.5">
                {gstView.gstr3b.approvedGrnCount} Approved GRNs
              </div>
            </div>

            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-300">
                Net GST Payable
              </div>
              <div className="text-lg font-bold text-amber-800 dark:text-amber-200 mt-1">
                {fmtCurrency(gstView.gstr3b.netGstPayable)}
              </div>
              <div className="text-[11px] text-amber-700/80 dark:text-amber-400 mt-0.5">
                {gstView.gstr3b.itcCarryForward > 0
                  ? `ITC Credit Bal: ${fmtCurrency(gstView.gstr3b.itcCarryForward)}`
                  : "After ITC Offset"}
              </div>
            </div>
          </div>

          {/* Sub-tabs & Exports */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1.5 bg-slate-100 dark:bg-slate-900 p-1 rounded-xl">
              {[
                { id: "slabs", label: "GST Slab Breakdown" },
                { id: "gstr1", label: `GSTR-1 Invoices (${gstView.outwardInvoices.length})` },
                { id: "itc", label: `Purchase ITC / GRN (${gstView.purchaseItcRegister.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setGstTab(t.id as typeof gstTab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    gstTab === t.id
                      ? "bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 shadow-xs"
                      : "text-slate-500 dark:text-slate-400 hover:text-slate-700"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={exportGstr1Csv}>
                <FileDown className="w-3.5 h-3.5" /> GSTR-1 CSV
              </Button>
              <Button size="sm" variant="secondary" onClick={exportGstr3bJson}>
                <FileJson className="w-3.5 h-3.5" /> GSTR-3B JSON
              </Button>
              <Button size="sm" onClick={exportGstPdf}>
                <Shield className="w-3.5 h-3.5" /> Filing PDF
              </Button>
            </div>
          </div>

          {/* Tab Content Table */}
          <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-x-auto max-h-72">
            {gstTab === "slabs" && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">GST Rate</th>
                    <th className="px-4 py-2.5 text-right">Taxable Value</th>
                    <th className="px-4 py-2.5 text-right">CGST</th>
                    <th className="px-4 py-2.5 text-right">SGST</th>
                    <th className="px-4 py-2.5 text-right">Total Tax</th>
                    <th className="px-4 py-2.5 text-right">Invoices</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {gstView.slabs.map((s) => (
                    <tr key={s.rate} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100">{s.rate}% GST</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(s.taxableValue)}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(s.cgst)}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(s.sgst)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-sky-700 dark:text-sky-300">{fmtCurrency(s.totalTax)}</td>
                      <td className="px-4 py-2.5 text-right text-slate-500">{s.invoiceCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {gstTab === "gstr1" && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">Invoice #</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5 text-right">Taxable</th>
                    <th className="px-4 py-2.5 text-right">CGST</th>
                    <th className="px-4 py-2.5 text-right">SGST</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {gstView.outwardInvoices.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No invoices in selected filing period</td></tr>
                  ) : gstView.outwardInvoices.map((inv) => (
                    <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100">{inv.number}</td>
                      <td className="px-4 py-2.5 text-slate-500">{fmtDate(inv.date)}</td>
                      <td className="px-4 py-2.5">{inv.patientName}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(inv.taxableValue)}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(inv.cgst)}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(inv.sgst)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{fmtCurrency(inv.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {gstTab === "itc" && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-700 text-slate-500 uppercase">
                  <tr>
                    <th className="px-4 py-2.5">GRN #</th>
                    <th className="px-4 py-2.5">Supplier Inv #</th>
                    <th className="px-4 py-2.5">Supplier</th>
                    <th className="px-4 py-2.5">Date</th>
                    <th className="px-4 py-2.5 text-right">Taxable</th>
                    <th className="px-4 py-2.5 text-right">ITC Tax</th>
                    <th className="px-4 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {gstView.purchaseItcRegister.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-8 text-center text-slate-400">No approved GRNs in selected filing period</td></tr>
                  ) : gstView.purchaseItcRegister.map((g) => (
                    <tr key={g.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-4 py-2.5 font-semibold text-slate-800 dark:text-slate-100">{g.grnNumber}</td>
                      <td className="px-4 py-2.5 text-slate-500">{g.invoiceNumber}</td>
                      <td className="px-4 py-2.5">{g.supplierName}</td>
                      <td className="px-4 py-2.5 text-slate-500">{fmtDate(g.date)}</td>
                      <td className="px-4 py-2.5 text-right">{fmtCurrency(g.taxableValue)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-emerald-700 dark:text-emerald-300">{fmtCurrency(g.itcAmount)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold">{fmtCurrency(g.total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </Modal>
    </>
  );
};

export default SupportUtilities;
