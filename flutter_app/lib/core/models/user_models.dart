import 'json_helpers.dart';

bool isOverseerRole(String? role) => role == 'superadmin' || role == 'developer';

bool isAdminLikeRole(String? role) => role == 'admin' || isOverseerRole(role);

class Branch {
  const Branch({
    required this.id,
    required this.name,
    required this.code,
    this.storeName,
    this.address,
    this.gstNumber,
    this.phone,
    this.active = true,
    required this.createdAt,
  });

  final String id;
  final String name;
  final String code;
  final String? storeName;
  final String? address;
  final String? gstNumber;
  final String? phone;
  final bool active;
  final String createdAt;

  factory Branch.fromJson(Map<String, dynamic> json) => Branch(
        id: asStr(json['id']),
        name: asStr(json['name']),
        code: asStr(json['code']),
        storeName: asOptStr(json['storeName']),
        address: asOptStr(json['address']),
        gstNumber: asOptStr(json['gstNumber']),
        phone: asOptStr(json['phone']),
        active: asBool(json['active'], true),
        createdAt: asStr(json['createdAt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'name': name,
        'code': code,
        if (storeName != null) 'storeName': storeName,
        if (address != null) 'address': address,
        if (gstNumber != null) 'gstNumber': gstNumber,
        if (phone != null) 'phone': phone,
        'active': active,
        'createdAt': createdAt,
      };
}

class AppUser {
  const AppUser({
    required this.id,
    required this.username,
    required this.password,
    required this.name,
    required this.role,
    this.branchId,
    this.active = true,
    required this.createdAt,
  });

  final String id;
  final String username;
  final String password;
  final String name;
  final String role;
  final String? branchId;
  final bool active;
  final String createdAt;

  factory AppUser.fromJson(Map<String, dynamic> json) => AppUser(
        id: asStr(json['id']),
        username: asStr(json['username']),
        password: asStr(json['password']),
        name: asStr(json['name']),
        role: asStr(json['role'], 'staff'),
        branchId: asOptStr(json['branchId']),
        active: asBool(json['active'], true),
        createdAt: asStr(json['createdAt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        'username': username,
        'password': password,
        'name': name,
        'role': role,
        if (branchId != null) 'branchId': branchId,
        'active': active,
        'createdAt': createdAt,
      };
}

class PaymentSettings {
  const PaymentSettings({
    this.digitalEnabled = true,
    this.upiQr,
    this.upiId,
    this.upiName,
  });

  final bool digitalEnabled;
  final String? upiQr;
  final String? upiId;
  final String? upiName;

  factory PaymentSettings.fromJson(Map<String, dynamic> json) => PaymentSettings(
        digitalEnabled: json['digitalEnabled'] != false,
        upiQr: asOptStr(json['upiQr']),
        upiId: asOptStr(json['upiId']),
        upiName: asOptStr(json['upiName']),
      );

  Map<String, dynamic> toJson() => {
        'digitalEnabled': digitalEnabled,
        if (upiQr != null) 'upiQr': upiQr,
        if (upiId != null) 'upiId': upiId,
        if (upiName != null) 'upiName': upiName,
      };
}

class StoreProfile {
  const StoreProfile({
    this.name,
    this.address,
    this.contact,
    this.gstNumber,
  });

  final String? name;
  final String? address;
  final String? contact;
  final String? gstNumber;

  factory StoreProfile.fromJson(Map<String, dynamic> json) => StoreProfile(
        name: asOptStr(json['name']),
        address: asOptStr(json['address']),
        contact: asOptStr(json['contact']),
        gstNumber: asOptStr(json['gstNumber']),
      );

  Map<String, dynamic> toJson() => {
        if (name != null) 'name': name,
        if (address != null) 'address': address,
        if (contact != null) 'contact': contact,
        if (gstNumber != null) 'gstNumber': gstNumber,
      };
}

class StaffPlanLimits {
  const StaffPlanLimits({
    this.superadmin = 1,
    this.admin = 2,
    this.staff = 5,
  });

  final int superadmin;
  final int admin;
  final int staff;

  factory StaffPlanLimits.fromJson(Map<String, dynamic> json) => StaffPlanLimits(
        superadmin: asInt(json['superadmin'], 1),
        admin: asInt(json['admin'], 2),
        staff: asInt(json['staff'], 5),
      );

  Map<String, dynamic> toJson() => {
        'superadmin': superadmin,
        'admin': admin,
        'staff': staff,
      };
}
