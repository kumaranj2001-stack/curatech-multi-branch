import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import '../../core/models/transaction_models.dart';
import '../../core/state/pharmacy_store.dart';
import '../../core/utils/formatters.dart';
import '../../core/widgets/common_widgets.dart';

class PurchasesScreen extends StatefulWidget {
  const PurchasesScreen({super.key, required this.store});
  final PharmacyStore store;

  @override
  State<PurchasesScreen> createState() => _PurchasesScreenState();
}

class _PurchasesScreenState extends State<PurchasesScreen> {
  String _supplierId = '';
  final _invNoCtrl = TextEditingController();
  final _dateCtrl = TextEditingController(text: todayIsoDate());

  final _nameCtrl = TextEditingController();
  final _batchCtrl = TextEditingController();
  final _expiryCtrl = TextEditingController(text: todayIsoDate());
  final _stripsCtrl = TextEditingController(text: '1');
  final _tabsPerStripCtrl = TextEditingController(text: '10');
  final _freeStripsCtrl = TextEditingController(text: '0');
  final _buyCtrl = TextEditingController();
  final _sellCtrl = TextEditingController();
  final _gstCtrl = TextEditingController(text: '12');

  final List<PurchaseItem> _lines = [];
  String? _attachedFileName;
  bool _importedFromFile = false;
  bool _importing = false;
  bool _submitting = false;

  @override
  void dispose() {
    _invNoCtrl.dispose();
    _dateCtrl.dispose();
    _nameCtrl.dispose();
    _batchCtrl.dispose();
    _expiryCtrl.dispose();
    _stripsCtrl.dispose();
    _tabsPerStripCtrl.dispose();
    _freeStripsCtrl.dispose();
    _buyCtrl.dispose();
    _sellCtrl.dispose();
    _gstCtrl.dispose();
    super.dispose();
  }

  Future<void> _importInvoiceFile() async {
    final result = await FilePicker.platform.pickFiles(
      type: FileType.custom,
      allowedExtensions: const ['pdf', 'xlsx', 'xls', 'csv'],
      withData: true,
    );
    final file = result?.files.firstOrNull;
    if (file == null || file.bytes == null) return;

    setState(() => _importing = true);
    try {
      final resp = await widget.store.api.parseInvoiceDocument(
        bytes: file.bytes!,
        fileName: file.name,
        mimeType: file.extension == 'pdf' ? 'application/pdf' : 'application/octet-stream',
        existingMedicines: widget.store.data.medicines
            .map((m) => {'name': m.name, 'gst': m.gst})
            .toList(),
        existingSuppliers: widget.store.data.suppliers
            .map((s) => {'id': s.id, 'name': s.name})
            .toList(),
      );
      final data = resp['data'] as Map<String, dynamic>? ?? const {};
      final rawItems = data['items'] as List<dynamic>? ?? const [];

      setState(() {
        _attachedFileName = file.name;
        _importedFromFile = true;
        if ((data['invoiceNumber'] as String? ?? '').isNotEmpty) {
          _invNoCtrl.text = data['invoiceNumber'] as String;
        }
        if ((data['matchedSupplierId'] as String? ?? '').isNotEmpty) {
          _supplierId = data['matchedSupplierId'] as String;
        }
        for (final raw in rawItems) {
          if (raw is! Map<String, dynamic>) continue;
          final strips = (raw['receivingQty'] as num?)?.toInt() ?? 1;
          final uom = (raw['uomPerStrip'] as num?)?.toInt() ?? 10;
          final free = (raw['freeQty'] as num?)?.toInt() ?? 0;
          final ptr = (raw['purchasePrice'] as num?)?.toDouble() ?? 0;
          final mrpStrip = (raw['mrpStrip'] as num?)?.toDouble() ?? ptr * 1.3;
          final gst = (raw['taxPct'] as num?)?.toDouble() ?? 12;
          _lines.add(
            PurchaseItem(
              name: (raw['name'] as String? ?? '').trim(),
              batch: (raw['batch'] as String? ?? '').trim(),
              qty: (strips + free) * uom,
              strips: strips,
              tabsPerStrip: uom,
              freeStrips: free,
              purchasePrice: ptr,
              sellingPrice: mrpStrip,
              expiry: (raw['expiry'] as String? ?? todayIsoDate()),
              igst: 0,
              cgst: gst / 2,
              sgst: gst / 2,
              taxPct: gst,
            ),
          );
        }
      });
      if (mounted) {
        showNotice(context, 'Imported ${rawItems.length} line item(s) from ${file.name}');
      }
    } catch (err) {
      if (mounted) showNotice(context, 'Invoice import failed: $err', isError: true);
    } finally {
      if (mounted) setState(() => _importing = false);
    }
  }

