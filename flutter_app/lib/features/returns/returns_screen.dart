import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class ReturnsScreen extends StatefulWidget {
  const ReturnsScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<ReturnsScreen> createState() => _ReturnsScreenState();
}

class _ReturnsScreenState extends State<ReturnsScreen> {
  String _type = 'sales';
  String _medicineId = '';
  final _qtyCtrl = TextEditingController(text: '1');
  final _refCtrl = TextEditingController();
  final _reasonCtrl = TextEditingController();
  bool _saving = false;

  @override
  void dispose() {
    _qtyCtrl.dispose();
    _refCtrl.dispose();
    _reasonCtrl.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    final med = widget.store.data.medicines.where((m) => m.id == _medicineId).firstOrNull;
    final qty = int.tryParse(_qtyCtrl.text.trim()) ?? 0;
    if (med == null || qty <= 0 || _reasonCtrl.text.trim().isEmpty) {
      showNotice(context, 'Select a medicine batch, valid quantity, and reason.', isError: true);
      return;
    }

    setState(() => _saving = true);
    try {
      final entry = ReturnEntry(
        id: generateId('ret'),
        branchId: widget.store.activeBranchId,
        type: _type,
        refNumber: _refCtrl.text.trim().isEmpty ? null : _refCtrl.text.trim(),
        medicineId: med.id,
        medicineName: med.name,
        batch: med.batch,
        qty: qty,
        reason: _reasonCtrl.text.trim(),
        date: DateTime.now().toUtc().toIso8601String(),
        createdBy: widget.store.currentUser?.username ?? 'staff',
      );
      await widget.store.upsertEntity('returns', entry.id, entry.toJson());

      final delta = _type == 'sales' ? qty : -qty;
      final nextStock = (med.stock + delta).clamp(0, 1 << 30);
      await widget.store.upsertEntity(
        'medicines',
        med.id,
        med.copyWith(stock: nextStock).toJson(),
      );
      await widget.store.recordAudit('RETURN_RECORDED', '$_type · ${med.name} × $qty');

      if (!mounted) return;
      _qtyCtrl.text = '1';
      _refCtrl.clear();
      _reasonCtrl.clear();
      showNotice(context, 'Return recorded and stock updated');
    } catch (err) {
      if (mounted) showNotice(context, 'Failed to record return: $err', isError: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final d = widget.store.data;
    return PageFrame(
      title: 'Returns',
      subtitle: 'Sales returns and purchase / short-expiry supplier returns',
      child: ListView(
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  SegmentedButton<String>(
                    segments: const [
                      ButtonSegment(value: 'sales', label: Text('Sales Return (+Stock)')),
                      ButtonSegment(value: 'purchase', label: Text('Purchase Return (-Stock)')),
                      ButtonSegment(value: 'short-expiry', label: Text('Short Expiry (-Stock)')),
                    ],
                    selected: {_type},
                    onSelectionChanged: (s) => setState(() => _type = s.first),
                  ),
                  const SizedBox(height: 12),
                  DropdownButtonFormField<String>(
                    value: _medicineId.isEmpty ? null : _medicineId,
                    decoration: const InputDecoration(labelText: 'Medicine Batch *'),
                    items: d.medicines
                        .map(
                          (m) => DropdownMenuItem(
                            value: m.id,
                            child: Text('${m.name} (${m.batch}) · Stock ${m.stock}'),
                          ),
                        )
                        .toList(),
                    onChanged: (v) => setState(() => _medicineId = v ?? ''),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _qtyCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Quantity *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _refCtrl,
                          decoration: const InputDecoration(labelText: 'Invoice / GRN Ref'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: _reasonCtrl,
                    decoration: const InputDecoration(labelText: 'Reason *'),
                  ),
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerRight,
                    child: FilledButton(
                      onPressed: _saving ? null : _submit,
                      child: Text(_saving ? 'Saving...' : 'Submit Return'),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: Text('Return Log (${d.returns.length})', style: const TextStyle(fontWeight: FontWeight.w700)),
                ),
                const Divider(height: 1),
                if (d.returns.isEmpty)
                  const EmptyLedgerNotice(message: 'No returns recorded yet.')
                else
                  for (final r in d.returns) ...[
                    ListTile(
                      dense: true,
                      title: Text('${r.medicineName} (${r.batch}) × ${r.qty}'),
                      subtitle: Text('${r.reason} · ${formatDateShort(r.date)} · ${r.createdBy}'),
                      trailing: StatusTag(
                        label: r.type.toUpperCase(),
                        tone: r.type == 'sales' ? StatusTone.ok : StatusTone.warn,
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
