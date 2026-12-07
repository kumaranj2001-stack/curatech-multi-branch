import 'package:flutter/material.dart';
import '../../core/models/inventory_models.dart';
import '../../core/models/transaction_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';
import 'billing_calculator.dart';

class BillingScreen extends StatefulWidget {
  const BillingScreen({super.key, required this.store});

  final PharmacyStore store;

  @override
  State<BillingScreen> createState() => _BillingScreenState();
}

class _BillingScreenState extends State<BillingScreen> {
  final _patientNameCtrl = TextEditingController();
  final _patientPhoneCtrl = TextEditingController();
  final _doctorNameCtrl = TextEditingController();
  final _doctorRegCtrl = TextEditingController();
  final _rxNoCtrl = TextEditingController();
  final _posRefCtrl = TextEditingController();
  final _discountCtrl = TextEditingController(text: '0');
  final _searchCtrl = TextEditingController();

  final List<BillLineItemInput> _cart = [];
  String _discountType = 'fixed';
  String _paymentMethod = 'cash';
  bool _saving = false;

  @override
  void dispose() {
    _patientNameCtrl.dispose();
    _patientPhoneCtrl.dispose();
    _doctorNameCtrl.dispose();
    _doctorRegCtrl.dispose();
    _rxNoCtrl.dispose();
    _posRefCtrl.dispose();
    _discountCtrl.dispose();
    _searchCtrl.dispose();
    super.dispose();
  }

  void _addBatch(Medicine med) {
    final existingIdx = _cart.indexWhere((c) => c.medicineId == med.id);
    if (existingIdx >= 0) {
      final current = _cart[existingIdx];
      if (current.qty >= med.stock) {
        showNotice(context, 'Stock limit reached for ${med.name} (${med.batch})', isError: true);
        return;
      }
      setState(() {
        _cart[existingIdx] = BillLineItemInput(
          medicineId: current.medicineId,
          name: current.name,
          batch: current.batch,
          expiry: current.expiry,
          qty: current.qty + 1,
          price: current.price,
          gst: current.gst,
          narcotic: current.narcotic,
        );
      });
      return;
    }

    setState(() {
      _cart.add(
        BillLineItemInput(
          medicineId: med.id,
          name: med.name,
          batch: med.batch,
          expiry: med.expiry,
          qty: 1,
          price: med.sellingPrice,
          gst: med.gst,
          narcotic: med.narcotic,
        ),
      );
    });
  }

