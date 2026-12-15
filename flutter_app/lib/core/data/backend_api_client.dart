import 'dart:convert';
import 'dart:typed_data';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';

class BackendApiClient {
  BackendApiClient({
    String? baseUrl,
    http.Client? httpClient,
  })  : baseUrl = _sanitizeBaseUrl(baseUrl ?? AppConfig.apiBaseUrl),
        _http = httpClient ?? http.Client();

  final String baseUrl;
  final http.Client _http;
  String? _sessionToken;

  static String _sanitizeBaseUrl(String raw) {
    final trimmed = raw.trim().replaceAll(RegExp(r'/+$'), '');
    final parsed = Uri.tryParse(trimmed);
    if (parsed == null) return 'https://curatech-multi-branch.vercel.app';
    if (parsed.scheme == 'https' && parsed.host.isNotEmpty) return parsed.toString();
    if (parsed.scheme == 'http' && (parsed.host == 'localhost' || parsed.host == '127.0.0.1')) {
      return parsed.toString();
    }
    return 'https://curatech-multi-branch.vercel.app';
  }

  void setSessionToken(String? token) {
    final clean = token?.trim() ?? '';
    _sessionToken = clean.isEmpty ? null : clean;
  }

  String? get sessionToken => _sessionToken;

  Map<String, String> _headers([Map<String, String>? extra]) => {
        if (extra != null) ...extra,
        if (_sessionToken != null) 'Authorization': 'Bearer $_sessionToken',
      };

  Future<Map<String, dynamic>> login(String username, String password) async {
    final uri = Uri.parse('$baseUrl/api/auth/login');
    final resp = await _http
        .post(
          uri,
          headers: const {'Content-Type': 'application/json'},
          body: jsonEncode({'username': username, 'password': password}),
        )
        .timeout(const Duration(seconds: 15));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode >= 200 && resp.statusCode < 300 && json['success'] == true) {
      final token = json['token'] as String?;
      if (token != null && token.isNotEmpty) {
        setSessionToken(token);
      }
    }
    return {'statusCode': resp.statusCode, ...json};
  }

  Future<void> logout() async {
    if (_sessionToken == null) return;
    try {
      final uri = Uri.parse('$baseUrl/api/auth/logout');
      await _http.post(uri, headers: _headers()).timeout(const Duration(seconds: 8));
    } catch (_) {
      // Best-effort revocation; local session token is still cleared
    } finally {
      _sessionToken = null;
    }
  }

  Future<Map<String, dynamic>> createUser(Map<String, dynamic> userPayload) async {
    final uri = Uri.parse('$baseUrl/api/users');
    final resp = await _http
        .post(
          uri,
          headers: _headers(const {'Content-Type': 'application/json'}),
          body: jsonEncode({'user': userPayload}),
        )
        .timeout(const Duration(seconds: 15));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300 || json['success'] != true) {
      throw Exception(json['error'] ?? 'Unable to create user');
    }
    return json;
  }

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
          headers: _headers(const {'Content-Type': 'application/json'}),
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
    final resp = await _http.get(uri, headers: _headers()).timeout(const Duration(seconds: 10));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception(json['error'] ?? 'Failed to fetch support knowledge base');
    }
    return json;
  }

  Future<Map<String, dynamic>> querySupportChat(String message) async {
    final uri = Uri.parse('$baseUrl/api/support/chat');
    final resp = await _http
        .post(
          uri,
          headers: _headers(const {'Content-Type': 'application/json'}),
          body: jsonEncode({'message': message}),
        )
        .timeout(const Duration(seconds: 10));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception(json['error'] ?? 'Support query failed');
    }
    return json;
  }

  Future<Map<String, dynamic>> fetchDesktopReleases() async {
    final uri = Uri.parse('$baseUrl/api/support/desktop-releases').replace(
      queryParameters: {'origin': baseUrl},
    );
    final resp = await _http.get(uri, headers: _headers()).timeout(const Duration(seconds: 10));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception(json['error'] ?? 'Failed to fetch release metadata');
    }
    return json;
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
          headers: _headers(const {'Content-Type': 'application/json'}),
          body: jsonEncode({
            'invoices': invoices,
            'grns': grns,
            'from': from,
            'to': to,
            'branchId': branchId,
          }),
        )
        .timeout(const Duration(seconds: 15));
    final json = jsonDecode(resp.body) as Map<String, dynamic>;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception(json['error'] ?? 'Failed to compute GST summary');
    }
    return json;
  }

  Future<void> syncMinStockFlag({
    required bool minStockFeature,
  }) async {
    final uri = Uri.parse('$baseUrl/api/inventory/settings');
    final resp = await _http
        .post(
          uri,
          headers: _headers(const {'Content-Type': 'application/json'}),
          body: jsonEncode({
            'minStockFeature': minStockFeature,
          }),
        )
        .timeout(const Duration(seconds: 10));
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception('Failed to sync settings');
    }
  }

  Future<void> notifySystemPurge() async {
    final uri = Uri.parse('$baseUrl/api/system/purge');
    final resp = await _http
        .post(
          uri,
          headers: _headers(const {'Content-Type': 'application/json'}),
          body: jsonEncode({'confirm': true}),
        )
        .timeout(const Duration(seconds: 10));
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw Exception('Failed to purge system state');
    }
  }
}
