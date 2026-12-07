import 'dart:convert';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';

class BackendApiClient {
  BackendApiClient({
    String? baseUrl,
    http.Client? httpClient,
  })  : baseUrl = (baseUrl ?? AppConfig.apiBaseUrl).replaceAll(RegExp(r'/+$'), ''),
        _http = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _http;

  Future<Map<String, dynamic>> parseInvoiceDocument({
    required Uint8List bytes,
    required String fileName,
    required String mimeType,
    List<Map<String, dynamic>> existingMedicines = const [],
    List<Map<String, dynamic>> existingSuppliers = const [],
  }) async {
    final uri = Uri.parse('$baseUrl/api/parse-invoice');
    final resp = await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({
            'fileData': base64Encode(bytes),
            'fileName': fileName,
            'mimeType': mimeType,
            'existingMedicines': existingMedicines.take(250).toList(),
            'existingSuppliers': existingSuppliers.take(100).toList(),
          }),
        )
        .timeout(const Duration(seconds: 45));

    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300 || json['success'] != true) {
      throw Exception(json['error'] ?? 'Unable to parse invoice document');
    }
    return json;
  }

  Future<Map<String, dynamic>> fetchSupportKnowledgeBase() async {
    final uri = Uri.parse('$baseUrl/api/support/kb');
    final resp = await _http.get(uri).timeout(const Duration(seconds: 10));
    return jsonDecode(resp.body) as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> querySupportChat(String message) async {
    final uri = Uri.parse('$baseUrl/api/support/chat');
    final resp = await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({'message': message}),
        )
        .timeout(const Duration(seconds: 10));
    return jsonDecode(resp.body) as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> fetchDesktopReleases() async {
    final uri = Uri.parse('$baseUrl/api/support/desktop-releases').replace(
      queryParameters: {'origin': baseUrl},
    );
    final resp = await _http.get(uri).timeout(const Duration(seconds: 10));
    return jsonDecode(resp.body) as Map<String, dynamic>;
  }

  Future<Map<String, dynamic>> computeGstSummary({
    required List<Map<String, dynamic>> invoices,
    required List<Map<String, dynamic>> grns,
    String from = '',
    String to = '',
    String branchId = '',
  }) async {
    final uri = Uri.parse('$baseUrl/api/gst/summary');
    final resp = await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({
            'invoices': invoices,
            'grns': grns,
            'from': from,
            'to': to,
            'branchId': branchId,
          }),
        )
        .timeout(const Duration(seconds: 15));
    return jsonDecode(resp.body) as Map<String, dynamic>;
  }

  Future<void> syncMinStockFlag({
    required bool minStockFeature,
    required String role,
  }) async {
    final uri = Uri.parse('$baseUrl/api/inventory/settings');
    await _http
        .post(
          uri,
          headers: {
            'Content-Type': 'application/json',
            'x-user-role': role,
          },
          body: jsonEncode({
            'minStockFeature': minStockFeature,
            'role': role,
          }),
        )
        .timeout(const Duration(seconds: 10));
  }

  Future<void> notifySystemPurge(String role) async {
    final uri = Uri.parse('$baseUrl/api/system/purge');
    await _http
        .post(
          uri,
          headers: {
            'Content-Type': 'application/json',
            'x-user-role': role,
          },
          body: jsonEncode({'role': role}),
        )
        .timeout(const Duration(seconds: 10));
  }
}
