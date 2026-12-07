import 'package:flutter_test/flutter_test.dart';
import 'package:curatech_pharmacy/core/data/firestore_rest_client.dart';

void main() {
  group('FirestoreRestClient value codec', () {
    test('round-trips strings, ints, doubles, booleans, lists, and maps', () {
      final original = <String, dynamic>{
        'name': 'Dolo 650',
        'stock': 42,
        'sellingPrice': 32.5,
        'narcotic': false,
        'tags': ['fever', 'otc'],
        'meta': {'shelf': 'A3', 'count': 2},
      };

      final encoded = FirestoreRestClient.encodeValue(original);
      final decoded = FirestoreRestClient.decodeValue(encoded) as Map<String, dynamic>;

      expect(decoded['name'], 'Dolo 650');
      expect(decoded['stock'], 42);
      expect(decoded['sellingPrice'], 32.5);
      expect(decoded['narcotic'], false);
      expect(decoded['tags'], ['fever', 'otc']);
      expect(decoded['meta'], {'shelf': 'A3', 'count': 2});
    });

    test('strips null fields recursively before serialization', () {
      final cleaned = FirestoreRestClient.removeNulls({
        'id': 'med_1',
        'mfgDate': null,
        'nested': {'a': 1, 'b': null},
      });

      expect(cleaned.containsKey('mfgDate'), false);
      expect(cleaned['nested'], {'a': 1});
    });
  });
}
