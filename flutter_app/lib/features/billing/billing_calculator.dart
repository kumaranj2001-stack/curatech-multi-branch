class BillLineItemInput {
  const BillLineItemInput({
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
}

class BillingCalculationResult {
  const BillingCalculationResult({
    required this.subtotal,
    required this.discount,
    required this.taxAmount,
    required this.total,
    required this.grandTotal,
  });

  final double subtotal;
  final double discount;
  final double taxAmount;
  final double total;
  final double grandTotal;
}

double round2(double value) => (value * 100).roundToDouble() / 100;

/// Matches `src/utils/billingCalculator.ts`:
/// Unit prices / MRP already include GST; line total is price * qty,
/// and total subtracts fixed or percentage discount.
BillingCalculationResult calculateBillingTotals(
  List<BillLineItemInput> items, {
  String discountType = 'percent',
  double discountValue = 0,
}) {
  var subtotal = 0.0;
  for (final item in items) {
    final unitPrice = item.price < 0 ? 0.0 : item.price;
    final qty = item.qty < 0 ? 0 : item.qty;
    subtotal += round2(unitPrice * qty);
  }
  subtotal = round2(subtotal);

  final safeDiscountVal = discountValue < 0 ? 0.0 : discountValue;
  final double discount;
  if (discountType == 'percent') {
    discount = round2((subtotal * safeDiscountVal) / 100);
  } else {
    discount = round2(safeDiscountVal > subtotal ? subtotal : safeDiscountVal);
  }

  final total = round2((subtotal - discount).clamp(0, double.infinity));

  return BillingCalculationResult(
    subtotal: subtotal,
    discount: discount,
    taxAmount: 0,
    total: total,
    grandTotal: subtotal,
  );
}
