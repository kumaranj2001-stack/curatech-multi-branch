import 'package:flutter/material.dart';
import '../../core/models/user_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/widgets/common_widgets.dart';

class UsersScreen extends StatelessWidget {
  const UsersScreen({super.key, required this.store});
  final PharmacyStore store;

  Future<void> _addUser(BuildContext context) async {
    final nameCtrl = TextEditingController();
    final userCtrl = TextEditingController();
    final passCtrl = TextEditingController();
    var role = 'staff';
    var branchId = store.activeBranchId;

    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Create User'),
          content: SizedBox(
            width: 380,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Full Name *')),
                const SizedBox(height: 10),
                TextField(controller: userCtrl, decoration: const InputDecoration(labelText: 'Username *')),
                const SizedBox(height: 10),
                TextField(
                  controller: passCtrl,
                  obscureText: true,
                  decoration: const InputDecoration(labelText: 'Password *'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  value: role,
                  decoration: const InputDecoration(labelText: 'Role'),
                  items: const [
                    DropdownMenuItem(value: 'staff', child: Text('Staff')),
                    DropdownMenuItem(value: 'admin', child: Text('Admin')),
                    DropdownMenuItem(value: 'superadmin', child: Text('Super Admin')),
                  ],
                  onChanged: (v) => setModalState(() => role = v ?? 'staff'),
                ),
                if (role != 'superadmin' && store.fullData.branches.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    value: branchId,
                    decoration: const InputDecoration(labelText: 'Branch'),
                    items: store.fullData.branches
                        .map((b) => DropdownMenuItem(value: b.id, child: Text(b.name)))
                        .toList(),
                    onChanged: (v) => setModalState(() => branchId = v ?? branchId),
                  ),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Create')),
          ],
        ),
      ),
    );
    if (ok == true &&
        nameCtrl.text.trim().isNotEmpty &&
        userCtrl.text.trim().isNotEmpty &&
        passCtrl.text.isNotEmpty) {
      final newUser = AppUser(
        id: generateId('u'),
        username: userCtrl.text.trim(),
        password: passCtrl.text,
        name: nameCtrl.text.trim(),
        role: role,
        branchId: role == 'superadmin' ? null : branchId,
        active: true,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );
      await store.upsertEntity('users', newUser.id, newUser.toJson());
      await store.recordAudit('USER_CREATE', '${newUser.username} ($role)');
      if (context.mounted) showNotice(context, 'Created user ${newUser.username}');
    }
  }

  @override
  Widget build(BuildContext context) {
    final users = store.data.users;
    return PageFrame(
      title: 'Users',
      subtitle: '${users.length} accounts in scope',
      actions: [
        if (isAdminLikeRole(store.currentUser?.role))
          FilledButton.icon(
            onPressed: () => _addUser(context),
            icon: const Icon(Icons.person_add_outlined, size: 18),
            label: const Text('Add User'),
          ),
      ],
      child: Card(
        child: users.isEmpty
            ? const EmptyLedgerNotice(message: 'No users found.')
            : ListView.separated(
                itemCount: users.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (context, index) {
                  final u = users[index];
                  return ListTile(
                    title: Text('${u.name} (${u.username})', style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text('Role: ${u.role.toUpperCase()}'),
                    trailing: StatusTag(
                      label: u.active ? 'ACTIVE' : 'DISABLED',
                      tone: u.active ? StatusTone.ok : StatusTone.danger,
                    ),
                  );
                },
              ),
      ),
    );
  }
}
