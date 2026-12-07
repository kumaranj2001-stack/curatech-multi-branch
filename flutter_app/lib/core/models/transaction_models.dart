import 'json_helpers.dart';

class InvoiceItem {
  const InvoiceItem({
    required this.medicineId,
    required this.name,
    required this.batch,
    this.expiry,
    required this.qty,
    required this.price,
    required this.gst,
    this.narcotic = false,
  });

  final String medicineId;
  final String name;
  final String batch;
  final String? expiry;
  final int qty;
  final double price;
  final double gst;
  final bool narcotic;

  factory InvoiceItem.fromJson(Map<String, dynamic> json) => InvoiceItem(
        medicineId: asStr(json['medicineId']),
        name: asStr(json['name']),
        batch: asStr(json['batch']),
        expiry: asOptStr(json['expiry']),
        qty: asInt(json['qty']),
        price: asDouble(json['price']),
        gst: asDouble(json['gst'], 12),
        narcotic: asBool(json['narcotic']),
      );

  Map<String, dynamic> toJson() => {
        'medicineId': medicineId,
        'name': name,
        'batch': batch,
        if (expiry != null) 'expiry': expiry,
        'qty': qty,
        'price': price,
        'gst': gst,
        if (narcotic) 'narcotic': narcotic,
      };
}

class Invoice {
  const Invoice({
    required this.id,
    this.branchId,
    required this.number,
    this.patientId,
    required this.patientName,
    this.patientPhone,
    this.doctorId,
    this.doctorName,
    this.hospital,
    this.doctorPhone,
    required this.items,
    required this.subtotal,
    required this.discount,
    required this.discountType,
    required this.discountValue,
    required this.taxAmount,
    required this.total,
    required this.date,
    required this.createdBy,
    this.paymentMethod,
    this.posRef,
    this.hasNarcotic = false,
    this.prescriptionNumber,
    this.prescriptionDate,
    this.doctorRegNo,
    this.prescriptionUrl,
    this.prescriptionName,
  });

  final String id;
  final String? branchId;
  final String number;
  final String? patientId;
  final String patientName;
  final String? patientPhone;
  final String? doctorId;
  final String? doctorName;
  final String? hospital;
  final String? doctorPhone;
  final List<InvoiceItem> items;
  final double subtotal;
  final double discount;
  final String discountType;
  final double discountValue;
  final double taxAmount;
  final double total;
  final String date;
  final String createdBy;
  final String? paymentMethod;
  final String? posRef;
  final bool hasNarcotic;
  final String? prescriptionNumber;
  final String? prescriptionDate;
  final String? doctorRegNo;
  final String? prescriptionUrl;
  final String? prescriptionName;

  factory Invoice.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'] as List<dynamic>? ?? const [];
    return Invoice(
      id: asStr(json['id']),
      branchId: asOptStr(json['branchId']),
      number: asStr(json['number']),
      patientId: asOptStr(json['patientId']),
      patientName: asStr(json['patientName']),
      patientPhone: asOptStr(json['patientPhone']),
      doctorId: asOptStr(json['doctorId']),
      doctorName: asOptStr(json['doctorName']),
      hospital: asOptStr(json['hospital']),
      doctorPhone: asOptStr(json['doctorPhone']),
      items: rawItems
          .whereType<Map<String, dynamic>>()
          .map(InvoiceItem.fromJson)
          .toList(),
      subtotal: asDouble(json['subtotal']),
      discount: asDouble(json['discount']),
      discountType: asStr(json['discountType'], 'fixed'),
      discountValue: asDouble(json['discountValue']),
      taxAmount: asDouble(json['taxAmount']),
      total: asDouble(json['total']),
      date: asStr(json['date']),
      createdBy: asStr(json['createdBy']),
      paymentMethod: asOptStr(json['paymentMethod']),
      posRef: asOptStr(json['posRef']),
      hasNarcotic: asBool(json['hasNarcotic']),
      prescriptionNumber: asOptStr(json['prescriptionNumber']),
      prescriptionDate: asOptStr(json['prescriptionDate']),
      doctorRegNo: asOptStr(json['doctorRegNo']),
      prescriptionUrl: asOptStr(json['prescriptionUrl']),
      prescriptionName: asOptStr(json['prescriptionName']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'number': number,
        if (patientId != null) 'patientId': patientId,
        'patientName': patientName,
        if (patientPhone != null) 'patientPhone': patientPhone,
        if (doctorId != null) 'doctorId': doctorId,
        if (doctorName != null) 'doctorName': doctorName,
        if (hospital != null) 'hospital': hospital,
        if (doctorPhone != null) 'doctorPhone': doctorPhone,
        'items': items.map((e) => e.toJson()).toList(),
        'subtotal': subtotal,
        'discount': discount,
        'discountType': discountType,
        'discountValue': discountValue,
        'taxAmount': taxAmount,
        'total': total,
        'date': date,
        'createdBy': createdBy,
        if (paymentMethod != null) 'paymentMethod': paymentMethod,
        if (posRef != null) 'posRef': posRef,
        if (hasNarcotic) 'hasNarcotic': hasNarcotic,
        if (prescriptionNumber != null) 'prescriptionNumber': prescriptionNumber,
        if (prescriptionDate != null) 'prescriptionDate': prescriptionDate,
        if (doctorRegNo != null) 'doctorRegNo': doctorRegNo,
        if (prescriptionUrl != null) 'prescriptionUrl': prescriptionUrl,
        if (prescriptionName != null) 'prescriptionName': prescriptionName,
      };
}

class PurchaseItem {
  const PurchaseItem({
    this.medicineId,
    required this.name,
    required this.batch,
    required this.qty,
    required this.strips,
    required this.tabsPerStrip,
    required this.freeStrips,
    required this.purchasePrice,
    required this.sellingPrice,
    required this.expiry,
    required this.igst,
    required this.cgst,
    required this.sgst,
    this.discountPct,
    this.taxPct,
    this.taxValue,
    this.purchaseTotal,
    this.mrpUnit,
    this.mrpStrip,
    this.mfgDate,
  });

