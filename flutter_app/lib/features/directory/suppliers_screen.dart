import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/widgets/common_widgets.dart';

class SuppliersScreen extends StatefulWidget {
  const SuppliersScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<SuppliersScreen> createState() => _SuppliersScreenState();
}

class _SuppliersScreenState extends State<SuppliersScreen> {
  Future<void> _addSupplier() async {
    final nameCtrl = TextEditingController();
    final contactCtrl = TextEditingController();
    final gstCtrl = TextEditingController();
    final diCtrl = TextEditingController();
    final discCtrl = TextEditingController(text: '0');

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Supplier'),
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Agency Name *')),
              const SizedBox(height: 10),
              TextField(controller: contactCtrl, decoration: const InputDecoration(labelText: 'Contact Phone *')),
              const SizedBox(height: 10),
              TextField(controller: gstCtrl, decoration: const InputDecoration(labelText: 'GSTIN')),
              const SizedBox(height: 10),
              TextField(controller: diCtrl, decoration: const InputDecoration(labelText: 'Drug License / DI No.')),
              const SizedBox(height: 10),
              TextField(
                controller: discCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: 'Fixed Agency Discount %'),
              ),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
        ],
      ),
    );
    if (ok == true && nameCtrl.text.trim().isNotEmpty && contactCtrl.text.trim().isNotEmpty) {
      final s = Supplier(
        id: generateId('sup'),
        branchId: widget.store.activeBranchId,
        name: nameCtrl.text.trim(),
        contact: contactCtrl.text.trim(),
        gstNumber: gstCtrl.text.trim().isEmpty ? null : gstCtrl.text.trim().toUpperCase(),
        diNumber: diCtrl.text.trim().isEmpty ? null : diCtrl.text.trim(),
        fixedDiscount: double.tryParse(discCtrl.text) ?? 0,
      );
      await widget.store.upsertEntity('suppliers', s.id, s.toJson());
      await widget.store.recordAudit('SUPPLIER_ADD', s.name);
      if (mounted) showNotice(context, 'Added ${s.name}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final canAdd = widget.store.currentUser?.role == 'developer' ||
        widget.store.flags.supplierSelfRegistration;
    final suppliers = widget.store.data.suppliers;

    return PageFrame(
      title: 'Suppliers',
      subtitle: '${suppliers.length} registered distributors',
      actions: [
        if (canAdd)
          FilledButton.icon(
            onPressed: _addSupplier,
            icon: const Icon(Icons.add, size: 18),
            label: const Text('Add Supplier'),
          ),
      ],
      child: Card(
        child: suppliers.isEmpty
            ? const EmptyLedgerNotice(message: 'No suppliers configured.')
            : ListView.separated(
                itemCount: suppliers.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (context, index) {
                  final s = suppliers[index];
                  return ListTile(
                    title: Text(s.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(
                      '${s.contact}${s.gstNumber != null ? ' · GST ${s.gstNumber}' : ''}${s.diNumber != null ? ' · DL ${s.diNumber}' : ''}',
                    ),
                    trailing: (s.fixedDiscount ?? 0) > 0
                        ? StatusTag(label: '${s.fixedDiscount}% Fixed', tone: StatusTone.info)
                        : null,
                  );
                },
              ),
      ),
    );
  }
}
