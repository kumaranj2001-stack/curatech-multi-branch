import 'package:flutter/material.dart';
import '../../core/models/transaction_models.dart';
import '../../core/platform/platform_exporter.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class InvoicesScreen extends StatefulWidget {
  const InvoicesScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<InvoicesScreen> createState() => _InvoicesScreenState();
}

class _InvoicesScreenState extends State<InvoicesScreen> {
  final _queryCtrl = TextEditingController();

  @override
  void dispose() {
    _queryCtrl.dispose();
    super.dispose();
  }

  Future<void> _exportCsv(List<Invoice> items) async {
    final buf = StringBuffer('Invoice,Date,Patient,Phone,Payment,Subtotal,Discount,Total\n');
    for (final inv in items) {
      buf.writeln(
        '${csvEscape(inv.number)},${csvEscape(inv.date)},${csvEscape(inv.patientName)},${csvEscape(inv.patientPhone)},${csvEscape(inv.paymentMethod ?? 'cash')},${inv.subtotal.toStringAsFixed(2)},${inv.discount.toStringAsFixed(2)},${inv.total.toStringAsFixed(2)}',
      );
    }
    final saved = await exportTextDocument(
      filename: 'curatech-invoices-${todayIsoDate()}.csv',
      content: buf.toString(),
    );
    if (mounted) showNotice(context, 'Exported to $saved');
  }

  @override
  Widget build(BuildContext context) {
    final q = _queryCtrl.text.trim().toLowerCase();
    final invoices = widget.store.data.invoices
        .where(
          (i) =>
              q.isEmpty ||
              i.number.toLowerCase().contains(q) ||
              i.patientName.toLowerCase().contains(q) ||
              (i.patientPhone ?? '').toLowerCase().contains(q),
        )
        .toList()
      ..sort((a, b) => b.date.compareTo(a.date));

    return PageFrame(
      title: 'Invoices',
      subtitle: '${invoices.length} invoices',
      actions: [
        if (widget.store.flags.pdfInvoices)
          OutlinedButton.icon(
            onPressed: invoices.isEmpty ? null : () => _exportCsv(invoices),
            icon: const Icon(Icons.download_outlined, size: 18),
            label: const Text('Export CSV'),
          ),
      ],
      child: Card(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: _queryCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'Search by invoice number, patient name, or phone...',
                  prefixIcon: Icon(Icons.search, size: 18),
                ),
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: invoices.isEmpty
                  ? const EmptyLedgerNotice(message: 'No matching invoices found.')
                  : ListView.separated(
                      itemCount: invoices.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final inv = invoices[index];
                        return ListTile(
                          title: Text(
                            '${inv.number} · ${inv.patientName}',
                            style: const TextStyle(fontWeight: FontWeight.w600),
                          ),
                          subtitle: Text(
                            '${formatDateShort(inv.date)} · ${inv.items.length} line(s) · ${(inv.paymentMethod ?? 'cash').toUpperCase()}',
                          ),
                          trailing: Text(
                            formatCurrency(inv.total),
                            style: const TextStyle(
                              fontWeight: FontWeight.w700,
                              fontFeatures: [FontFeature.tabularFigures()],
                            ),
                          ),
                          onTap: () => _showInvoiceDetails(inv),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }

  void _showInvoiceDetails(Invoice inv) {
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('${inv.number} — ${inv.patientName}'),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                Text('Date: ${formatDateShort(inv.date)}'),
                Text('Payment: ${(inv.paymentMethod ?? 'cash').toUpperCase()}'),
                if (inv.doctorName != null) Text('Doctor: ${inv.doctorName}'),
                const Divider(height: 18),
                for (final item in inv.items)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Expanded(
                          child: Text('${item.name} (${item.batch}) × ${item.qty}'),
                        ),
                        Text(formatCurrency(item.price * item.qty)),
                      ],
                    ),
                  ),
                const Divider(height: 18),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Subtotal'),
                    Text(formatCurrency(inv.subtotal)),
                  ],
                ),
                if (inv.discount > 0)
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      const Text('Discount'),
                      Text('- ${formatCurrency(inv.discount)}'),
                    ],
                  ),
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  children: [
                    const Text('Grand Total', style: TextStyle(fontWeight: FontWeight.w700)),
                    Text(
                      formatCurrency(inv.total),
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }
}
