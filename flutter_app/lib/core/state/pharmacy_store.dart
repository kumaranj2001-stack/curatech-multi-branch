import 'dart:async';
import 'dart:convert';
import 'dart:math';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';
import '../config/app_config.dart';
import '../data/backend_api_client.dart';
import '../data/firestore_rest_client.dart';
import '../models/app_data.dart';
import '../models/feature_flags.dart';
import '../models/inventory_models.dart';
import '../models/transaction_models.dart';
import '../models/user_models.dart';

String generateId([String prefix = 'id']) {
  final rand = Random();
  final suffix = List.generate(5, (_) => rand.nextInt(36).toRadixString(36)).join();
  return '${prefix}_${DateTime.now().millisecondsSinceEpoch.toRadixString(36)}$suffix';
}

class AuthResult {
  const AuthResult({required this.ok, this.message});
  final bool ok;
  final String? message;
}

class PharmacyStore extends ChangeNotifier {
  PharmacyStore({
    FirestoreRestClient? firestore,
    BackendApiClient? api,
  })  : _firestore = firestore ?? FirestoreRestClient(config: AppConfig.firebase),
        _api = api ?? BackendApiClient();

  final FirestoreRestClient _firestore;
  final BackendApiClient _api;

  BackendApiClient get api => _api;

  AppData _fullData = const AppData();
  FeatureFlags _flags = const FeatureFlags();
  StaffPlanLimits _customStaffPlanLimits = const StaffPlanLimits();
  Map<String, PaymentSettings> _branchPayments = {};
  Map<String, StoreProfile> _branchProfiles = {};
  ClearCutoffs _cutoffs = const ClearCutoffs();

  AppUser? _currentUser;
  Branch? _currentBranch;
  String? _viewBranchId;
  ThemeMode _themeMode = ThemeMode.light;

  bool _cloudReady = false;
  bool _cloudSyncing = false;
  String _cloudError = '';
  Timer? _pollTimer;

  static const _themePrefKey = 'curatech_theme_mode';

  AppUser? get currentUser => _currentUser;
  Branch? get currentBranch => _currentBranch;
  String? get viewBranchId => _viewBranchId;
  FeatureFlags get flags => _flags;
  StaffPlanLimits get customStaffPlanLimits => _customStaffPlanLimits;
  Map<String, PaymentSettings> get branchPayments => _branchPayments;
  Map<String, StoreProfile> get branchProfiles => _branchProfiles;
  ThemeMode get themeMode => _themeMode;
  bool get cloudReady => _cloudReady;
  bool get cloudSyncing => _cloudSyncing;
  String get cloudError => _cloudError;

  String get activeBranchId {
    if (!_flags.multiBranch) {
      return _fullData.branches.isNotEmpty ? _fullData.branches.first.id : 'br_main';
    }
    if (_viewBranchId != null && _viewBranchId!.isNotEmpty) return _viewBranchId!;
    if (_currentUser?.branchId != null && _currentUser!.branchId!.isNotEmpty) {
      return _currentUser!.branchId!;
    }
    if (_currentBranch != null) return _currentBranch!.id;
    return _fullData.branches.isNotEmpty ? _fullData.branches.first.id : 'br_main';
  }

  /// Branch-scoped view of AppData matching `src/store/store.tsx`.
  AppData get data {
    final base = _applyCutoffs(_fullData);
    final role = _currentUser?.role;
    final scopeId = isOverseerRole(role)
        ? (_flags.multiBranch ? _viewBranchId : null)
        : (_currentUser?.branchId ?? _currentBranch?.id);

    if (scopeId == null || scopeId.isEmpty) return base;

    final mainBranchId = base.branches.isNotEmpty ? base.branches.first.id : 'br_main';
    bool inBranch(String? itemBranchId) {
      if (itemBranchId == null || itemBranchId.isEmpty) {
        return scopeId == mainBranchId;
      }
      return itemBranchId == scopeId;
    }

    return base.copyWith(
      users: base.users
          .where((u) => isOverseerRole(u.role) || inBranch(u.branchId))
          .toList(),
      medicines: base.medicines.where((m) => inBranch(m.branchId)).toList(),
      patients: base.patients.where((p) => inBranch(p.branchId)).toList(),
      doctors: base.doctors.where((d) => inBranch(d.branchId)).toList(),
      invoices: base.invoices.where((i) => inBranch(i.branchId)).toList(),
      suppliers: base.suppliers.where((s) => inBranch(s.branchId)).toList(),
      grns: base.grns.where((g) => inBranch(g.branchId)).toList(),
      returns: base.returns.where((r) => inBranch(r.branchId)).toList(),
      audit: base.audit.where((a) => inBranch(a.branchId)).toList(),
    );
  }

