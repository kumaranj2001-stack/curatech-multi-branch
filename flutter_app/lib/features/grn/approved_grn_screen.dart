import 'package:flutter/material.dart';
import '../../core/models/transaction_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class ApprovedGrnScreen extends StatefulWidget {
  const ApprovedGrnScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<ApprovedGrnScreen> createState() => _ApprovedGrnScreenState();
}

class _ApprovedGrnScreenState extends State<ApprovedGrnScreen> {
  final _searchCtrl = TextEditingController();

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _deleteApproved(Grn grn) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Delete ${grn.number}?'),
        content: const Text('This removes the approved GRN record and reverses its stock additions.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Delete')),
        ],
      ),
    );
    if (ok != true) return;

    for (final line in grn.items) {
      final med = widget.store.data.medicines
          .where((m) => m.name.toLowerCase() == line.name.toLowerCase() && m.batch == line.batch)
          .firstOrNull;
      if (med != null) {
        final next = med.copyWith(stock: (med.stock - line.qty).clamp(0, 1 << 30));
        await widget.store.upsertEntity('medicines', med.id, next.toJson());
      }
    }
    await widget.store.deleteEntity('grns', grn.id);
    await widget.store.recordAudit('APPROVED_GRN_DELETE', 'Deleted ${grn.number}');
    if (mounted) showNotice(context, 'Deleted ${grn.number}');
  }

  @override
  Widget build(BuildContext context) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final approved = widget.store.data.grns
        .where((g) => g.status == 'approved')
        .where(
          (g) =>
              q.isEmpty ||
              g.number.toLowerCase().contains(q) ||
              g.supplierName.toLowerCase().contains(q) ||
              g.invoiceNumber.toLowerCase().contains(q),
        )
        .toList();

    return PageFrame(
      title: 'Approved GRNs',
      subtitle: 'Developer console for approved purchase receipts',
      child: Card(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: _searchCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'Filter by GRN number, supplier, or invoice...',
                  prefixIcon: Icon(Icons.search, size: 18),
                ),
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: approved.isEmpty
                  ? const EmptyLedgerNotice(message: 'No approved GRNs match this filter.')
                  : ListView.separated(
                      itemCount: approved.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final g = approved[index];
                        return ListTile(
                          title: Row(
                            children: [
                              Expanded(child: Text('${g.number} · ${g.supplierName}')),
                              if (g.aiExtracted)
                                const StatusTag(label: 'Imported', tone: StatusTone.info),
                            ],
                          ),
                          subtitle: Text(
                            'Inv ${g.invoiceNumber} · ${formatDateShort(g.date)} · ${formatCurrency(g.total)}',
                          ),
                          trailing: IconButton(
                            icon: const Icon(Icons.delete_outline),
                            onPressed: () => _deleteApproved(g),
                          ),
                        );
                      },
                    ),
            ),
          ],
        ),
      ),
    );
  }
}
