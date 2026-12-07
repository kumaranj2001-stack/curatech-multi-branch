import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/models/transaction_models.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class GrnApprovalsScreen extends StatelessWidget {
  const GrnApprovalsScreen({super.key, required this.store});
  final PharmacyStore store;

  Future<void> _approve(BuildContext context, Grn grn) async {
    final now = DateTime.now().toUtc().toIso8601String();
    final updated = grn.copyWith(
      status: 'approved',
      approvedBy: store.currentUser?.username ?? 'admin',
      approvedAt: now,
    );
    await store.upsertEntity('grns', grn.id, updated.toJson());

    for (final line in grn.items) {
      final existing = store.data.medicines
          .where((m) => m.name.toLowerCase() == line.name.toLowerCase() && m.batch == line.batch)
          .firstOrNull;
      if (existing != null) {
        final nextMed = existing.copyWith(
          stock: existing.stock + line.qty,
          purchasePrice: line.purchasePrice,
          sellingPrice: line.sellingPrice,
          expiry: line.expiry,
        );
        await store.upsertEntity('medicines', existing.id, nextMed.toJson());
      } else {
        final med = Medicine(
          id: generateId('med'),
          branchId: grn.branchId ?? store.activeBranchId,
          name: line.name,
          batch: line.batch,
          purchasePrice: line.purchasePrice,
          sellingPrice: line.sellingPrice,
          stock: line.qty,
          supplier: grn.supplierName,
          expiry: line.expiry,
          mfgDate: line.mfgDate,
          gst: line.taxPct ?? (line.cgst + line.sgst),
          createdAt: now,
        );
        await store.upsertEntity('medicines', med.id, med.toJson());
      }
    }

    await store.recordAudit('GRN_APPROVE', '${grn.number} approved');
    if (context.mounted) showNotice(context, '${grn.number} approved and stock synchronized');
  }

  Future<void> _reject(BuildContext context, Grn grn) async {
    final reasonCtrl = TextEditingController();
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('Reject ${grn.number}'),
        content: TextField(
          controller: reasonCtrl,
          decoration: const InputDecoration(labelText: 'Rejection Reason'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Reject')),
        ],
      ),
    );
    if (confirmed != true) return;
    final updated = grn.copyWith(
      status: 'rejected',
      approvedBy: store.currentUser?.username ?? 'admin',
      approvedAt: DateTime.now().toUtc().toIso8601String(),
      rejectedReason: reasonCtrl.text.trim(),
    );
    await store.upsertEntity('grns', grn.id, updated.toJson());
    await store.recordAudit('GRN_REJECT', '${grn.number} rejected');
    if (context.mounted) showNotice(context, '${grn.number} rejected');
  }

  @override
  Widget build(BuildContext context) {
    final isAdmin = isAdminLikeRole(store.currentUser?.role);
    final pending = store.data.grns.where((g) => g.status == 'pending').toList();
    final history = store.data.grns.where((g) => g.status != 'pending').toList();

    return PageFrame(
      title: 'GRN Approvals',
      subtitle: '${pending.length} pending · ${history.length} processed',
      child: ListView(
        children: [
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.all(14),
                  child: Text('Pending Approvals', style: TextStyle(fontWeight: FontWeight.w700)),
                ),
                const Divider(height: 1),
                if (pending.isEmpty)
                  const EmptyLedgerNotice(message: 'No pending GRN entries.')
                else
                  for (final g in pending) ...[
                    ListTile(
                      title: Text('${g.number} · ${g.supplierName}'),
                      subtitle: Text('Inv ${g.invoiceNumber} · ${g.items.length} lines · ${formatCurrency(g.total)}'),
                      trailing: isAdmin
                          ? Wrap(
                              spacing: 8,
                              children: [
                                OutlinedButton(
                                  onPressed: () => _reject(context, g),
                                  child: const Text('Reject'),
                                ),
                                FilledButton(
                                  onPressed: () => _approve(context, g),
                                  child: const Text('Approve'),
                                ),
                              ],
                            )
                          : const StatusTag(label: 'PENDING', tone: StatusTone.warn),
                    ),
                    const Divider(height: 1),
                  ],
              ],
            ),
          ),
          const SizedBox(height: 14),
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.all(14),
                  child: Text('Approval History', style: TextStyle(fontWeight: FontWeight.w700)),
                ),
                const Divider(height: 1),
                if (history.isEmpty)
                  const EmptyLedgerNotice(message: 'No approval history yet.')
                else
                  for (final g in history.take(20)) ...[
                    ListTile(
                      dense: true,
                      title: Text('${g.number} · ${g.supplierName}'),
                      subtitle: Text('Inv ${g.invoiceNumber} · ${formatCurrency(g.total)}'),
                      trailing: StatusTag(
                        label: g.status.toUpperCase(),
                        tone: g.status == 'approved' ? StatusTone.ok : StatusTone.danger,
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
