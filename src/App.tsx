import React, { useEffect, useMemo, useState } from "react";
import { StoreProvider, useStore } from "./store/store";
import { ThemeProvider } from "./store/theme";
import { isOverseer, planAllowsMultiBranch } from "./store/types";
import Login from "./pages/Login";
import Layout, { type PageId } from "./components/Layout";
import Dashboard from "./pages/Dashboard";
import Billing from "./pages/Billing";
import Invoices from "./pages/Invoices";
import Patients from "./pages/Patients";
import Doctors from "./pages/Doctors";
import Inventory from "./pages/Inventory";
import Purchases from "./pages/Purchases";
import GRN from "./pages/GRN";
import { ApprovedGrn } from "./pages/ApprovedGrn";
import SalesReturn from "./pages/SalesReturn";
import Returns from "./pages/Returns";
import Suppliers from "./pages/Suppliers";
import Reports from "./pages/Reports";
import Audit from "./pages/Audit";
import Users from "./pages/Users";
import Settings from "./pages/Settings";
import Branches from "./pages/Branches";
import Privacy from "./pages/Privacy";

const Inner: React.FC = () => {
  const { currentUser, flags, staffPlan, customStaffPlanLimits } = useStore();
  const [page, setPage] = useState<PageId>("dashboard");
  const [invoiceFocus, setInvoiceFocus] = useState<string | null>(null);
  const [inventoryFilter, setInventoryFilter] = useState<string | null>(null);

  const openInvoice = (id: string) => {
    setInvoiceFocus(id);
    setPage("invoices");
  };

  const openInventory = (filter?: string) => {
    setInventoryFilter(filter || null);
    setPage("inventory");
  };

  const resolvedPage: PageId = useMemo(() => {
    if (!currentUser) return "dashboard";
    const staffAllowed: PageId[] = ["dashboard", "billing", "invoices", "purchases", "salesReturn", "patients", "inventory"];
    if (currentUser.role === "staff" && !staffAllowed.includes(page)) return "dashboard";
    if (page === "approvedGrn" && currentUser.role !== "developer") return "dashboard";
    if (page === "audit" && currentUser.role !== "developer") return "dashboard";
    if (page === "branches" && (!isOverseer(currentUser.role) || flags.multiBranch === false || (currentUser.role !== "developer" && !planAllowsMultiBranch(staffPlan, customStaffPlanLimits)))) {
      return "dashboard";
    }
    if (page === "privacy" && currentUser.role !== "developer") return "settings";
    if (page === "users" && currentUser.role !== "admin" && !isOverseer(currentUser.role)) return "dashboard";
    if (!flags.grnModule && (page === "purchases" || page === "grn" || page === "approvedGrn")) return "dashboard";
    if (!flags.auditEnabled && page === "audit") return "dashboard";
    return page;
  }, [currentUser, page, flags.multiBranch, flags.grnModule, flags.auditEnabled, staffPlan, customStaffPlanLimits]);

  useEffect(() => {
    if (currentUser && resolvedPage !== page) {
      setPage(resolvedPage);
    }
  }, [currentUser, resolvedPage, page]);

  if (!currentUser) return <Login />;

  let content: React.ReactNode;
  switch (resolvedPage) {
    case "dashboard": content = <Dashboard setPage={setPage} onOpenInvoice={openInvoice} onOpenInventory={openInventory} />; break;
    case "billing": content = <Billing />; break;
    case "invoices": content = <Invoices focusId={invoiceFocus} onConsumeFocus={() => setInvoiceFocus(null)} />; break;
    case "patients": content = <Patients />; break;
    case "doctors": content = <Doctors />; break;
    case "inventory": content = <Inventory initialFilter={inventoryFilter as any} onConsumeFilter={() => setInventoryFilter(null)} />; break;
    case "purchases": content = <Purchases />; break;
    case "grn": content = <GRN />; break;
    case "approvedGrn": content = <ApprovedGrn />; break;
    case "salesReturn": content = <SalesReturn />; break;
    case "returns": content = <Returns />; break;
    case "suppliers": content = <Suppliers />; break;
    case "reports": content = <Reports />; break;
    case "audit": content = <Audit />; break;
    case "users": content = <Users />; break;
    case "branches": content = <Branches />; break;
    case "settings": content = <Settings />; break;
    case "privacy": content = <Privacy />; break;
    default: content = <Dashboard setPage={setPage} />;
  }

  return <Layout page={resolvedPage} setPage={setPage}>{content}</Layout>;
};

const App: React.FC = () => (
  <ThemeProvider>
    <StoreProvider>
      <Inner />
    </StoreProvider>
  </ThemeProvider>
);

export default App;
