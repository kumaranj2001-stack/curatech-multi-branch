import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/widgets/common_widgets.dart';

class DoctorsScreen extends StatefulWidget {
  const DoctorsScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<DoctorsScreen> createState() => _DoctorsScreenState();
}

class _DoctorsScreenState extends State<DoctorsScreen> {
  final _searchCtrl = TextEditingController();

  @override
  void dispose() {
    _searchCtrl.dispose();
    super.dispose();
  }

  Future<void> _addDoctor() async {
    final nameCtrl = TextEditingController();
    final hospCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final regCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Doctor'),
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Doctor Name *')),
              const SizedBox(height: 10),
              TextField(controller: hospCtrl, decoration: const InputDecoration(labelText: 'Hospital / Clinic *')),
              const SizedBox(height: 10),
              TextField(controller: phoneCtrl, decoration: const InputDecoration(labelText: 'Phone *')),
              const SizedBox(height: 10),
              TextField(controller: regCtrl, decoration: const InputDecoration(labelText: 'Registration No.')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
        ],
      ),
    );
    if (ok == true && nameCtrl.text.trim().isNotEmpty && hospCtrl.text.trim().isNotEmpty) {
      final doc = Doctor(
        id: generateId('doc'),
        branchId: widget.store.activeBranchId,
        name: nameCtrl.text.trim(),
        hospital: hospCtrl.text.trim(),
        phone: phoneCtrl.text.trim(),
        regNo: regCtrl.text.trim().isEmpty ? null : regCtrl.text.trim(),
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );
      await widget.store.upsertEntity('doctors', doc.id, doc.toJson());
      await widget.store.recordAudit('DOCTOR_ADD', doc.name);
      if (mounted) showNotice(context, 'Added ${doc.name}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final role = widget.store.currentUser?.role;
    final canAdd = role == 'developer' ||
        (widget.store.flags.doctorAddAdminAllowed && isAdminLikeRole(role));
    final q = _searchCtrl.text.trim().toLowerCase();
    final doctors = widget.store.data.doctors
        .where(
          (d) =>
              q.isEmpty ||
              d.name.toLowerCase().contains(q) ||
              d.hospital.toLowerCase().contains(q) ||
              (d.regNo ?? '').toLowerCase().contains(q),
        )
        .toList();

    return PageFrame(
      title: 'Doctors',
      subtitle: '${doctors.length} prescribers on record',
      actions: [
        if (canAdd)
          FilledButton.icon(
            onPressed: _addDoctor,
            icon: const Icon(Icons.add, size: 18),
            label: const Text('Add Doctor'),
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
                  hintText: 'Search by doctor, hospital, or registration number...',
                  prefixIcon: Icon(Icons.search, size: 18),
                ),
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: doctors.isEmpty
                  ? const EmptyLedgerNotice(message: 'No doctors found.')
                  : ListView.separated(
                      itemCount: doctors.length,
                      separatorBuilder: (_, __) => const Divider(height: 1),
                      itemBuilder: (context, index) {
                        final doc = doctors[index];
                        return ListTile(
                          title: Text(doc.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                          subtitle: Text('${doc.hospital} · ${doc.phone}'),
                          trailing: doc.regNo != null
                              ? StatusTag(label: 'Reg ${doc.regNo}', tone: StatusTone.info)
                              : null,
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