  AppData get fullData => _applyCutoffs(_fullData);

  Future<void> initialize() async {
    final prefs = await SharedPreferences.getInstance();
    final savedTheme = prefs.getString(_themePrefKey);
    if (savedTheme == 'dark') _themeMode = ThemeMode.dark;
    notifyListeners();

    await syncFromCloud();
    _pollTimer?.cancel();
    _pollTimer = Timer.periodic(const Duration(seconds: 25), (_) {
      syncFromCloud(silent: true);
    });
  }

  @override
  void dispose() {
    _pollTimer?.cancel();
    super.dispose();
  }

  Future<void> toggleTheme() async {
    _themeMode = _themeMode == ThemeMode.light ? ThemeMode.dark : ThemeMode.light;
    notifyListeners();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_themePrefKey, _themeMode == ThemeMode.dark ? 'dark' : 'light');
  }

  Future<void> syncFromCloud({bool silent = false}) async {
    if (!AppConfig.firebase.isConfigured) {
      _cloudError = 'Firebase configuration is missing.';
      _cloudReady = false;
      notifyListeners();
      return;
    }

    if (!silent) {
      _cloudSyncing = true;
      notifyListeners();
    }

    try {
      final results = await Future.wait([
        _firestore.listCollection(FirestoreCollections.branches),
        _firestore.listCollection(FirestoreCollections.users),
        _firestore.listCollection(FirestoreCollections.medicines),
        _firestore.listCollection(FirestoreCollections.patients),
        _firestore.listCollection(FirestoreCollections.doctors),
        _firestore.listCollection(FirestoreCollections.invoices),
        _firestore.listCollection(FirestoreCollections.suppliers),
        _firestore.listCollection(FirestoreCollections.grns),
        _firestore.listCollection(FirestoreCollections.returns),
        _firestore.listCollection(FirestoreCollections.audit),
        _firestore.getDocument(FirestoreCollections.meta, 'app'),
      ]);

      final metaDoc = results[10] as Map<String, dynamic>?;
      if (metaDoc != null) {
        _cutoffs = ClearCutoffs(
          auditClearedAt: metaDoc['auditClearedAt'] as String?,
          invoicesClearedAt: metaDoc['invoicesClearedAt'] as String?,
          medicinesClearedAt: metaDoc['medicinesClearedAt'] as String?,
          grnsClearedAt: metaDoc['grnsClearedAt'] as String?,
          returnsClearedAt: metaDoc['returnsClearedAt'] as String?,
        );
        final ff = metaDoc['featureFlags'];
        if (ff is Map<String, dynamic>) {
          _flags = FeatureFlags.fromJson(ff);
        }
        final lim = metaDoc['customStaffPlanLimits'];
        if (lim is Map<String, dynamic>) {
          _customStaffPlanLimits = StaffPlanLimits.fromJson(lim);
        }
        final bp = metaDoc['branchPayments'];
        if (bp is Map<String, dynamic>) {
          _branchPayments = bp.map(
            (k, v) => MapEntry(k, PaymentSettings.fromJson(Map<String, dynamic>.from(v as Map))),
          );
        }
        final prof = metaDoc['branchProfiles'];
        if (prof is Map<String, dynamic>) {
          _branchProfiles = prof.map(
            (k, v) => MapEntry(k, StoreProfile.fromJson(Map<String, dynamic>.from(v as Map))),
          );
        }
      }

      _fullData = AppData(
        branches: (results[0] as List<Map<String, dynamic>>).map(Branch.fromJson).toList(),
        users: _withSeededUsers(
          (results[1] as List<Map<String, dynamic>>).map(AppUser.fromJson).toList(),
        ),
        medicines: (results[2] as List<Map<String, dynamic>>).map(Medicine.fromJson).toList(),
        patients: (results[3] as List<Map<String, dynamic>>).map(Patient.fromJson).toList(),
        doctors: (results[4] as List<Map<String, dynamic>>).map(Doctor.fromJson).toList(),
        invoices: (results[5] as List<Map<String, dynamic>>).map(Invoice.fromJson).toList(),
        suppliers: (results[6] as List<Map<String, dynamic>>).map(Supplier.fromJson).toList(),
        grns: (results[7] as List<Map<String, dynamic>>).map(Grn.fromJson).toList(),
        returns: (results[8] as List<Map<String, dynamic>>).map(ReturnEntry.fromJson).toList(),
        audit: (results[9] as List<Map<String, dynamic>>).map(AuditLogEntry.fromJson).toList()
          ..sort((a, b) => b.timestamp.compareTo(a.timestamp)),
        counters: AppCounters.fromJson(metaDoc?['counters'] as Map<String, dynamic>?),
      );

      _reconcileActiveSession();
      _cloudReady = true;
      _cloudError = '';
    } catch (err) {
      _cloudError = err.toString();
      _cloudReady = false;
    } finally {
      _cloudSyncing = false;
      notifyListeners();
    }
  }

  void _reconcileActiveSession() {
    final user = _currentUser;
    if (user == null) return;
    if (_fullData.users.isEmpty) return;
    final latest = _fullData.users
        .where((u) => u.id == user.id || u.username.trim().toLowerCase() == user.username.trim().toLowerCase())
        .firstOrNull;
    if (latest == null || !latest.active) {
      _currentUser = null;
      _currentBranch = null;
      _viewBranchId = null;
      _api.setSessionToken(null);
      return;
    }
    _currentUser = latest;
    if (!isOverseerRole(latest.role)) {
      final br = latest.branchId == null
          ? null
          : _fullData.branches.where((b) => b.id == latest.branchId).firstOrNull;
      if (br == null) {
        _currentUser = null;
        _currentBranch = null;
        _api.setSessionToken(null);
      } else {
        _currentBranch = br;
      }
    }
  }

  AppData _applyCutoffs(AppData raw) {
    final auditCut = _cutoffs.auditClearedAt;
    final invCut = _cutoffs.invoicesClearedAt;
    final medCut = _cutoffs.medicinesClearedAt;
    final grnCut = _cutoffs.grnsClearedAt;
    final retCut = _cutoffs.returnsClearedAt;

    return raw.copyWith(
      audit: auditCut == null
          ? raw.audit
          : raw.audit.where((a) => a.timestamp.compareTo(auditCut) > 0).toList(),
      invoices: invCut == null
          ? raw.invoices
          : raw.invoices.where((i) => i.date.compareTo(invCut) > 0).toList(),
      medicines: medCut == null
          ? raw.medicines
          : raw.medicines.where((m) => (m.createdAt ?? '').compareTo(medCut) > 0).toList(),
      grns: grnCut == null
          ? raw.grns
          : raw.grns.where((g) => (g.createdAt ?? g.date).compareTo(grnCut) > 0).toList(),
      returns: retCut == null
          ? raw.returns
          : raw.returns.where((r) => r.date.compareTo(retCut) > 0).toList(),
    );
  }

  static const List<AppUser> _seededDevUsers = [
    AppUser(
      id: 'u_dev_guru',
      username: 'Guru',
      password: 'Kumaran',
      name: 'Guru',
      role: 'developer',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    ),
    AppUser(
      id: 'u_dev_surya',
      username: 'Surya',
      password: 'Surya',
      name: 'Surya',
      role: 'developer',
      active: true,
      createdAt: '2026-01-01T00:00:00.000Z',
    ),
  ];

  List<AppUser> _withSeededUsers(List<AppUser> source) {
    final merged = List<AppUser>.from(source);
    for (final seed in _seededDevUsers) {
      final idx = merged.indexWhere(
        (u) => u.username.trim().toLowerCase() == seed.username.toLowerCase(),
      );
      if (idx == -1) {
        merged.add(seed);
      } else {
        final existing = merged[idx];
        final pwd = existing.password;
        if (pwd.isEmpty ||
            pwd == '••••••••' ||
            pwd.startsWith('scrypt\$') ||
            pwd.startsWith('pbkdf2\$')) {
          merged[idx] = AppUser(
            id: existing.id.isNotEmpty ? existing.id : seed.id,
            username: existing.username.isNotEmpty ? existing.username : seed.username,
            password: seed.password,
            name: existing.name.isNotEmpty ? existing.name : seed.name,
            role: 'developer',
            branchId: existing.branchId,
            active: existing.active,
            createdAt: existing.createdAt,
          );
        }
      }
    }
    return merged;
  }

  Future<AuthResult> login(String username, String password) async {
    final cleanUser = username.trim().toLowerCase();
    if (cleanUser.isEmpty || password.isEmpty) {
      return const AuthResult(ok: false, message: 'Username and password are required.');
    }

    // 1. Try server authentication (now includes seeded plaintext developer accounts)
    try {
      final resp = await _api.login(cleanUser, password);
      if (resp['success'] == true && resp['user'] is Map<String, dynamic>) {
        final user = AppUser.fromJson(Map<String, dynamic>.from(resp['user'] as Map));
        if (!user.active) {
          return const AuthResult(ok: false, message: 'Invalid credentials or account unavailable.');
        }
        if (!isOverseerRole(user.role)) {
          final branch = user.branchId == null
              ? null
              : _fullData.branches.where((b) => b.id == user.branchId).firstOrNull;
          if (branch == null && _fullData.branches.isNotEmpty) {
            return const AuthResult(
              ok: false,
              message: 'No branch is assigned to this account. Contact the Super Admin.',
            );
          }
          _currentBranch = branch;
        } else {
          _currentBranch = null;
          _viewBranchId = null;
        }
        _currentUser = user;
        notifyListeners();
        unawaited(syncFromCloud(silent: true));
        unawaited(recordAudit('LOGIN', '${user.role} signed in'));
        return const AuthResult(ok: true);
      }
    } catch (_) {
      // Fall through to seeded / local plain-text verification if backend is unreachable
    }

    final candidateUsers = _withSeededUsers(_fullData.users);
    final user = candidateUsers.where((u) => u.username.trim().toLowerCase() == cleanUser).firstOrNull;
    if (user == null || !user.active || user.password != password) {
      return const AuthResult(ok: false, message: 'Invalid username or password');
    }

    if (!isOverseerRole(user.role)) {
      final branch = user.branchId == null
          ? null
          : _fullData.branches.where((b) => b.id == user.branchId).firstOrNull;
      if (branch == null) {
        return const AuthResult(
          ok: false,
          message: 'No branch is assigned to this account. Contact the Super Admin.',
        );
      }
      _currentBranch = branch;
    } else {
      _currentBranch = null;
      _viewBranchId = null;
    }

    _currentUser = user;
    notifyListeners();
    unawaited(recordAudit('LOGIN', '${user.role} signed in'));
    return const AuthResult(ok: true);
  }

  void logout() {
    final user = _currentUser;
    if (user != null) {
      unawaited(recordAudit('LOGOUT', '${user.role} signed out'));
    }
    unawaited(_api.logout());
    _firestore.setBearerToken(null);
    _currentUser = null;
    _currentBranch = null;
    _viewBranchId = null;
    notifyListeners();
  }

  void setViewBranchId(String? branchId) {
    if (!isOverseerRole(_currentUser?.role)) return;
    _viewBranchId = branchId;
    notifyListeners();
  }

  Future<void> recordAudit(String action, [String? details]) async {
    if (!_flags.auditEnabled) return;
    final entry = AuditLogEntry(
      id: generateId('a'),
      branchId: _currentBranch?.id ?? activeBranchId,
      user: _currentUser?.username ?? 'system',
      action: action,
      details: details,
      timestamp: DateTime.now().toUtc().toIso8601String(),
    );
    _fullData = _fullData.copyWith(audit: [entry, ..._fullData.audit]);
    notifyListeners();
    try {
      await _firestore.setDocument(FirestoreCollections.audit, entry.id, entry.toJson());
    } catch (_) {
      // Non-fatal sync deferral
    }
  }

  Future<void> setFlag(String key, bool value) async {
    if (_currentUser?.role != 'developer') {
      throw StateError('Only developer accounts can modify feature flags.');
    }
    _flags = _flags.withFlag(key, value);
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'featureFlags': _flags.toJson()},
      merge: true,
    );
  }

  Future<void> setFlagsBatch(Map<String, bool> patch) async {
    if (_currentUser?.role != 'developer') {
      throw StateError('Only developer accounts can modify feature flags.');
    }
    _flags = _flags.mergePatch(patch);
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'featureFlags': _flags.toJson()},
      merge: true,
    );
  }

  Future<void> saveStoreProfile(String branchId, StoreProfile profile) async {
    if (!isAdminLikeRole(_currentUser?.role)) {
      throw StateError('Admin or overseer privileges required.');
    }
    if (!isOverseerRole(_currentUser?.role) &&
        _currentUser?.branchId != null &&
        _currentUser!.branchId != branchId) {
      throw StateError('Cross-branch profile modification denied.');
    }
    _branchProfiles = {..._branchProfiles, branchId: profile};
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'branchProfiles': {branchId: profile.toJson()}},
      merge: true,
    );
    await recordAudit('STORE_PROFILE_UPDATE', 'Updated store profile for $branchId');
  }

  Future<void> saveBranchPayment(String branchId, PaymentSettings settings) async {
    if (!isAdminLikeRole(_currentUser?.role)) {
      throw StateError('Admin or overseer privileges required.');
    }
    if (!isOverseerRole(_currentUser?.role) &&
        _currentUser?.branchId != null &&
        _currentUser!.branchId != branchId) {
      throw StateError('Cross-branch payment modification denied.');
    }
    _branchPayments = {..._branchPayments, branchId: settings};
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'branchPayments': {branchId: settings.toJson()}},
      merge: true,
    );
  }

  Future<void> saveCustomStaffPlanLimits(StaffPlanLimits limits) async {
    if (_currentUser?.role != 'developer') {
      throw StateError('Only developer accounts can modify staff plan limits.');
    }
    _customStaffPlanLimits = limits;
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'customStaffPlanLimits': limits.toJson()},
      merge: true,
    );
  }

  Future<void> createUserAccount(AppUser newUser) async {
    final actorRole = _currentUser?.role;
    if (!isAdminLikeRole(actorRole)) {
      throw StateError('Only administrators can create user accounts.');
    }
    if (newUser.password.length < 8) {
      throw ArgumentError('Password must be at least 8 characters.');
    }
    if (actorRole != 'developer' &&
        (newUser.role == 'developer' || newUser.role == 'superadmin')) {
      throw StateError('Only developer accounts can assign overseer roles.');
    }
    if (actorRole == 'admin' && newUser.role != 'staff') {
      throw StateError('Admin accounts can only create staff users.');
    }
    final scopedBranch = isOverseerRole(actorRole)
        ? newUser.branchId
        : (_currentUser?.branchId ?? activeBranchId);

    try {
      await _api.createUser({
        ...newUser.toJson(),
        'branchId': isOverseerRole(newUser.role) ? null : scopedBranch,
      });
      await syncFromCloud(silent: true);
    } catch (_) {
      throw StateError('Online server connection required to securely hash and create accounts.');
    }
  }

  Future<void> upsertEntity(
    String collectionKey,
    String id,
    Map<String, dynamic> payload,
  ) async {
    final user = _currentUser;
    if (user == null) {
      throw StateError('Authentication required.');
    }
    if (collectionKey == 'meta') {
      throw StateError('Direct metadata writes are restricted.');
    }
    if (collectionKey == 'users' && !isAdminLikeRole(user.role)) {
      throw StateError('Admin privileges required to manage users.');
    }
    if (collectionKey == 'branches' && !isOverseerRole(user.role)) {
      throw StateError('Overseer privileges required to manage branches.');
    }
    final sanitizedPayload = Map<String, dynamic>.from(payload);
    if (!isOverseerRole(user.role)) {
      final assigned = user.branchId ?? _currentBranch?.id;
      final requestedBranch = sanitizedPayload['branchId'] as String?;
      if (assigned != null && requestedBranch != null && requestedBranch.isNotEmpty && requestedBranch != assigned) {
        throw StateError('Cross-branch write denied.');
      }
      if (assigned != null && collectionKey != 'branches') {
        sanitizedPayload['branchId'] = assigned;
      }
    }
    await _firestore.setDocument(FirestoreCollections.byKey(collectionKey), id, sanitizedPayload);
    await syncFromCloud(silent: true);
  }

  Future<void> deleteEntity(String collectionKey, String id) async {
    final user = _currentUser;
    if (user == null) {
      throw StateError('Authentication required.');
    }
    if (collectionKey == 'audit' || collectionKey == 'meta') {
      throw StateError('Audit logs and metadata cannot be deleted.');
    }
    if ((collectionKey == 'users' || collectionKey == 'branches' || collectionKey == 'grns') &&
        !isAdminLikeRole(user.role)) {
      throw StateError('Insufficient privileges for deletion.');
    }
    await _firestore.deleteDocument(FirestoreCollections.byKey(collectionKey), id);
    await syncFromCloud(silent: true);
  }

  Future<void> updateCounters(AppCounters counters) async {
    if (_currentUser == null) {
      throw StateError('Authentication required.');
    }
    _fullData = _fullData.copyWith(counters: counters);
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'counters': counters.toJson()},
      merge: true,
    );
  }

  Future<void> clearAuditLog() async {
    if (_currentUser?.role != 'developer') return;
    final now = DateTime.now().toUtc().toIso8601String();
    _cutoffs = ClearCutoffs(
      auditClearedAt: now,
      invoicesClearedAt: _cutoffs.invoicesClearedAt,
      medicinesClearedAt: _cutoffs.medicinesClearedAt,
      grnsClearedAt: _cutoffs.grnsClearedAt,
      returnsClearedAt: _cutoffs.returnsClearedAt,
    );
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {'auditClearedAt': now, 'updatedAt': now},
      merge: true,
    );
  }

  Future<void> purgeAllBusinessData() async {
    if (_currentUser?.role != 'developer') return;
    final now = DateTime.now().toUtc().toIso8601String();
    _cutoffs = ClearCutoffs(
      auditClearedAt: now,
      invoicesClearedAt: now,
      medicinesClearedAt: now,
      grnsClearedAt: now,
      returnsClearedAt: now,
    );
    _fullData = _fullData.copyWith(counters: const AppCounters());
    notifyListeners();
    await _firestore.setDocument(
      FirestoreCollections.meta,
      'app',
      {
        'auditClearedAt': now,
        'invoicesClearedAt': now,
        'medicinesClearedAt': now,
        'grnsClearedAt': now,
        'returnsClearedAt': now,
        'counters': {'invoice': 1000, 'grn': 500},
        'updatedAt': now,
      },
      merge: true,
    );
    try {
      await _api.notifySystemPurge();
    } catch (_) {
      // Backend notification is best-effort
    }
  }

  String buildBranchBackupJson(String branchId) {
    final branchData = _fullData;
    bool match(String? bId) => (bId == null || bId.isEmpty) ? branchId == 'br_main' : bId == branchId;
    final payload = {
      'version': 1,
      'exportedAt': DateTime.now().toUtc().toIso8601String(),
      'branchId': branchId,
      'medicines': branchData.medicines.where((m) => match(m.branchId)).map((e) => e.toJson()).toList(),
      'patients': branchData.patients.where((p) => match(p.branchId)).map((e) => e.toJson()).toList(),
      'doctors': branchData.doctors.where((d) => match(d.branchId)).map((e) => e.toJson()).toList(),
      'invoices': branchData.invoices.where((i) => match(i.branchId)).map((e) => e.toJson()).toList(),
      'suppliers': branchData.suppliers.where((s) => match(s.branchId)).map((e) => e.toJson()).toList(),
      'grns': branchData.grns.where((g) => match(g.branchId)).map((e) => e.toJson()).toList(),
      'returns': branchData.returns.where((r) => match(r.branchId)).map((e) => e.toJson()).toList(),
      'profile': _branchProfiles[branchId]?.toJson(),
      'payment': _branchPayments[branchId]?.toJson(),
    };
    return const JsonEncoder.withIndent('  ').convert(payload);
  }
}
