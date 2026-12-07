import 'json_helpers.dart';

class Medicine {
  const Medicine({
    required this.id,
    this.branchId,
    required this.name,
    required this.batch,
    required this.purchasePrice,
    required this.sellingPrice,
    required this.stock,
    required this.supplier,
    required this.expiry,
    this.mfgDate,
    required this.gst,
    this.narcotic = false,
    this.minStock,
    this.createdAt,
  });

  final String id;
  final String? branchId;
  final String name;
  final String batch;
  final double purchasePrice;
  final double sellingPrice;
  final int stock;
  final String supplier;
  final String expiry;
  final String? mfgDate;
  final double gst;
  final bool narcotic;
  final int? minStock;
  final String? createdAt;

  int get effectiveMinStock => minStock ?? 10;

  Medicine copyWith({
    int? stock,
    int? minStock,
    double? purchasePrice,
    double? sellingPrice,
    String? expiry,
    String? batch,
    bool? narcotic,
  }) =>
      Medicine(
        id: id,
        branchId: branchId,
        name: name,
        batch: batch ?? this.batch,
        purchasePrice: purchasePrice ?? this.purchasePrice,
        sellingPrice: sellingPrice ?? this.sellingPrice,
        stock: stock ?? this.stock,
        supplier: supplier,
        expiry: expiry ?? this.expiry,
        mfgDate: mfgDate,
        gst: gst,
        narcotic: narcotic ?? this.narcotic,
        minStock: minStock ?? this.minStock,
        createdAt: createdAt,
      );

