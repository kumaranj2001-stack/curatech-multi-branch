import 'package:flutter/material.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import '../shell/app_shell.dart';

class DashboardScreen extends StatelessWidget {
  const DashboardScreen({
    super.key,
    required this.store,
    required this.onNavigate,
  });

  final PharmacyStore store;
  final ValueChanged<AppSection> onNavigate;

  @override
  Widget build(BuildContext context) {
    final d = store.data;
    final flags = store.flags;
    final today = todayIsoDate();

    final todayInvoices = d.invoices.where((i) => i.date.startsWith(today)).toList();
    final todaySales = todayInvoices.fold<double>(0, (sum, i) => sum + i.total);
    final totalRevenue = d.invoices.fold<double>(0, (sum, i) => sum + i.total);
    final pendingGrns = d.grns.where((g) => g.status == 'pending').toList();

    final lowStock = d.medicines
        .where((m) => m.stock > 0 && m.stock <= m.effectiveMinStock)
        .toList();
    final outStock = d.medicines.where((m) => m.stock <= 0).toList();
    final expired = d.medicines.where((m) {
      final days = daysUntilExpiry(m.expiry);
      return days != null && days < 0;
    }).toList();
    final exp30 = d.medicines.where((m) {
      final days = daysUntilExpiry(m.expiry);
      return days != null && days >= 0 && days <= 30;
    }).toList();
    final exp60 = d.medicines.where((m) {
      final days = daysUntilExpiry(m.expiry);
      return days != null && days > 30 && days <= 60;
    }).toList();
    final exp90 = d.medicines.where((m) {
      final days = daysUntilExpiry(m.expiry);
      return days != null && days > 60 && days <= 90;
    }).toList();

    return PageFrame(
      title: 'Operations Overview',
      subtitle: '${d.medicines.length} active batches · ${d.invoices.length} invoices recorded',
      actions: [
        FilledButton.icon(
          onPressed: () => onNavigate(AppSection.billing),
          icon: const Icon(Icons.add, size: 18),
          label: const Text('New Bill'),
        ),
        if (flags.grnModule)
          OutlinedButton.icon(
            onPressed: () => onNavigate(AppSection.purchases),
            icon: const Icon(Icons.inventory_outlined, size: 18),
            label: const Text('New GRN'),
          ),
      ],
      child: ListView(
        children: [
          SummaryStrip(
            items: [
              SummaryStripItem(
                label: 'Today Sales (${todayInvoices.length})',
                value: formatCurrency(todaySales),
              ),
              SummaryStripItem(
                label: 'Cumulative Sales',
                value: formatCurrency(totalRevenue),
              ),
              SummaryStripItem(
                label: 'Pending GRNs',
                value: '${pendingGrns.length}',
              ),
              if (flags.dashLowStock)
                SummaryStripItem(
                  label: 'Low Stock Batches',
                  value: '${lowStock.length}',
                ),
            ],
          ),
          const SizedBox(height: 16),
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(16, 14, 16, 10),
                  child: Text(
                    'Stock & Expiry Watchlist',
                    style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                  ),
                ),
                const Divider(height: 1),
                if (flags.dashExpired)
                  _WatchRow(
                    label: 'Expired batches',
                    count: expired.length,
                    tone: expired.isNotEmpty ? StatusTone.danger : StatusTone.neutral,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
                if (flags.dashExp30)
                  _WatchRow(
                    label: 'Expiring within 30 days',
                    count: exp30.length,
                    tone: exp30.isNotEmpty ? StatusTone.warn : StatusTone.neutral,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
                if (flags.dashExp60)
                  _WatchRow(
                    label: 'Expiring in 31–60 days',
                    count: exp60.length,
                    tone: StatusTone.info,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
                if (flags.dashExp90)
                  _WatchRow(
                    label: 'Expiring in 61–90 days',
                    count: exp90.length,
                    tone: StatusTone.neutral,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
                if (flags.dashOutStock)
                  _WatchRow(
                    label: 'Out of stock',
                    count: outStock.length,
                    tone: outStock.isNotEmpty ? StatusTone.danger : StatusTone.neutral,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
                if (flags.dashLowStock)
                  _WatchRow(
                    label: 'Below minimum stock',
                    count: lowStock.length,
                    tone: lowStock.isNotEmpty ? StatusTone.warn : StatusTone.neutral,
                    onTap: () => onNavigate(AppSection.inventory),
                  ),
              ],
            ),
          ),
          const SizedBox(height: 16),
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text(
                        'Recent Invoices',
                        style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                      ),
                      TextButton(
                        onPressed: () => onNavigate(AppSection.invoices),
                        child: const Text('View all'),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                if (d.invoices.isEmpty)
                  const EmptyLedgerNotice(message: 'No invoices recorded yet.')
                else
                  for (final inv in d.invoices.take(6)) ...[
                    ListTile(
                      dense: true,
                      title: Text(
                        '${inv.number} · ${inv.patientName}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      subtitle: Text(
                        '${formatDateShort(inv.date)} · ${inv.items.length} items · ${(inv.paymentMethod ?? 'cash').toUpperCase()}',
                      ),
                      trailing: Text(
                        formatCurrency(inv.total),
                        style: const TextStyle(
                          fontWeight: FontWeight.w700,
                          fontFeatures: [FontFeature.tabularFigures()],
                        ),
                      ),
                    ),
                    const Divider(height: 1),
                  ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _WatchRow extends StatelessWidget {
  const _WatchRow({
    required this.label,
    required this.count,
    required this.tone,
    required this.onTap,
  });

  final String label;
  final int count;
  final StatusTone tone;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Column(
      children: [
        ListTile(
          dense: true,
          title: Text(label),
          trailing: StatusTag(label: '$count batches', tone: tone),
          onTap: onTap,
        ),
        const Divider(height: 1),
      ],
    );
  }
}
