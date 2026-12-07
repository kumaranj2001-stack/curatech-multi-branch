import 'package:flutter/material.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/theme/app_theme.dart';
import '../audit/audit_screen.dart';
import '../billing/billing_screen.dart';
import '../dashboard/dashboard_screen.dart';
import '../directory/branches_screen.dart';
import '../directory/doctors_screen.dart';
import '../directory/patients_screen.dart';
import '../directory/suppliers_screen.dart';
import '../directory/users_screen.dart';
import '../grn/approved_grn_screen.dart';
import '../grn/grn_approvals_screen.dart';
import '../inventory/inventory_screen.dart';
import '../invoices/invoices_screen.dart';
import '../privacy/privacy_screen.dart';
import '../purchases/purchases_screen.dart';
import '../reports/reports_screen.dart';
import '../returns/returns_screen.dart';
import '../settings/settings_screen.dart';

enum AppSection {
  dashboard('Dashboard', Icons.dashboard_outlined),
  billing('New Billing', Icons.point_of_sale_outlined),
  invoices('Invoices', Icons.receipt_long_outlined),
  patients('Patients', Icons.people_outline),
  doctors('Doctors', Icons.medical_services_outlined),
  inventory('Inventory', Icons.inventory_2_outlined),
  purchases('GRN Entry', Icons.add_shopping_cart_outlined),
  grn('GRN Approvals', Icons.fact_check_outlined),
  approvedGrn('Approved GRNs', Icons.inventory_outlined),
  returns('Returns', Icons.assignment_return_outlined),
  suppliers('Suppliers', Icons.local_shipping_outlined),
  reports('Reports', Icons.bar_chart_outlined),
  audit('Audit Log', Icons.history_outlined),
  users('Users', Icons.manage_accounts_outlined),
  branches('Branches', Icons.storefront_outlined),
  settings('Settings', Icons.tune_outlined),
  privacy('Privacy Policy', Icons.shield_outlined);

  const AppSection(this.label, this.icon);
  final String label;
  final IconData icon;
}

class AppShell extends StatefulWidget {
  const AppShell({super.key, required this.store});

  final PharmacyStore store;

  @override
  State<AppShell> createState() => _AppShellState();
}

class _AppShellState extends State<AppShell> {
  AppSection _selected = AppSection.dashboard;

  List<AppSection> _visibleSections() {
    final store = widget.store;
    final user = store.currentUser;
    final role = user?.role ?? 'staff';
    final flags = store.flags;

    bool allowed(AppSection s) {
      if (!flags.grnModule &&
          (s == AppSection.purchases || s == AppSection.grn || s == AppSection.approvedGrn)) {
        return false;
      }
      if (!flags.auditEnabled && s == AppSection.audit) return false;
      if (s == AppSection.branches && (!flags.multiBranch && role != 'developer')) return false;
      if (s == AppSection.privacy && role != 'developer') return false;

      if (role == 'developer') return true;
      if (isOverseerRole(role)) {
        return s != AppSection.approvedGrn &&
            s != AppSection.audit &&
            s != AppSection.branches &&
            s != AppSection.privacy;
      }
      if (role == 'admin') {
        return s != AppSection.approvedGrn &&
            s != AppSection.audit &&
            s != AppSection.branches &&
            s != AppSection.privacy;
      }
      // staff
      return const {
        AppSection.dashboard,
        AppSection.billing,
        AppSection.invoices,
        AppSection.patients,
        AppSection.doctors,
        AppSection.inventory,
        AppSection.purchases,
        AppSection.returns,
        AppSection.settings,
      }.contains(s);
    }

    return AppSection.values.where(allowed).toList();
  }

