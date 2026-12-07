import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

enum _InventoryFilter { all, lowStock, exp30, exp60, exp90, expired, narcotic }

class InventoryScreen extends StatefulWidget {
  const InventoryScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<InventoryScreen> createState() => _InventoryScreenState();
}

class _InventoryScreenState extends State<InventoryScreen> {
  final _searchCtrl = TextEditingController();
  _InventoryFilter _filter = _InventoryFilter.all;

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  List<Medicine> _filteredMedicines() {
    final q = _searchCtrl.text.trim().toLowerCase();
    return widget.store.data.medicines.where((m) {
      if (q.isNotEmpty &&
          !m.name.toLowerCase().contains(q) &&
          !m.batch.toLowerCase().contains(q) &&
          !m.supplier.toLowerCase().contains(q)) {
        return false;
      }
      final days = daysUntilExpiry(m.expiry);
      switch (_filter) {
        case _InventoryFilter.all:
          return true;
        case _InventoryFilter.lowStock:
          return m.stock <= m.effectiveMinStock;
        case _InventoryFilter.exp30:
          return days != null && days >= 0 && days <= 30;
        case _InventoryFilter.exp60:
          return days != null && days > 30 && days <= 60;
        case _InventoryFilter.exp90:
          return days != null && days > 60 && days <= 90;
        case _InventoryFilter.expired:
          return days != null && days < 0;
        case _InventoryFilter.narcotic:
          return m.narcotic;
      }
    }).toList()
      ..sort((a, b) => a.name.compareTo(b.name));
  }

  Future<void> _openAddMedicineDialog() async {
    final nameCtrl = TextEditingController();
    final batchCtrl = TextEditingController();
    final supplierCtrl = TextEditingController();
    final expiryCtrl = TextEditingController(text: todayIsoDate());
    final stockCtrl = TextEditingController(text: '0');
    final buyCtrl = TextEditingController(text: '0');
    final sellCtrl = TextEditingController(text: '0');
    final gstCtrl = TextEditingController(text: '12');
    final minStockCtrl = TextEditingController(text: '10');
    var narcotic = false;

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Add Medicine Batch'),
          content: SizedBox(
            width: 440,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'Medicine Name *'),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: batchCtrl,
                          decoration: const InputDecoration(labelText: 'Batch *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: expiryCtrl,
                          decoration: const InputDecoration(labelText: 'Expiry (YYYY-MM-DD) *'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: supplierCtrl,
                    decoration: const InputDecoration(labelText: 'Supplier'),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: stockCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Stock Qty *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: minStockCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Min Stock'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: buyCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Purchase Price'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: sellCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Selling Price'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: gstCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'GST %'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    value: narcotic,
                    onChanged: (v) => setModalState(() => narcotic = v ?? false),
                    title: const Text('Narcotic / Controlled Substance'),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
          ],
        ),
      ),
    );

    if (saved == true && nameCtrl.text.trim().isNotEmpty && batchCtrl.text.trim().isNotEmpty) {
      final med = Medicine(
        id: generateId('med'),
        branchId: widget.store.activeBranchId,
        name: nameCtrl.text.trim(),
        batch: batchCtrl.text.trim(),
        purchasePrice: double.tryParse(buyCtrl.text) ?? 0,
        sellingPrice: double.tryParse(sellCtrl.text) ?? 0,
        stock: int.tryParse(stockCtrl.text) ?? 0,
        supplier: supplierCtrl.text.trim(),
        expiry: expiryCtrl.text.trim(),
        gst: double.tryParse(gstCtrl.text) ?? 12,
        narcotic: narcotic,
        minStock: int.tryParse(minStockCtrl.text) ?? 10,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );
      await widget.store.upsertEntity('medicines', med.id, med.toJson());
      await widget.store.recordAudit('MEDICINE_ADD', '${med.name} (${med.batch})');
      if (mounted) showNotice(context, 'Added ${med.name}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final flags = widget.store.flags;
    final items = _filteredMedicines();
    final canAddDirectly = !flags.grnModule || isAdminLikeRole(widget.store.currentUser?.role);

    return PageFrame(
      title: 'Inventory',
      subtitle: '${items.length} medicine batches',
      actions: [
        if (!flags.grnModule && canAddDirectly)
          FilledButton.icon(
            onPressed: _openAddMedicineDialog,
            icon: const Icon(Icons.add, size: 18),
            label: const Text('Add Medicine'),
          ),
      ],
      child: Card(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  TextField(
                    controller: _searchCtrl,
                    onChanged: (_) => setState(() {}),
                    decoration: const InputDecoration(
                      hintText: 'Filter by medicine name, batch, or supplier...',
                      prefixIcon: Icon(Icons.search, size: 18),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: [
                      ChoiceChip(
                        label: const Text('All'),
                        selected: _filter == _InventoryFilter.all,
                        onSelected: (_) => setState(() => _filter = _InventoryFilter.all),
                      ),
                      if (flags.filterLowStock)
                        ChoiceChip(
                          label: const Text('Low Stock'),
                          selected: _filter == _InventoryFilter.lowStock,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.lowStock),
                        ),
                      if (flags.filterExp30)
                        ChoiceChip(
                          label: const Text('1–30d'),
                          selected: _filter == _InventoryFilter.exp30,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.exp30),
                        ),
                      if (flags.filterExp60)
                        ChoiceChip(
                          label: const Text('31–60d'),
                          selected: _filter == _InventoryFilter.exp60,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.exp60),
                        ),
                      if (flags.filterExp90)
                        ChoiceChip(
                          label: const Text('61–90d'),
                          selected: _filter == _InventoryFilter.exp90,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.exp90),
                        ),
                      if (flags.filterExpired)
                        ChoiceChip(
                          label: const Text('Expired'),
                          selected: _filter == _InventoryFilter.expired,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.expired),
                        ),
                      if (flags.filterNarcotic)
                        ChoiceChip(
                          label: const Text('Narcotic'),
                          selected: _filter == _InventoryFilter.narcotic,
                          onSelected: (_) => setState(() => _filter = _InventoryFilter.narcotic),
                        ),
                    ],
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: items.isEmpty
                  ? const EmptyLedgerNotice(message: 'No inventory batches match this filter.')
                  : ListView.separated(
                      itemCount: items.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final med = items[index];
                        final days = daysUntilExpiry(med.expiry);
                        final tone = med.stock <= 0 || (days != null && days < 0)
                            ? StatusTone.danger
                            : med.stock <= med.effectiveMinStock || (days != null && days <= 30)
                                ? StatusTone.warn
                                : StatusTone.ok;
                        return ListTile(
                          title: Row(
                            children: [
                              Expanded(
                                child: Text(
                                  med.name,
                                  style: const TextStyle(fontWeight: FontWeight.w600),
                                ),
                              ),
                              if (med.narcotic)
                                const Padding(
                                  padding: EdgeInsets.only(right: 6),
                                  child: StatusTag(label: 'Narcotic', tone: StatusTone.danger),
                                ),
                              StatusTag(label: 'Qty ${med.stock}', tone: tone),
                            ],
                          ),
                          subtitle: Text(
                            'Batch ${med.batch} · Exp ${formatDateShort(med.expiry)} · MRP ${formatCurrency(med.sellingPrice)} · GST ${med.gst.toStringAsFixed(0)}%',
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
