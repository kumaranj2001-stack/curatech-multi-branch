import 'dart:convert';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';

class FirestoreRestException implements Exception {
  FirestoreRestException(this.message, {this.statusCode});
  final String message;
  final int? statusCode;

  @override
  String toString() => 'FirestoreRestException($statusCode): $message';
}

/// Pure-Dart Firestore REST v1 client.
/// Works identically across Android, iOS, Windows, macOS, and Linux without
/// platform-specific C++ desktop channel constraints.
class FirestoreRestClient {
  FirestoreRestClient({
    required this.config,
    http.Client? httpClient,
  }) : _http = httpClient ?? http.Client();

  final FirebaseOptionsConfig config;
  final http.Client _http;
  String? _bearerToken;

  void setBearerToken(String? token) {
    final clean = token?.trim() ?? '';
    _bearerToken = clean.isEmpty ? null : clean;
  }

  static void _assertSafeSegment(String segment, String label) {
    if (segment.isEmpty || segment.contains('/') || segment.contains('..')) {
      throw FirestoreRestException('Invalid Firestore $label identifier');
    }
  }

  String get _baseRoot =>
      'https://firestore.googleapis.com/v1/projects/${config.projectId}/databases/(default)/documents';

  Map<String, String> get _headers => {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        if (_bearerToken != null) 'Authorization': 'Bearer $_bearerToken',
      };

  Uri _docUri(String collection, String docId, [Map<String, String>? extraQuery]) {
    _assertSafeSegment(collection, 'collection');
    _assertSafeSegment(docId, 'document');
    final query = <String, String>{
      if (config.apiKey.isNotEmpty) 'key': config.apiKey,
      ...?extraQuery,
    };
    return Uri.parse('$_baseRoot/$collection/$docId').replace(queryParameters: query);
  }

  Uri _collectionUri(String collection, [Map<String, String>? extraQuery]) {
    _assertSafeSegment(collection, 'collection');
    final query = <String, String>{
      if (config.apiKey.isNotEmpty) 'key': config.apiKey,
      ...?extraQuery,
    };
    return Uri.parse('$_baseRoot/$collection').replace(queryParameters: query);
  }

  Future<List<Map<String, dynamic>>> listCollection(
    String collection, {
    int pageSize = 300,
  }) async {
    final results = <Map<String, dynamic>>[];
    String? pageToken;

    do {
      final uri = _collectionUri(collection, {
        'pageSize': '$pageSize',
        if (pageToken != null && pageToken.isNotEmpty) 'pageToken': pageToken,
      });
      final resp = await _http.get(uri, headers: _headers).timeout(const Duration(seconds: 15));
      if (resp.statusCode == 404) {
        return results;
      }
      if (resp.statusCode < 200 || resp.statusCode >= 300) {
        throw FirestoreRestException(
          _extractErrorMessage(resp.body),
          statusCode: resp.statusCode,
        );
      }

      final payload = jsonDecode(resp.body) as Map<String, dynamic>;
      final docs = payload['documents'] as List<dynamic>? ?? const [];
      for (final raw in docs) {
        if (raw is Map<String, dynamic>) {
          results.add(decodeDocument(raw));
        }
      }
      pageToken = payload['nextPageToken'] as String?;
    } while (pageToken != null && pageToken.isNotEmpty);

    return results;
  }

