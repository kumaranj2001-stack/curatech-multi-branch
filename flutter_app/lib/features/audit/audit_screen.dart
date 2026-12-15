import 'package:flutter/material.dart';
import '../../core/platform/platform_exporter.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class AuditScreen extends StatelessWidget {
  const AuditScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  Widget build(BuildContext context) {
    final entries = store.data.audit;
    return PageFrame(
      title: 'Audit Log',
      subtitle: '${entries.length} recorded events',
      actions: [
        OutlinedButton.icon(
          onPressed: entries.isEmpty
              ? null
              : () async {
                  final csv = StringBuffer('Timestamp,User,Action,Details\n');
                  for (final e in entries) {
                    csv.writeln('${csvEscape(e.timestamp)},${csvEscape(e.user)},${csvEscape(e.action)},${csvEscape(e.details)}');
                  }
                  final path = await exportTextDocument(
                    filename: 'curatech-audit-${todayIsoDate()}.csv',
                    content: csv.toString(),
                  );
                  if (context.mounted) showNotice(context, 'Exported audit log to $path');
                },
          icon: const Icon(Icons.download_outlined, size: 18),
          label: const Text('Export CSV'),
        ),
        if (store.currentUser?.role == 'developer')
          OutlinedButton(
            onPressed: () async {
              await store.clearAuditLog();
              if (context.mounted) showNotice(context, 'Audit log cleared');
            },
            child: const Text('Clear Log'),
          ),
      ],
      child: Card(
        child: entries.isEmpty
            ? const EmptyLedgerNotice(message: 'No audit events recorded.')
            : ListView.separated(
                itemCount: entries.length,
                separatorBuilder: (_, __) => const Divider(height: 1),
                itemBuilder: (context, index) {
                  final e = entries[index];
                  return ListTile(
                    dense: true,
                    title: Text('${e.action} · ${e.user}', style: const TextStyle(fontWeight: FontWeight.w600)),
                    subtitle: Text(e.details ?? '—'),
                    trailing: Text(formatDateShort(e.timestamp)),
                  );
                },
              ),
      ),
    );
  }
}
