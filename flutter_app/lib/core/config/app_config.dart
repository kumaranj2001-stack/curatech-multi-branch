import 'dart:convert';

class FirebaseOptionsConfig {
  const FirebaseOptionsConfig({
    required this.apiKey,
    required this.authDomain,
    required this.projectId,
    required this.storageBucket,
    required this.messagingSenderId,
    required this.appId,
  });

  final String apiKey;
  final String authDomain;
  final String projectId;
  final String storageBucket;
  final String messagingSenderId;
  final String appId;

  bool get isConfigured => apiKey.isNotEmpty && projectId.isNotEmpty;
}

class FirestoreCollections {
  static const String branches = 'gp_branches';
  static const String users = 'gp_users';
  static const String medicines = 'gp_medicines';
  static const String patients = 'gp_patients';
  static const String doctors = 'gp_doctors';
  static const String invoices = 'gp_invoices';
  static const String suppliers = 'gp_suppliers';
  static const String grns = 'gp_grns';
  static const String returns = 'gp_returns';
  static const String audit = 'gp_audit';
  static const String meta = 'gp_meta';

  static const List<String> entityKeys = [
    'branches',
    'users',
    'medicines',
    'patients',
    'doctors',
    'invoices',
    'suppliers',
    'grns',
    'returns',
    'audit',
  ];

  static String byKey(String key) {
    switch (key) {
      case 'branches':
        return branches;
      case 'users':
        return users;
      case 'medicines':
        return medicines;
      case 'patients':
        return patients;
      case 'doctors':
        return doctors;
      case 'invoices':
        return invoices;
      case 'suppliers':
        return suppliers;
      case 'grns':
        return grns;
      case 'returns':
        return returns;
      case 'audit':
        return audit;
      case 'meta':
        return meta;
      default:
        throw ArgumentError('Unknown Firestore collection key: $key');
    }
  }
}

class AppConfig {
  static const String appTitle = 'CuraTech Pharmacy';
  static const String appSubtitle = 'Pharmacy Management System';
  static const String whatsappHelpdeskDisplay = '+91 89407 12139';
  static const String whatsappHelpdeskDigits = '918940712139';

  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'https://curatech-multi-branch.vercel.app',
  );

  // Matches the existing web frontend fallback snapshot unless overridden via --dart-define.
  static const String _scrambledFallback =
      'OHczMT8CMTwBCBJzfzk0ATgULCIfG3VhX2EqLTcFYT0+dGJAWEBHEj4TeTgCODxQWV8QGmE0JzU+DTsoQlteEAxhNiczN2QgIEBaHV9DLyE7bDQ7NStAWh5UXzEwMCAlLDU1UxxTXVtheXAxJCY+IEBGeVYUeXcxNCQoeTFGUVgfWzY5Jih7KyYkTVFYEBphJiYuJCgzIGFHU1lTN3doYzU8JiQORlVRXm44Jy0iIHknUVNeUV5tMzszMys1NkZBRF1EIjI3bzc5JGcPEF1XRTA0NSg4LgcgTVZVQH8nd2hjYnxtfBsKAAUGdW1gY3prNTVTe1QQDGFkaHVjcG19GwIHAgB7Z2g2Mytud0VQVAEDImBrcWB+ZnQTUVMCVCA0YWMr';
  static const String _scrambleKey = 'CURAVITE#2026';

  static Map<String, dynamic> _decodeFallback() {
    try {
      final bytes = base64Decode(_scrambledFallback);
      final keyBytes = utf8.encode(_scrambleKey);
      final out = List<int>.generate(
        bytes.length,
        (i) => bytes[i] ^ keyBytes[i % keyBytes.length],
      );
      final decoded = jsonDecode(utf8.decode(out));
      if (decoded is Map<String, dynamic>) return decoded;
    } catch (_) {
      // Ignore malformed fallback snapshot
    }
    return const {};
  }

  static final FirebaseOptionsConfig firebase = (() {
    final fb = _decodeFallback();
    const envApiKey = String.fromEnvironment('FIREBASE_API_KEY');
    const envAuthDomain = String.fromEnvironment('FIREBASE_AUTH_DOMAIN');
    const envProjectId = String.fromEnvironment('FIREBASE_PROJECT_ID');
    const envStorageBucket = String.fromEnvironment('FIREBASE_STORAGE_BUCKET');
    const envSenderId = String.fromEnvironment('FIREBASE_MESSAGING_SENDER_ID');
    const envAppId = String.fromEnvironment('FIREBASE_APP_ID');

    return FirebaseOptionsConfig(
      apiKey: envApiKey.isNotEmpty ? envApiKey : (fb['apiKey'] as String? ?? ''),
      authDomain:
          envAuthDomain.isNotEmpty ? envAuthDomain : (fb['authDomain'] as String? ?? ''),
      projectId:
          envProjectId.isNotEmpty ? envProjectId : (fb['projectId'] as String? ?? ''),
      storageBucket: envStorageBucket.isNotEmpty
          ? envStorageBucket
          : (fb['storageBucket'] as String? ?? ''),
      messagingSenderId: envSenderId.isNotEmpty
          ? envSenderId
          : (fb['messagingSenderId'] as String? ?? ''),
      appId: envAppId.isNotEmpty ? envAppId : (fb['appId'] as String? ?? ''),
    );
  })();
}
