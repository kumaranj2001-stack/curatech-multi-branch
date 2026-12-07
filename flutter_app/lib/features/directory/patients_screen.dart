import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class PatientsScreen extends StatefulWidget {
  const PatientsScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<PatientsScreen> createState() => _PatientsScreenState();
}

class _PatientsScreenState extends State<PatientsScreen> {
  final _searchCtrl = TextEditingController();

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _addPatient() async {
    final nameCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final addrCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Patient'),
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Name *')),
              const SizedBox(height: 10),
              TextField(controller: phoneCtrl, decoration: const InputDecoration(labelText: 'Phone *')),
              const SizedBox(height: 10),
              TextField(controller: addrCtrl, decoration: const InputDecoration(labelText: 'Address')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
        ],
      ),
    );
    if (ok == true && nameCtrl.text.trim().isNotEmpty && phoneCtrl.text.trim().isNotEmpty) {
      final p = Patient(
        id: generateId('pat'),
        branchId: widget.store.activeBranchId,
        name: nameCtrl.text.trim(),
        phone: phoneCtrl.text.trim(),
        address: addrCtrl.text.trim().isEmpty ? null : addrCtrl.text.trim(),
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );
      await widget.store.upsertEntity('patients', p.id, p.toJson());
      await widget.store.recordAudit('PATIENT_ADD', p.name);
      if (mounted) showNotice(context, 'Added ${p.name}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final patients = widget.store.data.patients
        .where((p) => q.isEmpty || p.name.toLowerCase().contains(q) || p.phone.toLowerCase().contains(q))
        .toList();

    return PageFrame(
      title: 'Patients',
      subtitle: '${patients.length} registered patients',
      actions: [
        FilledButton.icon(
          onPressed: _addPatient,
          icon: const Icon(Icons.add, size: 18),
          label: const Text('Add Patient'),
        ),
      ],
      child: Card(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(12),
              child: TextField(
                controller: _searchCtrl,
                onChanged: (_) => setState(() {}),
                decoration: const InputDecoration(
                  hintText: 'Search by patient name or phone...',
                  prefixIcon: Icon(Icons.search, size: 18),
                ),
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: patients.isEmpty
                  ? const EmptyLedgerNotice(message: 'No patients found.')
                  : ListView.separated(
                      itemCount: patients.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final p = patients[index];
                        return ListTile(
                          title: Text(p.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                          subtitle: Text('${p.phone}${p.address != null ? ' · ${p.address}' : ''}'),
                          trailing: Text(formatDateShort(p.createdAt)),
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
