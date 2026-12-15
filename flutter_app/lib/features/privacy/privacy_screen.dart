import 'package:flutter/material.dart';

class PrivacyScreen extends StatelessWidget {
  const PrivacyScreen({super.key, this.onBack});

  final VoidCallback? onBack;

  static const _sections = [
    (
      title: 'Personal & Health Information',
      body:
          'CuraTech stores only the patient names, phone numbers, prescription details, and dispensing history needed to operate the pharmacy.',
    ),
    (
      title: 'Operational Purpose Only',
      body:
          'Records are used exclusively for patient management, prescription tracking, inventory control, GRN processing, billing, and tax reporting.',
    ),
    (
      title: 'Transaction & Payment Records',
      body:
          'Invoices, discounts, and purchase totals are recorded with branch-scoped accountability and audit logging.',
    ),
    (
      title: 'Role-Based Access & Credential Protection',
      body:
          'Staff, Admin, Super Admin, and Developer accounts enforce branch-scoped RBAC. Account credentials are verified securely and activity events are recorded in the audit ledger.',
    ),
    (
      title: 'Storage, Backups & Control',
      body:
          'Operational records synchronize over HTTPS with your pharmacy Firestore deployment and can be exported from Settings at any time.',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        leading: onBack != null
            ? IconButton(onPressed: onBack, tooltip: 'Back', icon: const Icon(Icons.arrow_back))
            : null,
        title: const Text('Privacy Policy'),
      ),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Center(
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 760),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    'CuraTech Pharmacy Management System',
                    style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 4),
                  Text(
                    'Effective ${DateTime.now().year}',
                    style: theme.textTheme.bodySmall?.copyWith(
                      color: theme.colorScheme.onSurface.withValues(alpha: 0.6),
                    ),
                  ),
                  const SizedBox(height: 16),
                  Container(
                    decoration: BoxDecoration(
                      color: theme.cardTheme.color,
                      border: Border.all(color: theme.dividerColor),
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: Column(
                      children: [
                        for (var i = 0; i < _sections.length; i++) ...[
                          Padding(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(
                                  '${(i + 1).toString().padLeft(2, '0')}. ${_sections[i].title}',
                                  style: theme.textTheme.titleSmall?.copyWith(
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  _sections[i].body,
                                  style: theme.textTheme.bodyMedium?.copyWith(height: 1.45),
                                ),
                              ],
                            ),
                          ),
                          if (i < _sections.length - 1) Divider(height: 1, color: theme.dividerColor),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
