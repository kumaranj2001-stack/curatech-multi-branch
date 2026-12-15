import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/config/app_config.dart';
import '../../core/platform/platform_exporter.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class SupportUtilitiesSection extends StatefulWidget {
  const SupportUtilitiesSection({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<SupportUtilitiesSection> createState() => _SupportUtilitiesSectionState();
}

class _SupportUtilitiesSectionState extends State<SupportUtilitiesSection> {
  Future<void> _openWhatsApp() async {
    final user = widget.store.currentUser;
    final msg = Uri.encodeComponent(
      'Hello CuraTech Pharmacy Support,\nUser: ${user?.name ?? 'Staff'} (${user?.role ?? 'staff'})',
    );
    final uri = Uri.parse('https://wa.me/${AppConfig.whatsappHelpdeskDigits}?text=$msg');
    await launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  Future<void> _openLiveKbDialog() async {
    final queryCtrl = TextEditingController();
    String answer = 'Ask about GRN entry, sales billing, batch stock, or GST filing.';
    List<dynamic> articles = const [];

    try {
      final kb = await widget.store.api.fetchSupportKnowledgeBase();
      articles = kb['articles'] as List<dynamic>? ?? const [];
    } catch (_) {
      // Offline fallback remains usable
    }

    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Support & Knowledge Base'),
          content: SizedBox(
            width: 520,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: queryCtrl,
                          decoration: const InputDecoration(
                            hintText: 'Search operational guide (e.g. GRN, GST, Billing)...',
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                      FilledButton(
                        onPressed: () async {
                          try {
                            final res = await widget.store.api.querySupportChat(queryCtrl.text);
                            setModalState(() {
                              answer = res['answer'] as String? ?? answer;
                            });
                          } catch (_) {
                            setModalState(() {
                              answer = 'Unable to reach remote knowledge base right now.';
                            });
                          }
                        },
                        child: const Text('Ask'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      border: Border.all(color: Theme.of(ctx).dividerColor),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(answer),
                  ),
                  if (articles.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    for (final a in articles.take(5))
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text((a as Map)['title']?.toString() ?? ''),
                        subtitle: Text(a['summary']?.toString() ?? ''),
                        onTap: () {
                          final steps = (a['steps'] as List<dynamic>? ?? const []).join('\n• ');
                          setModalState(() {
                            answer = '${a['title']}\n\n• $steps';
                          });
                        },
                      ),
                  ],
                ],
              ),
            ),
          ),
          actions: [
            if (widget.store.flags.utilWhatsapp)
              TextButton(onPressed: _openWhatsApp, child: const Text('WhatsApp Support')),
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
          ],
        ),
      ),
    );
  }

  Future<void> _openDownloadsDialog() async {
    List<dynamic> releases = const [];
    try {
      final resp = await widget.store.api.fetchDesktopReleases();
      releases = resp['releases'] as List<dynamic>? ?? const [];
    } catch (_) {
      releases = const [];
    }

    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Native Apps & Web Portal'),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Live Web Portal'),
                  subtitle: Text(AppConfig.apiBaseUrl),
                  trailing: TextButton(
                    onPressed: () => launchUrl(
                      Uri.parse(AppConfig.apiBaseUrl),
                      mode: LaunchMode.externalApplication,
                    ),
                    child: const Text('Open'),
                  ),
                ),
                const Divider(),
                if (releases.isEmpty)
                  const Text('Release catalog unavailable offline.')
                else
                  for (final rel in releases)
                    if (rel is Map<String, dynamic>)
                      ListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        title: Text('${rel['platform'] ?? ''}'),
                        subtitle: Text('${rel['badge'] ?? ''} · ${rel['size'] ?? ''}'),
                        trailing: rel['ready'] == true && (rel['downloadUrl'] as String? ?? '').isNotEmpty
                            ? TextButton(
                                onPressed: () {
                                  final rawUrl = (rel['downloadUrl'] as String).trim();
                                  final target = rawUrl.startsWith('http')
                                      ? rawUrl
                                      : '${AppConfig.apiBaseUrl}$rawUrl';
                                  final parsed = Uri.tryParse(target);
                                  if (parsed == null || parsed.scheme != 'https') {
                                    showNotice(context, 'Blocked insecure download link');
                                    return;
                                  }
                                  launchUrl(parsed, mode: LaunchMode.externalApplication);
                                },
                                child: const Text('Download'),
                              )
                            : const StatusTag(label: 'Pending'),
                      ),
              ],
            ),
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }

  Future<void> _openGstDialog() async {
    final d = widget.store.data;
    final outwardTotal = d.invoices.fold<double>(0, (s, i) => s + i.total);
    final purchaseItc = d.grns
        .where((g) => g.status == 'approved')
        .fold<double>(0, (s, g) => s + g.taxAmount);

    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('GST Filing Utility (GSTR-1 & GSTR-3B)'),
        content: SizedBox(
          width: 460,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Invoices in scope: ${d.invoices.length}'),
              const SizedBox(height: 6),
              Text('Outward Supplies Total: ${formatCurrency(outwardTotal)}'),
              const SizedBox(height: 6),
              Text('Eligible Approved GRN ITC: ${formatCurrency(purchaseItc)}'),
            ],
          ),
        ),
        actions: [
          OutlinedButton(
            onPressed: () async {
              final payload = const JsonEncoder.withIndent('  ').convert({
                'generatedAt': DateTime.now().toUtc().toIso8601String(),
                'invoiceCount': d.invoices.length,
                'outwardTotal': outwardTotal,
                'eligiblePurchaseItc': purchaseItc,
              });
              final path = await exportTextDocument(
                filename: 'curatech-gstr3b-${todayIsoDate()}.json',
                content: payload,
              );
              if (ctx.mounted) {
                Navigator.pop(ctx);
                showNotice(context, 'Exported GSTR-3B JSON to $path');
              }
            },
            child: const Text('Export GSTR-3B JSON'),
          ),
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Close')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final flags = widget.store.flags;
    final showLiveChat = flags.utilLiveChat;
    final showWhatsapp = flags.utilWhatsapp;
    final showNativeApps = flags.utilNativeApps;
    final showGstFiling = flags.utilGstFiling;

    if (!showLiveChat && !showWhatsapp && !showNativeApps && !showGstFiling) {
      return const SizedBox.shrink();
    }

    return Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(16, 14, 16, 10),
            child: Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Text(
                  'Support & Operational Utilities',
                  style: TextStyle(fontWeight: FontWeight.w700, fontSize: 15),
                ),
                StatusTag(label: 'All Roles', tone: StatusTone.ok),
              ],
            ),
          ),
          const Divider(height: 1),
          if (showLiveChat) ...[
            ListTile(
              leading: const Icon(Icons.chat_bubble_outline),
              title: const Text('Live Chat & Knowledge Base'),
              subtitle: const Text('Step-by-step guides for GRN entry, billing, and batch inventory'),
              trailing: OutlinedButton(
                onPressed: _openLiveKbDialog,
                child: const Text('Open'),
              ),
            ),
            const Divider(height: 1),
          ],
          if (showWhatsapp) ...[
            ListTile(
              leading: const Icon(Icons.support_agent_outlined),
              title: const Text('WhatsApp Helpdesk'),
              subtitle: const Text(AppConfig.whatsappHelpdeskDisplay),
              trailing: FilledButton.tonal(
                onPressed: _openWhatsApp,
                child: const Text('Message'),
              ),
            ),
            const Divider(height: 1),
          ],
          if (showNativeApps) ...[
            ListTile(
              leading: const Icon(Icons.devices_outlined),
              title: const Text('Native Apps & Web Portal'),
              subtitle: const Text('Desktop builds, mobile links, and live web portal'),
              trailing: OutlinedButton(
                onPressed: _openDownloadsDialog,
                child: const Text('Open Portal'),
              ),
            ),
            const Divider(height: 1),
          ],
          if (showGstFiling)
            ListTile(
              leading: const Icon(Icons.receipt_outlined),
              title: const Text('GST Filing Utility'),
              subtitle: const Text('Inspect GSTR-1 outward sales and GSTR-3B ITC summaries'),
              trailing: OutlinedButton(
                onPressed: _openGstDialog,
                child: const Text('Inspect'),
              ),
            ),
        ],
      ),
    );
  }
}