  Future<void> _submitBill() async {
    if (_cart.isEmpty) {
      showNotice(context, 'Add at least one medicine batch to the bill.', isError: true);
      return;
    }
    final patientName = _patientNameCtrl.text.trim();
    if (patientName.isEmpty) {
      showNotice(context, 'Patient name is required.', isError: true);
      return;
    }

    final hasNarcotic = _cart.any((c) => c.narcotic);
    if (hasNarcotic && widget.store.flags.narcoticPrescriptionRequired) {
      if (_doctorNameCtrl.text.trim().isEmpty || _rxNoCtrl.text.trim().isEmpty) {
        showNotice(
          context,
          'Narcotic items require Doctor Name and Prescription Number.',
          isError: true,
        );
        return;
      }
    }

    setState(() => _saving = true);
    try {
      final discVal = double.tryParse(_discountCtrl.text.trim()) ?? 0;
      final totals = calculateBillingTotals(
        _cart,
        discountType: _discountType,
        discountValue: discVal,
      );

      final nextNum = widget.store.data.counters.invoice + 1;
      final invNumber = 'INV-$nextNum';
      final invId = generateId('inv');
      final branchId = widget.store.activeBranchId;

      final invoice = Invoice(
        id: invId,
        branchId: branchId,
        number: invNumber,
        patientName: patientName,
        patientPhone: _patientPhoneCtrl.text.trim().isEmpty ? null : _patientPhoneCtrl.text.trim(),
        doctorName: _doctorNameCtrl.text.trim().isEmpty ? null : _doctorNameCtrl.text.trim(),
        doctorRegNo: _doctorRegCtrl.text.trim().isEmpty ? null : _doctorRegCtrl.text.trim(),
        prescriptionNumber: _rxNoCtrl.text.trim().isEmpty ? null : _rxNoCtrl.text.trim(),
        hasNarcotic: hasNarcotic,
        items: _cart
            .map(
              (c) => InvoiceItem(
                medicineId: c.medicineId,
                name: c.name,
                batch: c.batch,
                expiry: c.expiry,
                qty: c.qty,
                price: c.price,
                gst: c.gst,
                narcotic: c.narcotic,
              ),
            )
            .toList(),
        subtotal: totals.subtotal,
        discount: totals.discount,
        discountType: _discountType,
        discountValue: discVal,
        taxAmount: totals.taxAmount,
        total: totals.total,
        date: DateTime.now().toUtc().toIso8601String(),
        createdBy: widget.store.currentUser?.username ?? 'staff',
        paymentMethod: widget.store.flags.paymentsMaster ? _paymentMethod : 'cash',
        posRef: _paymentMethod == 'card' && _posRefCtrl.text.trim().isNotEmpty
            ? _posRefCtrl.text.trim()
            : null,
      );

      await widget.store.upsertEntity('invoices', invoice.id, invoice.toJson());
      await widget.store.updateCounters(
        widget.store.data.counters.invoice >= nextNum
            ? widget.store.data.counters
            : AppCounters(invoice: nextNum, grn: widget.store.data.counters.grn),
      );

      for (final line in _cart) {
        final med = widget.store.data.medicines
            .where((m) => m.id == line.medicineId)
            .firstOrNull;
        if (med != null) {
          final updated = med.copyWith(stock: (med.stock - line.qty).clamp(0, 1 << 30));
          await widget.store.upsertEntity('medicines', med.id, updated.toJson());
        }
      }

      await widget.store.recordAudit(
        'INVOICE_CREATE',
        '$invNumber · $patientName · ${formatCurrency(invoice.total)}',
      );

      if (!mounted) return;
      setState(() {
        _cart.clear();
        _patientNameCtrl.clear();
        _patientPhoneCtrl.clear();
        _doctorNameCtrl.clear();
        _doctorRegCtrl.clear();
        _rxNoCtrl.clear();
        _posRefCtrl.clear();
        _discountCtrl.text = '0';
      });
      showNotice(context, 'Generated $invNumber (${formatCurrency(invoice.total)})');
    } catch (err) {
      if (mounted) showNotice(context, 'Billing failed: $err', isError: true);
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final flags = store.flags;
    final q = _searchCtrl.text.trim().toLowerCase();

    final availableBatches = store.data.medicines
        .where((m) => m.stock > 0)
        .where((m) {
          final days = daysUntilExpiry(m.expiry);
          return days == null || days >= 0;
        })
        .where((m) =>
            q.isEmpty ||
            m.name.toLowerCase().contains(q) ||
            m.batch.toLowerCase().contains(q))
        .toList()
      ..sort((a, b) => a.expiry.compareTo(b.expiry)); // FEFO order

    final discVal = double.tryParse(_discountCtrl.text.trim()) ?? 0;
    final totals = calculateBillingTotals(
      _cart,
      discountType: _discountType,
      discountValue: discVal,
    );
    final hasNarcotic = _cart.any((c) => c.narcotic);

    final catalogPanel = Card(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.all(12),
            child: TextField(
              controller: _searchCtrl,
              onChanged: (_) => setState(() {}),
              decoration: const InputDecoration(
                hintText: 'Search medicine or batch (FEFO sorted)...',
                prefixIcon: Icon(Icons.search, size: 18),
              ),
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: availableBatches.isEmpty
                ? const EmptyLedgerNotice(message: 'No sellable batches match your filter.')
                : ListView.separated(
                    itemCount: availableBatches.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (context, index) {
                      final med = availableBatches[index];
                      final expDays = daysUntilExpiry(med.expiry);
                      return ListTile(
                        dense: true,
                        title: Row(
                          children: [
                            Expanded(
                              child: Text(
                                med.name,
                                style: const TextStyle(fontWeight: FontWeight.w600),
                              ),
                            ),
                            if (med.narcotic)
                              const StatusTag(label: 'Narcotic', tone: StatusTone.danger),
                          ],
                        ),
                        subtitle: Text(
                          'Batch ${med.batch} · Exp ${formatDateShort(med.expiry)} · Stock ${med.stock}',
                          style: TextStyle(
                            color: expDays != null && expDays <= 30 ? Colors.amber.shade800 : null,
                          ),
                        ),
                        trailing: FilledButton.tonal(
                          onPressed: () => _addBatch(med),
                          child: Text(formatCurrency(med.sellingPrice)),
                        ),
                      );
                    },
                  ),
          ),
        ],
      ),
    );