  Widget _buildBody(AppSection section) {
    final store = widget.store;
    switch (section) {
      case AppSection.dashboard:
        return DashboardScreen(store: store, onNavigate: (s) => setState(() => _selected = s));
      case AppSection.billing:
        return BillingScreen(store: store);
      case AppSection.invoices:
        return InvoicesScreen(store: store);
      case AppSection.patients:
        return PatientsScreen(store: store);
      case AppSection.doctors:
        return DoctorsScreen(store: store);
      case AppSection.inventory:
        return InventoryScreen(store: store);
      case AppSection.purchases:
        return PurchasesScreen(store: store);
      case AppSection.grn:
        return GrnApprovalsScreen(store: store);
      case AppSection.approvedGrn:
        return ApprovedGrnScreen(store: store);
      case AppSection.returns:
        return ReturnsScreen(store: store);
      case AppSection.suppliers:
        return SuppliersScreen(store: store);
      case AppSection.reports:
        return ReportsScreen(store: store);
      case AppSection.audit:
        return AuditScreen(store: store);
      case AppSection.users:
        return UsersScreen(store: store);
      case AppSection.branches:
        return BranchesScreen(store: store);
      case AppSection.settings:
        return SettingsScreen(store: store);
      case AppSection.privacy:
        return const PrivacyScreen();
    }
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final sections = _visibleSections();
    final active = sections.contains(_selected) ? _selected : sections.first;
    final width = MediaQuery.sizeOf(context).width;
    final isDesktop = width >= 920;
    final user = store.currentUser;
    final showBranchPicker =
        isOverseerRole(user?.role) && store.flags.multiBranch && store.fullData.branches.isNotEmpty;

    final headerActions = [
      if (showBranchPicker)
        Padding(
          padding: const EdgeInsets.symmetric(vertical: 8),
          child: DropdownButtonHideUnderline(
            child: DropdownButton<String?>(
              value: store.viewBranchId,
              hint: const Text('All Branches'),
              items: [
                const DropdownMenuItem<String?>(value: null, child: Text('All Branches')),
                ...store.fullData.branches.map(
                  (b) => DropdownMenuItem<String?>(value: b.id, child: Text(b.name)),
                ),
              ],
              onChanged: store.setViewBranchId,
            ),
          ),
        ),
      IconButton(
        tooltip: 'Sync with Firestore',
        onPressed: store.cloudSyncing ? null : () => store.syncFromCloud(),
        icon: store.cloudSyncing
            ? const SizedBox(
                width: 18,
                height: 18,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : const Icon(Icons.sync, size: 20),
      ),
      IconButton(
        tooltip: 'Toggle theme',
        onPressed: store.toggleTheme,
        icon: Icon(
          store.themeMode == ThemeMode.light ? Icons.dark_mode_outlined : Icons.light_mode_outlined,
          size: 20,
        ),
      ),
      Padding(
        padding: const EdgeInsets.only(right: 8),
        child: TextButton.icon(
          onPressed: store.logout,
          icon: const Icon(Icons.logout, size: 18),
          label: Text(user?.username ?? 'Sign out'),
        ),
      ),
    ];

    final navList = ListView(
      padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 8),
      children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'CuraTech',
                style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
              ),
              Text(
                store.currentBranch?.name ?? (user?.role.toUpperCase() ?? ''),
                style: TextStyle(
                  fontSize: 11,
                  color: Theme.of(context).colorScheme.onSurface.withValues(alpha: 0.6),
                ),
              ),
            ],
          ),
        ),
        const Divider(height: 12),
        for (final item in sections)
          ListTile(
            dense: true,
            shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(8)),
            selected: item == active,
            selectedTileColor: Theme.of(context).colorScheme.primary.withValues(alpha: 0.1),
            leading: Icon(
              item.icon,
              size: 19,
              color: item == active ? Theme.of(context).colorScheme.primary : null,
            ),
            title: Text(
              item.label,
              style: TextStyle(
                fontWeight: item == active ? FontWeight.w700 : FontWeight.w500,
                fontSize: 13.5,
              ),
            ),
            onTap: () {
              setState(() => _selected = item);
              if (!isDesktop && Navigator.of(context).canPop()) {
                Navigator.of(context).pop();
              }
            },
          ),
      ],
    );

    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            Text(active.label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            const SizedBox(width: 10),
            Container(
              width: 8,
              height: 8,
              decoration: BoxDecoration(
                color: store.cloudError.isNotEmpty
                    ? AppColors.danger
                    : store.cloudReady
                        ? AppColors.success
                        : AppColors.warning,
                shape: BoxShape.circle,
              ),
            ),
          ],
        ),
        actions: headerActions,
      ),
      drawer: isDesktop ? null : Drawer(child: SafeArea(child: navList)),
      body: isDesktop
          ? Row(
              children: [
                Container(
                  width: 224,
                  decoration: BoxDecoration(
                    color: Theme.of(context).cardTheme.color,
                    border: Border(right: BorderSide(color: Theme.of(context).dividerColor)),
                  ),
                  child: navList,
                ),
                Expanded(child: _buildBody(active)),
              ],
            )
          : _buildBody(active),
    );
  }
}
