import 'package:flutter_test/flutter_test.dart';
import 'package:curatech_pharmacy/features/billing/billing_calculator.dart';

void main() {
  group('calculateBillingTotals', () {
    test('treats unit prices as GST-inclusive with zero separate tax tally', () {
      final result = calculateBillingTotals(
        const [
          BillLineItemInput(
            medicineId: 'm1',
            name: 'Paracetamol 500',
            batch: 'B101',
            qty: 3,
            price: 25.0,
            gst: 12,
          ),
          BillLineItemInput(
            medicineId: 'm2',
            name: 'Amoxicillin 500',
            batch: 'B202',
            qty: 2,
            price: 60.0,
            gst: 12,
          ),
        ],
        discountType: 'percent',
        discountValue: 10,
      );

      expect(result.subtotal, 195.0);
      expect(result.discount, 19.5);
      expect(result.taxAmount, 0.0);
      expect(result.total, 175.5);
      expect(result.grandTotal, 195.0);
    });

    test('caps fixed discount at subtotal', () {
      final result = calculateBillingTotals(
        const [
          BillLineItemInput(
            medicineId: 'm1',
            name: 'ORS Pack',
            batch: 'O1',
            qty: 1,
            price: 20.0,
            gst: 5,
          ),
        ],
        discountType: 'fixed',
        discountValue: 50,
      );

      expect(result.subtotal, 20.0);
      expect(result.discount, 20.0);
      expect(result.total, 0.0);
    });
  });
}