  factory Medicine.fromJson(Map<String, dynamic> json) => Medicine(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        name: asStr(json['name']),
        batch: asStr(json['batch']),
        purchasePrice: asDouble(json['purchasePrice']),
        sellingPrice: asDouble(json['sellingPrice']),
        stock: asInt(json['stock']),
        supplier: asStr(json['supplier']),
        expiry: asStr(json['expiry']),
        mfgDate: asOptStr(json['mfgDate']),
        gst: asDouble(json['gst'], 12),
        narcotic: asBool(json['narcotic']),
        minStock: json['minStock'] != null ? asInt(json['minStock'], 10) : null,
        createdAt: asOptStr(json['createdAt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'name': name,
        'batch': batch,
        'purchasePrice': purchasePrice,
        'sellingPrice': sellingPrice,
        'stock': stock,
        'supplier': supplier,
        'expiry': expiry,
        if (mfgDate != null) 'mfgDate': mfgDate,
        'gst': gst,
        if (narcotic) 'narcotic': narcotic,
        if (minStock != null) 'minStock': minStock,
        if (createdAt != null) 'createdAt': createdAt,
      };
}

class Patient {
  const Patient({
    required this.id,
    this.branchId,
    required this.name,
    required this.phone,
    this.address,
    this.prescriptionUrl,
    this.prescriptionName,
    this.doctorName,
    this.prescriptionDate,
    this.prescriptionNumber,
    this.doctorRegNo,
    required this.createdAt,
  });

  final String id;
  final String? branchId;
  final String name;
  final String phone;
  final String? address;
  final String? prescriptionUrl;
  final String? prescriptionName;
  final String? doctorName;
  final String? prescriptionDate;
  final String? prescriptionNumber;
  final String? doctorRegNo;
  final String createdAt;

  factory Patient.fromJson(Map<String, dynamic> json) => Patient(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        name: asStr(json['name']),
        phone: asStr(json['phone']),
        address: asOptStr(json['address']),
        prescriptionUrl: asOptStr(json['prescriptionUrl']),
        prescriptionName: asOptStr(json['prescriptionName']),
        doctorName: asOptStr(json['doctorName']),
        prescriptionDate: asOptStr(json['prescriptionDate']),
        prescriptionNumber: asOptStr(json['prescriptionNumber']),
        doctorRegNo: asOptStr(json['doctorRegNo']),
        createdAt: asStr(json['createdAt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'name': name,
        'phone': phone,
        if (address != null) 'address': address,
        if (prescriptionUrl != null) 'prescriptionUrl': prescriptionUrl,
        if (prescriptionName != null) 'prescriptionName': prescriptionName,
        if (doctorName != null) 'doctorName': doctorName,
        if (prescriptionDate != null) 'prescriptionDate': prescriptionDate,
        if (prescriptionNumber != null) 'prescriptionNumber': prescriptionNumber,
        if (doctorRegNo != null) 'doctorRegNo': doctorRegNo,
        'createdAt': createdAt,
      };
}

class Doctor {
  const Doctor({
    required this.id,
    this.branchId,
    required this.name,
    required this.hospital,
    this.hospitalAddress,
    required this.phone,
    this.regNo,
    required this.createdAt,
  });

  final String id;
  final String? branchId;
  final String name;
  final String hospital;
  final String? hospitalAddress;
  final String phone;
  final String? regNo;
  final String createdAt;

  factory Doctor.fromJson(Map<String, dynamic> json) => Doctor(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        name: asStr(json['name']),
        hospital: asStr(json['hospital']),
        hospitalAddress: asOptStr(json['hospitalAddress']),
        phone: asStr(json['phone']),
        regNo: asOptStr(json['regNo']),
        createdAt: asStr(json['createdAt']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'name': name,
        'hospital': hospital,
        if (hospitalAddress != null) 'hospitalAddress': hospitalAddress,
        'phone': phone,
        if (regNo != null) 'regNo': regNo,
        'createdAt': createdAt,
      };
}

class Supplier {
  const Supplier({
    required this.id,
    this.branchId,
    required this.name,
    required this.contact,
    this.address,
    this.email,
    this.gstNumber,
    this.diNumber,
    this.fixedDiscount,
  });

  final String id;
  final String? branchId;
  final String name;
  final String contact;
  final String? address;
  final String? email;
  final String? gstNumber;
  final String? diNumber;
  final double? fixedDiscount;

  factory Supplier.fromJson(Map<String, dynamic> json) => Supplier(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        name: asStr(json['name']),
        contact: asStr(json['contact']),
        address: asOptStr(json['address']),
        email: asOptStr(json['email']),
        gstNumber: asOptStr(json['gstNumber']),
        diNumber: asOptStr(json['diNumber']),
        fixedDiscount: json['fixedDiscount'] != null ? asDouble(json['fixedDiscount']) : null,
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'name': name,
        'contact': contact,
        if (address != null) 'address': address,
        if (email != null) 'email': email,
        if (gstNumber != null) 'gstNumber': gstNumber,
        if (diNumber != null) 'diNumber': diNumber,
        if (fixedDiscount != null) 'fixedDiscount': fixedDiscount,
      };
}

class ReturnEntry {
  const ReturnEntry({
    required this.id,
    this.branchId,
    required this.type,
    this.refNumber,
    required this.medicineId,
    required this.medicineName,
    required this.batch,
    required this.qty,
    required this.reason,
    required this.date,
    required this.createdBy,
  });

  final String id;
  final String? branchId;
  final String type; // sales | purchase | short-expiry
  final String? refNumber;
  final String medicineId;
  final String medicineName;
  final String batch;
  final int qty;
  final String reason;
  final String date;
  final String createdBy;

  factory ReturnEntry.fromJson(Map<String, dynamic> json) => ReturnEntry(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        type: asStr(json['type'], 'sales'),
        refNumber: asOptStr(json['refNumber']),
        medicineId: asStr(json['medicineId']),
        medicineName: asStr(json['medicineName']),
        batch: asStr(json['batch']),
        qty: asInt(json['qty']),
        reason: asStr(json['reason']),
        date: asStr(json['date']),
        createdBy: asStr(json['createdBy']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'type': type,
        if (refNumber != null) 'refNumber': refNumber,
        'medicineId': medicineId,
        'medicineName': medicineName,
        'batch': batch,
        'qty': qty,
        'reason': reason,
        'date': date,
        'createdBy': createdBy,
      };
}

class AuditLogEntry {
  const AuditLogEntry({
    required this.id,
    this.branchId,
    required this.user,
    required this.action,
    this.details,
    required this.timestamp,
  });

  final String id;
  final String? branchId;
  final String user;
  final String action;
  final String? details;
  final String timestamp;

  factory AuditLogEntry.fromJson(Map<String, dynamic> json) => AuditLogEntry(
        id: asStr(json['id']),
        branchId: asOptStr(json['branchId']),
        user: asStr(json['user']),
        action: asStr(json['action']),
        details: asOptStr(json['details']),
        timestamp: asStr(json['timestamp']),
      );

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'user': user,
        'action': action,
        if (details != null) 'details': details,
        'timestamp': timestamp,
      };
}
