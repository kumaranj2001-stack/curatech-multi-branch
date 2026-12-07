import 'package:flutter/material.dart';
import '../../core/platform/platform_exporter.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class ReportsScreen extends StatelessWidget {
  const ReportsScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  Widget build(BuildContext context) {
    final d = store.data;
    final flags = store.flags;

    final salesTotal = d.invoices.fold<double>(0, (s, i) => s + i.total);
    final purchaseTotal = d.grns
        .where((g) => g.status == 'approved')
        .fold<double>(0, (s, g) => s + g.total);
    final stockValue = d.medicines.fold<double>(0, (s, m) => s + (m.stock * m.purchasePrice));
    final stockMrpValue = d.medicines.fold<double>(0, (s, m) => s + (m.stock * m.sellingPrice));

    final userSales = <String, ({int count, double total})>{};
    for (final inv in d.invoices) {
      final cur = userSales[inv.createdBy] ?? (count: 0, total: 0.0);
      userSales[inv.createdBy] = (count: cur.count + 1, total: cur.total + inv.total);
    }

    return PageFrame(
      title: 'Reports',
      subtitle: 'Operational sales, stock valuation, and staff performance summaries',
      actions: [
        OutlinedButton.icon(
          onPressed: () async {
            final csv = StringBuffer('Metric,Value\n');
            csv.writeln('Total Sales,${salesTotal.toStringAsFixed(2)}');
            csv.writeln('Approved Purchases,${purchaseTotal.toStringAsFixed(2)}');
            csv.writeln('Inventory Cost Value,${stockValue.toStringAsFixed(2)}');
            csv.writeln('Inventory Retail Value,${stockMrpValue.toStringAsFixed(2)}');
            final path = await exportTextDocument(
              filename: 'curatech-summary-${todayIsoDate()}.csv',
              content: csv.toString(),
            );
            if (context.mounted) showNotice(context, 'Exported report to $path');
          },
          icon: const Icon(Icons.download_outlined, size: 18),
          label: const Text('Export Summary CSV'),
        ),
      ],
      child: ListView(
        children: [
          SummaryStrip(
            items: [
              if (flags.repDaily || flags.repMonthly)
                SummaryStripItem(label: 'Sales Revenue', value: formatCurrency(salesTotal)),
              if (flags.repPurchases)
                SummaryStripItem(label: 'Approved GRNs', value: formatCurrency(purchaseTotal)),
              if (flags.repStock)
                SummaryStripItem(label: 'Stock (Cost)', value: formatCurrency(stockValue)),
              if (flags.repPL)
                SummaryStripItem(label: 'Stock (Retail)', value: formatCurrency(stockMrpValue)),
            ],
          ),
          if (flags.repUserSales) ...[
            const SizedBox(height: 16),
            Card(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Padding(
                    padding: EdgeInsets.all(14),
                    child: Text('Staff Sales Breakdown', style: TextStyle(fontWeight: FontWeight.w700)),
                  ),
                  const Divider(height: 1),
                  if (userSales.isEmpty)
                    const EmptyLedgerNotice(message: 'No billing activity yet.')
                  else
                    for (final entry in userSales.entries) ...[
                      ListTile(
                        dense: true,
                        title: Text(entry.key, style: const TextStyle(fontWeight: FontWeight.w600)),
                        subtitle: Text('${entry.value.count} bill(s) generated'),
                        trailing: Text(
                          formatCurrency(entry.value.total),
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
        ],
      ),
    );
  }
}