  Future<Map<String, dynamic>?> getDocument(String collection, String docId) async {
    final resp = await _http
        .get(_docUri(collection, docId), headers: _headers)
        .timeout(const Duration(seconds: 15));
    if (resp.statusCode == 404) return null;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw FirestoreRestException(
        _extractErrorMessage(resp.body),
        statusCode: resp.statusCode,
      );
    }
    final payload = jsonDecode(resp.body) as Map<String, dynamic>;
    return decodeDocument(payload);
  }

  Future<void> setDocument(
    String collection,
    String docId,
    Map<String, dynamic> data, {
    bool merge = false,
  }) async {
    final cleaned = removeNulls(data);
    final encodedFields = <String, dynamic>{};
    for (final entry in cleaned.entries) {
      encodedFields[entry.key] = encodeValue(entry.value);
    }

    Uri uri;
    if (merge && cleaned.isNotEmpty) {
      final base = _docUri(collection, docId);
      final maskParams = cleaned.keys
          .map((k) => 'updateMask.fieldPaths=${Uri.encodeQueryComponent(k)}')
          .join('&');
      final sep = base.query.isEmpty ? '?' : '&';
      uri = Uri.parse('${base.toString()}$sep$maskParams');
    } else {
      uri = _docUri(collection, docId);
    }

    final resp = await _http
        .patch(
          uri,
          headers: _headers,
          body: jsonEncode({'fields': encodedFields}),
        )
        .timeout(const Duration(seconds: 15));

    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw FirestoreRestException(
        _extractErrorMessage(resp.body),
        statusCode: resp.statusCode,
      );
    }
  }

  Future<void> deleteDocument(String collection, String docId) async {
    final resp = await _http
        .delete(_docUri(collection, docId), headers: _headers)
        .timeout(const Duration(seconds: 15));
    if (resp.statusCode == 404) return;
    if (resp.statusCode < 200 || resp.statusCode >= 300) {
      throw FirestoreRestException(
        _extractErrorMessage(resp.body),
        statusCode: resp.statusCode,
      );
    }
  }

  static Map<String, dynamic> decodeDocument(Map<String, dynamic> doc) {
    final name = doc['name'] as String? ?? '';
    final docId = name.isNotEmpty ? name.split('/').last : '';
    final rawFields = doc['fields'] as Map<String, dynamic>? ?? const {};
    final decoded = <String, dynamic>{};
    for (final entry in rawFields.entries) {
      decoded[entry.key] = decodeValue(entry.value);
    }
    if (docId.isNotEmpty && (!decoded.containsKey('id') || decoded['id'] == null)) {
      decoded['id'] = docId;
    }
    return decoded;
  }

  static dynamic decodeValue(dynamic wrapped) {
    if (wrapped is! Map<String, dynamic>) return wrapped;
    if (wrapped.containsKey('nullValue')) return null;
    if (wrapped.containsKey('stringValue')) return wrapped['stringValue'] as String?;
    if (wrapped.containsKey('booleanValue')) return wrapped['booleanValue'] as bool?;
    if (wrapped.containsKey('integerValue')) {
      return int.tryParse('${wrapped['integerValue']}') ?? 0;
    }
    if (wrapped.containsKey('doubleValue')) {
      return (wrapped['doubleValue'] as num?)?.toDouble() ?? 0.0;
    }
    if (wrapped.containsKey('timestampValue')) {
      return wrapped['timestampValue'] as String?;
    }
    if (wrapped.containsKey('arrayValue')) {
      final arr = wrapped['arrayValue'] as Map<String, dynamic>? ?? const {};
      final values = arr['values'] as List<dynamic>? ?? const [];
      return values.map(decodeValue).toList();
    }
    if (wrapped.containsKey('mapValue')) {
      final mp = wrapped['mapValue'] as Map<String, dynamic>? ?? const {};
      final fields = mp['fields'] as Map<String, dynamic>? ?? const {};
      final out = <String, dynamic>{};
      for (final entry in fields.entries) {
        out[entry.key] = decodeValue(entry.value);
      }
      return out;
    }
    return null;
  }

  static Map<String, dynamic> encodeValue(dynamic value) {
    if (value == null) {
      return {'nullValue': null};
    }
    if (value is bool) {
      return {'booleanValue': value};
    }
    if (value is int) {
      return {'integerValue': value.toString()};
    }
    if (value is double) {
      if (value.isNaN || value.isInfinite) {
        return {'doubleValue': 0.0};
      }
      return {'doubleValue': value};
    }
    if (value is num) {
      return {'doubleValue': value.toDouble()};
    }
    if (value is String) {
      return {'stringValue': value};
    }
    if (value is List) {
      return {
        'arrayValue': {
          'values': value.map(encodeValue).toList(),
        },
      };
    }
    if (value is Map) {
      final fields = <String, dynamic>{};
      for (final entry in value.entries) {
        if (entry.value != null) {
          fields['${entry.key}'] = encodeValue(entry.value);
        }
      }
      return {
        'mapValue': {'fields': fields},
      };
    }
    return {'stringValue': value.toString()};
  }

  static Map<String, dynamic> removeNulls(Map<String, dynamic> source) {
    final out = <String, dynamic>{};
    for (final entry in source.entries) {
      final v = entry.value;
      if (v == null) continue;
      if (v is Map<String, dynamic>) {
        out[entry.key] = removeNulls(v);
      } else if (v is List) {
        out[entry.key] = v
            .map((item) => item is Map<String, dynamic> ? removeNulls(item) : item)
            .toList();
      } else {
        out[entry.key] = v;
      }
    }
    return out;
  }

  static String _extractErrorMessage(String body) {
    try {
      final parsed = jsonDecode(body);
      if (parsed is Map<String, dynamic>) {
        final err = parsed['error'];
        if (err is Map<String, dynamic> && err['message'] is String) {
          final msg = (err['message'] as String).replaceAll(RegExp(r'[\r\n]+'), ' ').trim();
          if (msg.isNotEmpty) {
            return msg.length > 160 ? msg.substring(0, 160) : msg;
          }
        }
      }
    } catch (_) {
      // Ignore malformed error body
    }
    return 'Firestore request failed';
  }
}
