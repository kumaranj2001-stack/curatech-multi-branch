import 'package:flutter/material.dart';
import '../../core/config/app_config.dart';
import '../../core/models/user_models.dart';
import '../../core/platform/platform_exporter.dart';
import '../../core/platform/platform_target.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../support/support_utilities_section.dart';

class SettingsScreen extends StatefulWidget {
  const SettingsScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends State<SettingsScreen> {
  final _storeNameCtrl = TextEditingController();
  final _storeGstCtrl = TextEditingController();
  final _storeAddressCtrl = TextEditingController();
  final _storePhoneCtrl = TextEditingController();
  bool _profileLoaded = false;

  @override
  void dispose() {
    _storeNameCtrl.dispose();
    _storeGstCtrl.dispose();
    _storeAddressCtrl.dispose();
    _storePhoneCtrl.dispose();
    super.dispose();
  }

  void _syncProfileFields() {
    if (_profileLoaded) return;
    final mainId = widget.store.fullData.branches.isNotEmpty
        ? widget.store.fullData.branches.first.id
        : 'br_main';
    final profile = widget.store.branchProfiles[mainId];
    final branch = widget.store.fullData.branches.where((b) => b.id == mainId).firstOrNull;
    _storeNameCtrl.text = profile?.name ?? branch?.storeName ?? branch?.name ?? '';
    _storeGstCtrl.text = profile?.gstNumber ?? branch?.gstNumber ?? '';
    _storeAddressCtrl.text = profile?.address ?? branch?.address ?? '';
    _storePhoneCtrl.text = profile?.contact ?? branch?.phone ?? '';
    _profileLoaded = true;
  }

  @override
  Widget build(BuildContext context) {
    _syncProfileFields();
    final store = widget.store;
    final role = store.currentUser?.role ?? 'staff';
    final isDev = role == 'developer';
    final flags = store.flags;
    final platform = currentPlatformTarget();

    return PageFrame(
      title: 'Settings',
      subtitle: 'Appearance, branch controls, feature toggles, and operational utilities',
      child: ListView(
        children: [
          Card(
            child: SwitchListTile(
              title: const Text('Dark Appearance'),
              subtitle: Text('Running natively on ${platform.label} (${platform.artifactKind})'),
              value: store.themeMode == ThemeMode.dark,
              onChanged: (_) => store.toggleTheme(),
            ),
          ),
          if (isDev && !flags.multiBranch) ...[
            const SizedBox(height: 14),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Text('Store Profile (Single-Store Mode)',
                        style: TextStyle(fontWeight: FontWeight.w700)),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _storeNameCtrl,
                      decoration: const InputDecoration(labelText: 'Pharmacy Display Name'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _storeGstCtrl,
                      decoration: const InputDecoration(labelText: 'GSTIN'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _storeAddressCtrl,
                      decoration: const InputDecoration(labelText: 'Registered Address'),
                    ),
                    const SizedBox(height: 10),
                    TextField(
                      controller: _storePhoneCtrl,
                      decoration: const InputDecoration(labelText: 'Phone Number'),
                    ),
                    const SizedBox(height: 12),
                    Align(
                      alignment: Alignment.centerRight,
                      child: FilledButton(
                        onPressed: () async {
                          final mainId = store.fullData.branches.isNotEmpty
                              ? store.fullData.branches.first.id
                              : 'br_main';
                          await store.saveStoreProfile(
                            mainId,
                            StoreProfile(
                              name: _storeNameCtrl.text.trim(),
                              gstNumber: _storeGstCtrl.text.trim().toUpperCase(),
                              address: _storeAddressCtrl.text.trim(),
                              contact: _storePhoneCtrl.text.trim(),
                            ),
                          );
                          if (context.mounted) showNotice(context, 'Store profile saved');
                        },
                        child: const Text('Save Store Profile'),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ],
          if (isDev) ...[
            const SizedBox(height: 14),
            _FeatureControlsCard(store: store),
            const SizedBox(height: 14),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(14),
                child: Wrap(
                  spacing: 10,
                  runSpacing: 10,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    const Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('Branch Backup & Maintenance',
                            style: TextStyle(fontWeight: FontWeight.w700)),
                        Text('Export JSON snapshot or purge operational records'),
                      ],
                    ),
                    Wrap(
                      spacing: 8,
                      children: [
                        OutlinedButton(
                          onPressed: () async {
                            final json = store.buildBranchBackupJson(store.activeBranchId);
                            final path = await exportTextDocument(
                              filename: 'curatech-backup-${todayIsoDate()}.json',
                              content: json,
                            );
                            if (context.mounted) showNotice(context, 'Backup saved to $path');
                          },
                          child: const Text('Export Backup JSON'),
                        ),
                        OutlinedButton(
                          onPressed: () async {
                            await store.purgeAllBusinessData();
                            if (context.mounted) showNotice(context, 'Operational data purged');
                          },
                          child: const Text('Purge Operational Data'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ],
          const SizedBox(height: 14),
          SupportUtilitiesSection(store: store),
          const SizedBox(height: 14),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Text('About', style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 6),
                  const Text('CuraTech — Pharmacy Management System v1.0'),
                  Text(
                    'Connected to Firestore project ${AppConfig.firebase.projectId} · Target: ${platform.label}',
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FeatureControlsCard extends StatelessWidget {
  const _FeatureControlsCard({required this.store});
  final PharmacyStore store;

  Widget _flagSwitch(
    BuildContext context, {
    required String flagKey,
    required String label,
    required String hint,
  }) {
    return SwitchListTile(
      dense: true,
      title: Text(label, style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 13.5)),
      subtitle: Text(hint, style: const TextStyle(fontSize: 12)),
      value: store.flags.flagValue(flagKey),
      onChanged: (v) async {
        await store.setFlag(flagKey, v);
        if (context.mounted) {
          showNotice(context, '$label ${v ? 'enabled' : 'disabled'} across devices');
        }
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    final leftColumn = Column(
      children: [
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(14, 12, 14, 6),
                child: Text('CORE CONTROLS', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
              ),
              _flagSwitch(
                context,
                flagKey: 'grnModule',
                label: 'GRN Entry & Approvals',
                hint: 'Route stock additions through purchase receipts and approvals',
              ),
              _flagSwitch(
                context,
                flagKey: 'grnAutoFill',
                label: 'Auto-fill from Supplier Invoice',
                hint: 'Import PDF/Excel invoices into GRN review',
              ),
              _flagSwitch(
                context,
                flagKey: 'auditEnabled',
                label: 'Audit Logging',
                hint: 'Record sign-ins, edits, approvals, and stock changes',
              ),
              _flagSwitch(
                context,
                flagKey: 'minStockFeature',
                label: 'Minimum Stock Alerts',
                hint: 'Track per-medicine low-stock thresholds',
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(14, 12, 14, 6),
                child: Text('BRANCH CONTROLS', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
              ),
              _flagSwitch(
                context,
                flagKey: 'multiBranch',
                label: 'Multi-Branch Management',
                hint: 'Switch between branches or operate in single-store profile mode',
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        // Directly below Branch Controls: individual Operational Utilities toggles
        Card(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Padding(
                padding: EdgeInsets.fromLTRB(14, 12, 14, 6),
                child: Text(
                  'OPERATIONAL UTILITIES',
                  style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700),
                ),
              ),
              _flagSwitch(
                context,
                flagKey: 'utilLiveChat',
                label: 'Live Chat & Knowledge Base',
                hint: 'Interactive pharmacy helpdesk and workflow guides',
              ),
              _flagSwitch(
                context,
                flagKey: 'utilWhatsapp',
                label: 'WhatsApp Helpdesk',
                hint: 'Direct WhatsApp escalation card and support link',
              ),
              _flagSwitch(
                context,
                flagKey: 'utilNativeApps',
                label: 'Native Apps & Web Portal',
                hint: 'Download portal for desktop/mobile binaries and web link',
              ),
              _flagSwitch(
                context,
                flagKey: 'utilGstFiling',
                label: 'GST Filing Utility',
                hint: 'GSTR-1 outward sales and GSTR-3B ITC export utility',
              ),
            ],
          ),
        ),
      ],
    );

    final rightColumn = Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(14, 12, 14, 6),
            child: Text('REPORTS & COMPLIANCE', style: TextStyle(fontSize: 11, fontWeight: FontWeight.w700)),
          ),
          _flagSwitch(
            context,
            flagKey: 'narcoticPrescriptionRequired',
            label: 'Mandatory Narcotic Prescription',
            hint: 'Require doctor and prescription details on narcotic billing',
          ),
          _flagSwitch(
            context,
            flagKey: 'paymentsMaster',
            label: 'Payments Section',
            hint: 'Show Cash / UPI / POS options in billing',
          ),
          _flagSwitch(
            context,
            flagKey: 'repDaily',
            label: 'Daily Sales Report',
            hint: 'Include daily sales summary in Reports',
          ),
          _flagSwitch(
            context,
            flagKey: 'repMonthly',
            label: 'Monthly Sales Report',
            hint: 'Include monthly sales summary in Reports',
          ),
          _flagSwitch(
            context,
            flagKey: 'repPurchases',
            label: 'Purchases Report',
            hint: 'Include approved GRN purchases in Reports',
          ),
          _flagSwitch(
            context,
            flagKey: 'repStock',
            label: 'Stock Valuation Report',
            hint: 'Include inventory cost and retail valuation',
          ),
          _flagSwitch(
            context,
            flagKey: 'repUserSales',
            label: 'Staff Sales Breakdown',
            hint: 'Show bills generated and total sales per user',
          ),
        ],
      ),
    );

    return Card(
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Text('Feature Controls', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15)),
            const SizedBox(height: 4),
            const Text('Enable or disable modules across all connected devices.'),
            const SizedBox(height: 12),
            LayoutBuilder(
              builder: (context, constraints) {
                if (constraints.maxWidth >= 820) {
                  return Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Expanded(child: leftColumn),
                      const SizedBox(width: 12),
                      Expanded(child: rightColumn),
                    ],
                  );
                }
                return Column(
                  children: [
                    leftColumn,
                    const SizedBox(height: 12),
                    rightColumn,
                  ],
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}
