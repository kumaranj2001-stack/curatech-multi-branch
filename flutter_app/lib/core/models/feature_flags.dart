class FeatureFlags {
  const FeatureFlags({
    this.pdfInvoices = true,
    this.pdfInventory = true,
    this.prescriptionUpload = true,
    this.filterLowStock = true,
    this.filterExp30 = true,
    this.filterExp60 = true,
    this.filterExp90 = true,
    this.filterExpired = true,
    this.filterNarcotic = true,
    this.pdfFilterLowStock = true,
    this.pdfFilterExp30 = true,
    this.pdfFilterExp60 = true,
    this.pdfFilterExp90 = true,
    this.pdfFilterExpired = true,
    this.pdfFilterNarcotic = true,
    this.grnAutoFill = true,
    this.btnSavePdf = true,
    this.btnWhatsApp = true,
    this.grnModule = true,
    this.auditEnabled = true,
    this.auditRetention30 = true,
    this.auditRetention60 = false,
    this.auditRetentionLifetime = false,
    this.paymentsMaster = true,
    this.payDigital = true,
    this.payPos = false,
    this.dashLowStock = true,
    this.dashOutStock = true,
    this.dashExpired = true,
    this.dashExp30 = true,
    this.dashExp60 = true,
    this.dashExp90 = true,
    this.dashChart7d = true,
    this.dashChart6m = true,
    this.repDaily = true,
    this.repDailyPdf = true,
    this.repMonthly = true,
    this.repMonthlyPdf = true,
    this.repPurchases = true,
    this.repPurchasesPdf = true,
    this.repStock = true,
    this.repStockPdf = true,
    this.repExpiry = true,
    this.repExpiryPdf = true,
    this.repPL = true,
    this.repPLPdf = true,
    this.repTax = true,
    this.repTaxPdf = true,
    this.repUser = true,
    this.repUserPdf = true,
    this.repUserSales = true,
    this.repUserSalesPdf = true,
    this.narcoticPrescriptionRequired = true,
    this.minStockFeature = true,
    this.multiBranch = true,
    this.supplierSelfRegistration = false,
    this.doctorAddAdminAllowed = false,
    this.utilLiveChat = true,
    this.utilWhatsapp = true,
    this.utilNativeApps = true,
    this.utilGstFiling = true,
  });

  final bool pdfInvoices;
  final bool pdfInventory;
  final bool prescriptionUpload;
  final bool filterLowStock;
  final bool filterExp30;
  final bool filterExp60;
  final bool filterExp90;
  final bool filterExpired;
  final bool filterNarcotic;
  final bool pdfFilterLowStock;
  final bool pdfFilterExp30;
  final bool pdfFilterExp60;
  final bool pdfFilterExp90;
  final bool pdfFilterExpired;
  final bool pdfFilterNarcotic;
  final bool grnAutoFill;
  final bool btnSavePdf;
  final bool btnWhatsApp;
  final bool grnModule;
  final bool auditEnabled;
  final bool auditRetention30;
  final bool auditRetention60;
  final bool auditRetentionLifetime;
  final bool paymentsMaster;
  final bool payDigital;
  final bool payPos;
  final bool dashLowStock;
  final bool dashOutStock;
  final bool dashExpired;
  final bool dashExp30;
  final bool dashExp60;
  final bool dashExp90;
  final bool dashChart7d;
  final bool dashChart6m;
  final bool repDaily;
  final bool repDailyPdf;
  final bool repMonthly;
  final bool repMonthlyPdf;
  final bool repPurchases;
  final bool repPurchasesPdf;
  final bool repStock;
  final bool repStockPdf;
  final bool repExpiry;
  final bool repExpiryPdf;
  final bool repPL;
  final bool repPLPdf;
  final bool repTax;
  final bool repTaxPdf;
  final bool repUser;
  final bool repUserPdf;
  final bool repUserSales;
  final bool repUserSalesPdf;
  final bool narcoticPrescriptionRequired;
  final bool minStockFeature;
  final bool multiBranch;
  final bool supplierSelfRegistration;
  final bool doctorAddAdminAllowed;
  final bool utilLiveChat;
  final bool utilWhatsapp;
  final bool utilNativeApps;
  final bool utilGstFiling;

  static bool _b(Map<String, dynamic> j, String key, bool fallback) {
    final v = j[key];
    return v is bool ? v : fallback;
  }

  factory FeatureFlags.fromJson(Map<String, dynamic> j) => FeatureFlags(
        pdfInvoices: _b(j, 'pdfInvoices', true),
        pdfInventory: _b(j, 'pdfInventory', true),
        prescriptionUpload: _b(j, 'prescriptionUpload', true),
        filterLowStock: _b(j, 'filterLowStock', true),
        filterExp30: _b(j, 'filterExp30', true),
        filterExp60: _b(j, 'filterExp60', true),
        filterExp90: _b(j, 'filterExp90', true),
        filterExpired: _b(j, 'filterExpired', true),
        filterNarcotic: _b(j, 'filterNarcotic', true),
        pdfFilterLowStock: _b(j, 'pdfFilterLowStock', true),
        pdfFilterExp30: _b(j, 'pdfFilterExp30', true),
        pdfFilterExp60: _b(j, 'pdfFilterExp60', true),
        pdfFilterExp90: _b(j, 'pdfFilterExp90', true),
        pdfFilterExpired: _b(j, 'pdfFilterExpired', true),
        pdfFilterNarcotic: _b(j, 'pdfFilterNarcotic', true),
        grnAutoFill: _b(j, 'grnAutoFill', true),
        btnSavePdf: _b(j, 'btnSavePdf', true),
        btnWhatsApp: _b(j, 'btnWhatsApp', true),
        grnModule: _b(j, 'grnModule', true),
        auditEnabled: _b(j, 'auditEnabled', true),
        auditRetention30: _b(j, 'auditRetention30', true),
        auditRetention60: _b(j, 'auditRetention60', false),
        auditRetentionLifetime: _b(j, 'auditRetentionLifetime', false),
        paymentsMaster: _b(j, 'paymentsMaster', true),
        payDigital: _b(j, 'payDigital', true),
        payPos: _b(j, 'payPos', false),
        dashLowStock: _b(j, 'dashLowStock', true),
        dashOutStock: _b(j, 'dashOutStock', true),
        dashExpired: _b(j, 'dashExpired', true),
        dashExp30: _b(j, 'dashExp30', true),
        dashExp60: _b(j, 'dashExp60', true),
        dashExp90: _b(j, 'dashExp90', true),
        dashChart7d: _b(j, 'dashChart7d', true),
        dashChart6m: _b(j, 'dashChart6m', true),
        repDaily: _b(j, 'repDaily', true),
        repDailyPdf: _b(j, 'repDailyPdf', true),
        repMonthly: _b(j, 'repMonthly', true),
        repMonthlyPdf: _b(j, 'repMonthlyPdf', true),
        repPurchases: _b(j, 'repPurchases', true),
        repPurchasesPdf: _b(j, 'repPurchasesPdf', true),
        repStock: _b(j, 'repStock', true),
        repStockPdf: _b(j, 'repStockPdf', true),
        repExpiry: _b(j, 'repExpiry', true),
        repExpiryPdf: _b(j, 'repExpiryPdf', true),
        repPL: _b(j, 'repPL', true),
        repPLPdf: _b(j, 'repPLPdf', true),
        repTax: _b(j, 'repTax', true),
        repTaxPdf: _b(j, 'repTaxPdf', true),
        repUser: _b(j, 'repUser', true),
        repUserPdf: _b(j, 'repUserPdf', true),
        repUserSales: _b(j, 'repUserSales', true),
        repUserSalesPdf: _b(j, 'repUserSalesPdf', true),
        narcoticPrescriptionRequired: _b(j, 'narcoticPrescriptionRequired', true),
        minStockFeature: _b(j, 'minStockFeature', true),
        multiBranch: _b(j, 'multiBranch', true),
        supplierSelfRegistration: _b(j, 'supplierSelfRegistration', false),
        doctorAddAdminAllowed: _b(j, 'doctorAddAdminAllowed', false),
        utilLiveChat: _b(j, 'utilLiveChat', true),
        utilWhatsapp: _b(j, 'utilWhatsapp', true),
        utilNativeApps: _b(j, 'utilNativeApps', true),
        utilGstFiling: _b(j, 'utilGstFiling', true),
      );

  Map<String, dynamic> toJson() => {
        'pdfInvoices': pdfInvoices,
        'pdfInventory': pdfInventory,
        'prescriptionUpload': prescriptionUpload,
        'filterLowStock': filterLowStock,
        'filterExp30': filterExp30,
        'filterExp60': filterExp60,
        'filterExp90': filterExp90,
        'filterExpired': filterExpired,
        'filterNarcotic': filterNarcotic,
        'pdfFilterLowStock': pdfFilterLowStock,
        'pdfFilterExp30': pdfFilterExp30,
        'pdfFilterExp60': pdfFilterExp60,
        'pdfFilterExp90': pdfFilterExp90,
        'pdfFilterExpired': pdfFilterExpired,
        'pdfFilterNarcotic': pdfFilterNarcotic,
        'grnAutoFill': grnAutoFill,
        'btnSavePdf': btnSavePdf,
        'btnWhatsApp': btnWhatsApp,
        'grnModule': grnModule,
        'auditEnabled': auditEnabled,
        'auditRetention30': auditRetention30,
        'auditRetention60': auditRetention60,
        'auditRetentionLifetime': auditRetentionLifetime,
        'paymentsMaster': paymentsMaster,
        'payDigital': payDigital,
        'payPos': payPos,
        'dashLowStock': dashLowStock,
        'dashOutStock': dashOutStock,
        'dashExpired': dashExpired,
        'dashExp30': dashExp30,
        'dashExp60': dashExp60,
        'dashExp90': dashExp90,
        'dashChart7d': dashChart7d,
        'dashChart6m': dashChart6m,
        'repDaily': repDaily,
        'repDailyPdf': repDailyPdf,
        'repMonthly': repMonthly,
        'repMonthlyPdf': repMonthlyPdf,
        'repPurchases': repPurchases,
        'repPurchasesPdf': repPurchasesPdf,
        'repStock': repStock,
        'repStockPdf': repStockPdf,
        'repExpiry': repExpiry,
        'repExpiryPdf': repExpiryPdf,
        'repPL': repPL,
        'repPLPdf': repPLPdf,
        'repTax': repTax,
        'repTaxPdf': repTaxPdf,
        'repUser': repUser,
        'repUserPdf': repUserPdf,
        'repUserSales': repUserSales,
        'repUserSalesPdf': repUserSalesPdf,
        'narcoticPrescriptionRequired': narcoticPrescriptionRequired,
        'minStockFeature': minStockFeature,
        'multiBranch': multiBranch,
        'supplierSelfRegistration': supplierSelfRegistration,
        'doctorAddAdminAllowed': doctorAddAdminAllowed,
        'utilLiveChat': utilLiveChat,
        'utilWhatsapp': utilWhatsapp,
        'utilNativeApps': utilNativeApps,
        'utilGstFiling': utilGstFiling,
      };

  bool flagValue(String key) => toJson()[key] == true;

  FeatureFlags withFlag(String key, bool value) {
    final map = toJson();
    map[key] = value;
    return FeatureFlags.fromJson(map);
  }

  FeatureFlags mergePatch(Map<String, bool> patch) {
    final map = toJson();
    for (final entry in patch.entries) {
      map[entry.key] = entry.value;
    }
    return FeatureFlags.fromJson(map);
  }
}