  final String? medicineId;
  final String name;
  final String batch;
  final int qty;
  final int strips;
  final int tabsPerStrip;
  final int freeStrips;
  final double purchasePrice;
  final double sellingPrice;
  final String expiry;
  final double igst;
  final double cgst;
  final double sgst;
  final double? discountPct;
  final double? taxPct;
  final double? taxValue;
  final double? purchaseTotal;
  final double? mrpUnit;
  final double? mrpStrip;
  final String? mfgDate;

  factory PurchaseItem.fromJson(Map<String, dynamic> json) => PurchaseItem(
        medicineId: asOptStr(json['medicineId']),
        name: asStr(json['name']),
        batch: asStr(json['batch']),
        qty: asInt(json['qty']),
        strips: asInt(json['strips']),
        tabsPerStrip: asInt(json['tabsPerStrip'], 10),
        freeStrips: asInt(json['freeStrips']),
        purchasePrice: asDouble(json['purchasePrice']),
        sellingPrice: asDouble(json['sellingPrice']),
        expiry: asStr(json['expiry']),
        igst: asDouble(json['igst']),
        cgst: asDouble(json['cgst']),
        sgst: asDouble(json['sgst']),
        discountPct: json['discountPct'] != null ? asDouble(json['discountPct']) : null,
        taxPct: json['taxPct'] != null ? asDouble(json['taxPct']) : null,
        taxValue: json['taxValue'] != null ? asDouble(json['taxValue']) : null,
        purchaseTotal: json['purchaseTotal'] != null ? asDouble(json['purchaseTotal']) : null,
        mrpUnit: json['mrpUnit'] != null ? asDouble(json['mrpUnit']) : null,
        mrpStrip: json['mrpStrip'] != null ? asDouble(json['mrpStrip']) : null,
        mfgDate: asOptStr(json['mfgDate']),
      );

  Map<String, dynamic> toJson() => {
        if (medicineId != null) 'medicineId': medicineId,
        'name': name,
        'batch': batch,
        'qty': qty,
        'strips': strips,
        'tabsPerStrip': tabsPerStrip,
        'freeStrips': freeStrips,
        'purchasePrice': purchasePrice,
        'sellingPrice': sellingPrice,
        'expiry': expiry,
        'igst': igst,
        'cgst': cgst,
        'sgst': sgst,
        if (discountPct != null) 'discountPct': discountPct,
        if (taxPct != null) 'taxPct': taxPct,
        if (taxValue != null) 'taxValue': taxValue,
        if (purchaseTotal != null) 'purchaseTotal': purchaseTotal,
        if (mrpUnit != null) 'mrpUnit': mrpUnit,
        if (mrpStrip != null) 'mrpStrip': mrpStrip,
        if (mfgDate != null) 'mfgDate': mfgDate,
      };
}

class Grn {
  const Grn({
    required this.id,
    this.branchId,
    required this.number,
    required this.supplierId,
    required this.supplierName,
    required this.invoiceNumber,
    required this.date,
    required this.items,
    required this.subtotal,
    required this.agencyDiscountPct,
    required this.agencyDiscountAmt,
    required this.specialDiscount,
    required this.taxAmount,
    required this.total,
    required this.status,
    required this.createdBy,
    this.approvedBy,
    this.approvedAt,
    this.rejectedReason,
    this.attachedInvoiceName,
    this.aiExtracted = false,
    this.createdAt,
  });