  void _addLine() {
    final name = _nameCtrl.text.trim();
    final batch = _batchCtrl.text.trim();
    if (name.isEmpty || batch.isEmpty) {
      showNotice(context, 'Medicine name and batch number are required.', isError: true);
      return;
    }
    final strips = int.tryParse(_stripsCtrl.text) ?? 1;
    final uom = int.tryParse(_tabsPerStripCtrl.text) ?? 10;
    final free = int.tryParse(_freeStripsCtrl.text) ?? 0;
    final ptr = double.tryParse(_buyCtrl.text) ?? 0;
    final mrp = double.tryParse(_sellCtrl.text) ?? ptr;
    final gst = double.tryParse(_gstCtrl.text) ?? 12;

    setState(() {
      _lines.add(
        PurchaseItem(
          name: name,
          batch: batch,
          qty: (strips + free) * uom,
          strips: strips,
          tabsPerStrip: uom,
          freeStrips: free,
          purchasePrice: ptr,
          sellingPrice: mrp,
          expiry: _expiryCtrl.text.trim(),
          igst: 0,
          cgst: gst / 2,
          sgst: gst / 2,
          taxPct: gst,
        ),
      );
      _nameCtrl.clear();
      _batchCtrl.clear();
      _buyCtrl.clear();
      _sellCtrl.clear();
    });
  }

