import 'inventory_models.dart';
import 'transaction_models.dart';
import 'user_models.dart';

class AppCounters {
  const AppCounters({
    this.invoice = 1000,
    this.grn = 500,
  });

  final int invoice;
  final int grn;

  factory AppCounters.fromJson(Map<String, dynamic>? json) => AppCounters(
        invoice: (json?['invoice'] as num?)?.toInt() ?? 1000,
        grn: (json?['grn'] as num?)?.toInt() ?? 500,
      );

  Map<String, dynamic> toJson() => {
        'invoice': invoice,
        'grn': grn,
      };
}

class ClearCutoffs {
  const ClearCutoffs({
    this.auditClearedAt,
    this.invoicesClearedAt,
    this.medicinesClearedAt,
    this.grnsClearedAt,
    this.returnsClearedAt,
  });

  final String? auditClearedAt;
  final String? invoicesClearedAt;
  final String? medicinesClearedAt;
  final String? grnsClearedAt;
  final String? returnsClearedAt;
}

class AppData {
  const AppData({
    this.branches = const [],
    this.users = const [],
    this.medicines = const [],
    this.patients = const [],
    this.doctors = const [],
    this.invoices = const [],
    this.suppliers = const [],
    this.grns = const [],
    this.returns = const [],
    this.audit = const [],
    this.counters = const AppCounters(),
  });

  final List<Branch> branches;
  final List<AppUser> users;
  final List<Medicine> medicines;
  final List<Patient> patients;
  final List<Doctor> doctors;
  final List<Invoice> invoices;
  final List<Supplier> suppliers;
  final List<Grn> grns;
  final List<ReturnEntry> returns;
  final List<AuditLogEntry> audit;
  final AppCounters counters;

  AppData copyWith({
    List<Branch>? branches,
    List<AppUser>? users,
    List<Medicine>? medicines,
    List<Patient>? patients,
    List<Doctor>? doctors,
    List<Invoice>? invoices,
    List<Supplier>? suppliers,
    List<Grn>? grns,
    List<ReturnEntry>? returns,
    List<AuditLogEntry>? audit,
    AppCounters? counters,
  }) =>
      AppData(
        branches: branches ?? this.branches,
        users: users ?? this.users,
        medicines: medicines ?? this.medicines,
        patients: patients ?? this.patients,
        doctors: doctors ?? this.doctors,
        invoices: invoices ?? this.invoices,
        suppliers: suppliers ?? this.suppliers,
        grns: grns ?? this.grns,
        returns: returns ?? this.returns,
        audit: audit ?? this.audit,
        counters: counters ?? this.counters,
      );
}
