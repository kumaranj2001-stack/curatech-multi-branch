import 'package:flutter/material.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/widgets/common_widgets.dart';

class BranchesScreen extends StatelessWidget {
  const BranchesScreen({super.key, required this.store});
  final PharmacyStore store;

  Future<void> _addBranch(BuildContext context) async {
    final nameCtrl = TextEditingController();
    final codeCtrl = TextEditingController();
    final gstCtrl = TextEditingController();
    final phoneCtrl = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Branch'),
        content: SizedBox(
          width: 380,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Branch Name *')),
              const SizedBox(height: 10),
              TextField(controller: codeCtrl, decoration: const InputDecoration(labelText: 'Branch Code *')),
              const SizedBox(height: 10),
              TextField(controller: gstCtrl, decoration: const InputDecoration(labelText: 'GSTIN')),
              const SizedBox(height: 10),
              TextField(controller: phoneCtrl, decoration: const InputDecoration(labelText: 'Phone')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Save')),
        ],
      ),
    );
    if (ok == true && nameCtrl.text.trim().isNotEmpty && codeCtrl.text.trim().isNotEmpty) {
      final b = Branch(
        id: generateId('br'),
        name: nameCtrl.text.trim(),
        code: codeCtrl.text.trim().toUpperCase(),
        gstNumber: gstCtrl.text.trim().isEmpty ? null : gstCtrl.text.trim().toUpperCase(),
        phone: phoneCtrl.text.trim().isEmpty ? null : phoneCtrl.text.trim(),
        active: true,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );
      await store.upsertEntity('branches', b.id, b.toJson());
      await store.recordAudit('BRANCH_CREATE', '${b.name} (${b.code})');
      if (context.mounted) showNotice(context, 'Created branch ${b.name}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final branches = store.fullData.branches;
    return PageFrame(
      title: 'Branches',
      subtitle: '${branches.length} branches configured',
      actions: [
        if (store.currentUser?.role == 'developer')
          FilledButton.icon(
            onPressed: () => _addBranch(context),
            icon: const Icon(Icons.add, size: 18),
            label: const Text('Add Branch'),
          ),
      ],
      child: Card(
        child: branches.isEmpty
            ? const EmptyLedgerNotice(message: 'No branches found.')
            : ListView.separated(
                itemCount: branches.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (context, index) {
                  final b = branches[index];
                  return ListTile(
                    title: Text('${b.name} (${b.code})', style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text('${b.phone ?? 'No phone'}${b.gstNumber != null ? ' · GST ${b.gstNumber}' : ''}'),
                    trailing: StatusTag(
                      label: b.active ? 'ACTIVE' : 'INACTIVE',
                      tone: b.active ? StatusTone.ok : StatusTone.neutral,
                    ),
                  );
                },
              ),
      ),
    );
  }
}
