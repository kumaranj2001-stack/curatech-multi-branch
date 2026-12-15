import 'package:intl/intl.dart';

final NumberFormat _inrFormat = NumberFormat.currency(
  locale: 'en_IN',
  symbol: '₹',
  decimalDigits: 2,
);

String formatCurrency(num amount) => _inrFormat.format(amount);

String formatDateShort(String? iso) {
  if (iso == null || iso.trim().isEmpty) return '—';
  final parsed = DateTime.tryParse(iso);
  if (parsed == null) return iso;
  return DateFormat('dd MMM yyyy').format(parsed.toLocal());
}

String todayIsoDate() => DateFormat('yyyy-MM-dd').format(DateTime.now());

int? daysUntilExpiry(String? expiryIso) {
  if (expiryIso == null || expiryIso.trim().isEmpty) return null;
  final exp = DateTime.tryParse(expiryIso);
  if (exp == null) return null;
  final now = DateTime.now();
  final today = DateTime(now.year, now.month, now.day);
  final target = DateTime(exp.year, exp.month, exp.day);
  return target.difference(today).inDays;
}

String csvEscape(String? value) {
  final raw = value ?? '';
  final trimmed = raw.trimLeft();
  final safe = (trimmed.startsWith('=') ||
          trimmed.startsWith('+') ||
          trimmed.startsWith('-') ||
          trimmed.startsWith('@') ||
          raw.startsWith('\t') ||
          raw.startsWith('\r'))
      ? "'$raw"
      : raw;
  return '"${safe.replaceAll('"', '""')}"';
}