  Future<void> _submitGrn() async {
    if (_supplierId.isEmpty || _invNoCtrl.text.trim().isEmpty || _lines.isEmpty) {
      showNotice(context, 'Supplier, invoice number, and at least one item are required.', isError: true);
      return;
    }

    setState(() => _submitting = true);
    try {
      final supplier = widget.store.data.suppliers.firstWhere((s) => s.id == _supplierId);
      final nextGrn = widget.store.data.counters.grn + 1;
      final grnNumber = 'GRN-$nextGrn';
      final subtotal = _lines.fold<double>(0, (s, l) => s + (l.strips * l.purchasePrice));
      final taxAmount = _lines.fold<double>(
        0,
        (s, l) => s + ((l.strips * l.purchasePrice) * ((l.taxPct ?? (l.cgst + l.sgst)) / 100)),
      );
      final grn = Grn(
        id: generateId('grn'),
        branchId: widget.store.activeBranchId,
        number: grnNumber,
        supplierId: supplier.id,
        supplierName: supplier.name,
        invoiceNumber: _invNoCtrl.text.trim(),
        date: _dateCtrl.text.trim(),
        items: List<PurchaseItem>.from(_lines),
        subtotal: subtotal,
        agencyDiscountPct: supplier.fixedDiscount ?? 0,
        agencyDiscountAmt: 0,
        specialDiscount: 0,
        taxAmount: taxAmount,
        total: subtotal + taxAmount,
        status: 'pending',
        createdBy: widget.store.currentUser?.username ?? 'staff',
        attachedInvoiceName: _attachedFileName,
        aiExtracted: _importedFromFile,
        createdAt: DateTime.now().toUtc().toIso8601String(),
      );

      await widget.store.upsertEntity('grns', grn.id, grn.toJson());
      await widget.store.updateCounters(
        AppCounters(invoice: widget.store.data.counters.invoice, grn: nextGrn),
      );
      await widget.store.recordAudit('GRN_CREATE', '$grnNumber from ${supplier.name}');

      if (!mounted) return;
      setState(() {
        _lines.clear();
        _invNoCtrl.clear();
        _attachedFileName = null;
        _importedFromFile = false;
      });
      showNotice(context, 'Submitted $grnNumber for approval');
    } catch (err) {
      if (mounted) showNotice(context, 'Failed to submit GRN: $err', isError: true);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final suppliers = widget.store.data.suppliers;

    return PageFrame(
      title: 'GRN Entry',
      subtitle: 'Record supplier invoices and submit stock receipts for approval',
      actions: [
        if (widget.store.flags.grnAutoFill)
          OutlinedButton.icon(
            onPressed: _importing ? null : _importInvoiceFile,
            icon: const Icon(Icons.upload_file_outlined, size: 18),
            label: Text(_importing ? 'Parsing...' : 'Import Invoice (PDF/Excel)'),
          ),
      ],
      child: ListView(
        children: [
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  DropdownButtonFormField<String>(
                    value: _supplierId.isEmpty ? null : _supplierId,
                    decoration: const InputDecoration(labelText: 'Supplier *'),
                    items: suppliers
                        .map((s) => DropdownMenuItem(value: s.id, child: Text(s.name)))
                        .toList(),
                    onChanged: (v) => setState(() => _supplierId = v ?? ''),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _invNoCtrl,
                          decoration: const InputDecoration(labelText: 'Supplier Invoice No. *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _dateCtrl,
                          decoration: const InputDecoration(labelText: 'Receipt Date *'),
                        ),
                      ),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const Text('Add Line Item', style: TextStyle(fontWeight: FontWeight.w700)),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        flex: 2,
                        child: TextField(
                          controller: _nameCtrl,
                          decoration: const InputDecoration(labelText: 'Medicine Name *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _batchCtrl,
                          decoration: const InputDecoration(labelText: 'Batch *'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _expiryCtrl,
                          decoration: const InputDecoration(labelText: 'Expiry *'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextField(
                          controller: _stripsCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Strips'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _tabsPerStripCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Tabs/Strip'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _freeStripsCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'Free'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _buyCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'PTR'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _sellCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'MRP'),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: TextField(
                          controller: _gstCtrl,
                          keyboardType: TextInputType.number,
                          decoration: const InputDecoration(labelText: 'GST %'),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  Align(
                    alignment: Alignment.centerRight,
                    child: OutlinedButton(onPressed: _addLine, child: const Text('Add Line')),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 14),
          Card(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Padding(
                  padding: const EdgeInsets.all(14),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Text('Queued Lines (${_lines.length})', style: const TextStyle(fontWeight: FontWeight.w700)),
                      FilledButton(
                        onPressed: _submitting ? null : _submitGrn,
                        child: Text(_submitting ? 'Submitting...' : 'Submit GRN'),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                if (_lines.isEmpty)
                  const EmptyLedgerNotice(message: 'No line items queued yet.')
                else
                  for (var i = 0; i < _lines.length; i++) ...[
                    ListTile(
                      dense: true,
                      title: Text('${_lines[i].name} (${_lines[i].batch})'),
                      subtitle: Text(
                        'Qty ${_lines[i].qty} · PTR ${formatCurrency(_lines[i].purchasePrice)} · MRP ${formatCurrency(_lines[i].sellingPrice)}',
                      ),
                      trailing: IconButton(
                        icon: const Icon(Icons.delete_outline, size: 18),
                        onPressed: () => setState(() => _lines.removeAt(i)),
                      ),
                    ),
                    const Divider(height: 1),
                  ],
              ],
            ),
          ),
        ],
      ),
    );
  }
}