  final String id;
  final String? branchId;
  final String number;
  final String supplierId;
  final String supplierName;
  final String invoiceNumber;
  final String date;
  final List<PurchaseItem> items;
  final double subtotal;
  final double agencyDiscountPct;
  final double agencyDiscountAmt;
  final double specialDiscount;
  final double taxAmount;
  final double total;
  final String status; // pending | approved | rejected
  final String createdBy;
  final String? approvedBy;
  final String? approvedAt;
  final String? rejectedReason;
  final String? attachedInvoiceName;
  final bool aiExtracted;
  final String? createdAt;

  Grn copyWith({
    String? status,
    String? approvedBy,
    String? approvedAt,
    String? rejectedReason,
    List<PurchaseItem>? items,
    double? total,
  }) =>
      Grn(
        id: id,
        branchId: branchId,
        number: number,
        supplierId: supplierId,
        supplierName: supplierName,
        invoiceNumber: invoiceNumber,
        date: date,
        items: items ?? this.items,
        subtotal: subtotal,
        agencyDiscountPct: agencyDiscountPct,
        agencyDiscountAmt: agencyDiscountAmt,
        specialDiscount: specialDiscount,
        taxAmount: taxAmount,
        total: total ?? this.total,
        status: status ?? this.status,
        createdBy: createdBy,
        approvedBy: approvedBy ?? this.approvedBy,
        approvedAt: approvedAt ?? this.approvedAt,
        rejectedReason: rejectedReason ?? this.rejectedReason,
        attachedInvoiceName: attachedInvoiceName,
        aiExtracted: aiExtracted,
        createdAt: createdAt,
      );

  factory Grn.fromJson(Map<String, dynamic> json) {
    final rawItems = json['items'] as List<dynamic>? ?? const [];
    return Grn(
      id: asStr(json['id']),
      branchId: asOptStr(json['branchId']),
      number: asStr(json['number']),
      supplierId: asStr(json['supplierId']),
      supplierName: asStr(json['supplierName']),
      invoiceNumber: asStr(json['invoiceNumber']),
      date: asStr(json['date']),
      items: rawItems
          .whereType<Map<String, dynamic>>()
          .map(PurchaseItem.fromJson)
          .toList(),
      subtotal: asDouble(json['subtotal']),
      agencyDiscountPct: asDouble(json['agencyDiscountPct']),
      agencyDiscountAmt: asDouble(json['agencyDiscountAmt']),
      specialDiscount: asDouble(json['specialDiscount']),
      taxAmount: asDouble(json['taxAmount']),
      total: asDouble(json['total']),
      status: asStr(json['status'], 'pending'),
      createdBy: asStr(json['createdBy']),
      approvedBy: asOptStr(json['approvedBy']),
      approvedAt: asOptStr(json['approvedAt']),
      rejectedReason: asOptStr(json['rejectedReason']),
      attachedInvoiceName: asOptStr(json['attachedInvoiceName']),
      aiExtracted: asBool(json['aiExtracted']),
      createdAt: asOptStr(json['createdAt']),
    );
  }

  Map<String, dynamic> toJson() => {
        'id': id,
        if (branchId != null) 'branchId': branchId,
        'number': number,
        'supplierId': supplierId,
        'supplierName': supplierName,
        'invoiceNumber': invoiceNumber,
        'date': date,
        'items': items.map((e) => e.toJson()).toList(),
        'subtotal': subtotal,
        'agencyDiscountPct': agencyDiscountPct,
        'agencyDiscountAmt': agencyDiscountAmt,
        'specialDiscount': specialDiscount,
        'taxAmount': taxAmount,
        'total': total,
        'status': status,
        'createdBy': createdBy,
        if (approvedBy != null) 'approvedBy': approvedBy,
        if (approvedAt != null) 'approvedAt': approvedAt,
        if (rejectedReason != null) 'rejectedReason': rejectedReason,
        if (attachedInvoiceName != null) 'attachedInvoiceName': attachedInvoiceName,
        if (aiExtracted) 'aiExtracted': aiExtracted,
        if (createdAt != null) 'createdAt': createdAt,
      };
}