    final checkoutPanel = Card(
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          const Text('Customer & Prescription', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 10),
          TextField(
            controller: _patientNameCtrl,
            decoration: const InputDecoration(labelText: 'Patient Name *'),
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _patientPhoneCtrl,
            decoration: const InputDecoration(labelText: 'Phone Number'),
          ),
          if (hasNarcotic && flags.narcoticPrescriptionRequired) ...[
            const SizedBox(height: 10),
            TextField(
              controller: _doctorNameCtrl,
              decoration: const InputDecoration(labelText: 'Prescribing Doctor *'),
            ),
            const SizedBox(height: 10),
            Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _doctorRegCtrl,
                    decoration: const InputDecoration(labelText: 'Doctor Reg. No.'),
                  ),
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: TextField(
                    controller: _rxNoCtrl,
                    decoration: const InputDecoration(labelText: 'Prescription No. *'),
                  ),
                ),
              ],
            ),
          ],
          const SizedBox(height: 14),
          const Divider(height: 1),
          const SizedBox(height: 12),
          Text('Bill Items (${_cart.length})', style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          if (_cart.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 16),
              child: Text('Select batches from the catalog to build an invoice.'),
            )
          else
            for (var i = 0; i < _cart.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(_cart[i].name, style: const TextStyle(fontWeight: FontWeight.w600)),
                          Text(
                            '${_cart[i].batch} · ${formatCurrency(_cart[i].price)} × ${_cart[i].qty}',
                            style: const TextStyle(fontSize: 12),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      onPressed: () {
                        setState(() {
                          if (_cart[i].qty <= 1) {
                            _cart.removeAt(i);
                          } else {
                            final c = _cart[i];
                            _cart[i] = BillLineItemInput(
                              medicineId: c.medicineId,
                              name: c.name,
                              batch: c.batch,
                              expiry: c.expiry,
                              qty: c.qty - 1,
                              price: c.price,
                              gst: c.gst,
                              narcotic: c.narcotic,
                            );
                          }
                        });
                      },
                      icon: const Icon(Icons.remove_circle_outline, size: 18),
                    ),
                    Text('${_cart[i].qty}', style: const TextStyle(fontWeight: FontWeight.w700)),
                    IconButton(
                      onPressed: () {
                        final med = store.data.medicines
                            .where((m) => m.id == _cart[i].medicineId)
                            .firstOrNull;
                        if (med != null) _addBatch(med);
                      },
                      icon: const Icon(Icons.add_circle_outline, size: 18),
                    ),
                  ],
                ),
              ),
          const Divider(height: 20),
          Row(
            children: [
              Expanded(
                child: DropdownButtonFormField<String>(
                  value: _discountType,
                  decoration: const InputDecoration(labelText: 'Discount Type'),
                  items: const [
                    DropdownMenuItem(value: 'fixed', child: Text('Fixed (₹)')),
                    DropdownMenuItem(value: 'percent', child: Text('Percent (%)')),
                  ],
                  onChanged: (v) => setState(() => _discountType = v ?? 'fixed'),
                ),
              ),
              const SizedBox(width: 10),
              Expanded(
                child: TextField(
                  controller: _discountCtrl,
                  keyboardType: TextInputType.number,
                  onChanged: (_) => setState(() {}),
                  decoration: const InputDecoration(labelText: 'Discount Value'),
                ),
              ),
            ],
          ),
          if (flags.paymentsMaster) ...[
            const SizedBox(height: 12),
            SegmentedButton<String>(
              segments: [
                const ButtonSegment(value: 'cash', label: Text('Cash')),
                if (flags.payDigital || flags.payPos)
                  const ButtonSegment(value: 'upi', label: Text('UPI')),
                if (flags.payPos)
                  const ButtonSegment(value: 'card', label: Text('Card')),
              ],
              selected: {_paymentMethod},
              onSelectionChanged: (sel) => setState(() => _paymentMethod = sel.first),
            ),
            if (_paymentMethod == 'card' && flags.payPos) ...[
              const SizedBox(height: 10),
              TextField(
                controller: _posRefCtrl,
                decoration: const InputDecoration(labelText: 'POS Terminal Ref'),
              ),
            ],
          ],
          const SizedBox(height: 16),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('Subtotal'),
              Text(formatCurrency(totals.subtotal)),
            ],
          ),
          const SizedBox(height: 4),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('Discount'),
              Text('- ${formatCurrency(totals.discount)}'),
            ],
          ),
          const SizedBox(height: 6),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: [
              const Text('Net Payable', style: TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
              Text(
                formatCurrency(totals.total),
                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 18),
              ),
            ],
          ),
          const SizedBox(height: 14),
          FilledButton(
            onPressed: _saving ? null : _submitBill,
            child: Padding(
              padding: const EdgeInsets.symmetric(vertical: 12),
              child: Text(_saving ? 'Saving Invoice...' : 'Generate Bill'),
            ),
          ),
        ],
      ),
    );

    return PageFrame(
      title: 'New Billing',
      subtitle: 'MRP-inclusive GST billing with FEFO batch selection',
      child: LayoutBuilder(
        builder: (context, constraints) {
          if (constraints.maxWidth >= 900) {
            return Row(
              children: [
                Expanded(flex: 6, child: catalogPanel),
                const SizedBox(width: 14),
                Expanded(flex: 5, child: checkoutPanel),
              ],
            );
          }
          return Column(
            children: [
              Expanded(child: catalogPanel),
              const SizedBox(height: 12),
              Expanded(child: checkoutPanel),
            ],
          );
        },
      ),
    );
  }
}
