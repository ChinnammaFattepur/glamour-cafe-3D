import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildReportExportModel,
  createCsvString,
  createPdfBytes,
  createXlsxBytes,
} from './reportExport.js';
import { inventoryReportRows } from './inventoryReport.js';

const sampleData = {
  period: { key: '30d', fromKey: '2026-12-01', endKey: '2026-12-30', timeZone: 'Asia/Kolkata' },
  currency: 'INR',
  availability: {
    customers: { available: false, reason: 'No customer records collection is configured.' },
    inventory: { available: true, itemCount: 2, activeItems: 2, inactiveItems: 0, lowStock: 1, outOfStock: 1 },
  },
  summary: {
    collectedRevenue: 480.5,
    grossOrderValue: 730.5,
    outstandingDue: 250,
    refundedAmount: 0,
    cancelledOrderValue: 120,
    totalOrders: 4,
    averageOrderValue: 243.5,
  },
  ordersBreakdown: { totalOrders: 4, completedOrders: 2, pendingOrders: 1, cancelledOrders: 1 },
  trend: [{ date: '2026-12-30', collectedRevenue: 480.5, grossOrderValue: 730.5, orders: 4, cancelledOrders: 1 }],
  categories: [{ name: 'Coffee', units: 3, orderValue: 730.5, revenue: 480.5, share: 100 }],
  products: [{ id: 'latte', name: 'Cafe Latte', categoryName: 'Coffee', units: 3, paidUnits: 2, orderValue: 730.5, revenue: 480.5, averageUnitPrice: 243.5 }],
  orders: [{ id: 'GC-POS-9', channel: 'POS', customer: 'Walk-in', item: 'Cafe Latte x 2', amount: 480.5, fulfillment: 'TAKEAWAY', paymentStatus: 'PAID', paymentMethod: 'CASH', status: 'COMPLETED', createdAt: '2026-12-30T05:00:00Z' }],
  paymentsReport: {
    cashCollections: { netAmount: 480.5, count: 1, verifiedRecordsExist: true },
    upiCollections: { amount: 0, count: 0, verifiedRecordsExist: false },
    onlineCardCollections: { amount: 0, count: 0, verifiedRecordsExist: false, onlineMarkedPaidTotal: 0 },
    outstandingPayments: { amount: 250, count: 1 },
    refunds: { ledgerCount: 0, ledgerAmount: 0, orderRefundedCount: 0, orderRefundedAmount: 0 },
    reconciliation: { duplicateLedgerKeys: 0, posLedgerVariance: 0 },
  },
  inventoryReport: {
    items: [{ id: 'beans', name: 'Coffee Beans', category: 'Coffee', quantityOnHand: 0, minimumQuantity: 200, baseUnit: 'g', stockStatus: 'OUT_OF_STOCK', isActive: true }],
    movements: [{ itemName: 'Coffee Beans', kind: 'POS_CONSUMPTION', deltaBaseUnits: -18, balanceAfterBaseUnits: 0, referenceId: 'GC-POS-9', reason: 'Prep', recordedByRole: 'STAFF', occurredAt: '2026-12-30T05:00:00Z' }],
  },
};

test('export model matches displayed figures for Sales, Orders, Payments, Menu Performance, and Inventory reports', () => {
  const sales = buildReportExportModel('Sales Report', sampleData, 'Last 30 Days');
  assert.equal(sales.summaryRows.find((r) => r[0].startsWith('Collected Revenue'))[1], 480.5);
  assert.equal(sales.summaryRows.find((r) => r[0].startsWith('Gross Order Value'))[1], 730.5);
  assert.equal(sales.sheets.length, 3);
  assert.equal(sales.detailRows[0][1], 480.5);

  const payments = buildReportExportModel('Payments Report', sampleData, 'Last 30 Days');
  assert.equal(payments.detailRows[0][3], 480.5);
  assert.equal(payments.detailRows[1][1], 'No verified records');

  const orders = buildReportExportModel('Orders Report', sampleData, 'Last 30 Days');
  assert.equal(orders.detailRows[0][1], 'POS');
  assert.equal(orders.detailRows[0][4], 480.5);

  const menu = buildReportExportModel('Menu Performance Report', sampleData, 'Last 30 Days');
  assert.equal(menu.detailRows[0][5], 480.5);

  const inv = buildReportExportModel('Inventory Report', sampleData, 'Last 30 Days');
  assert.equal(inv.sheets.length, 3);
  assert.equal(inv.detailRows[0][0], 'Coffee Beans');
});

test('Excel XLSX, PDF, and CSV generators produce structurally valid outputs with matching numbers', () => {
  const model = buildReportExportModel('Sales Report', sampleData, 'Last 30 Days');

  const xlsxBytes = createXlsxBytes(model.sheets);
  assert.equal(xlsxBytes[0], 0x50); // 'P'
  assert.equal(xlsxBytes[1], 0x4b); // 'K'
  const xlsxText = new TextDecoder().decode(xlsxBytes);
  assert.match(xlsxText, /\[Content_Types\]\.xml/);
  assert.match(xlsxText, /xl\/workbook\.xml/);
  assert.match(xlsxText, /480\.5/);
  assert.match(xlsxText, /730\.5/);

  const pdfBytes = createPdfBytes({
    title: model.title,
    subtitle: model.subtitle,
    sections: model.sheets.map((s) => ({ heading: s.name, headers: s.headers, rows: s.rows })),
  });
  const pdfText = new TextDecoder().decode(pdfBytes);
  assert.match(pdfText, /^%PDF-1\.4/);
  assert.match(pdfText, /%%EOF$/);
  assert.match(pdfText, /480\.5/);
  assert.match(pdfText, /730\.5/);

  const csv = createCsvString(model.detailHeaders, model.detailRows);
  assert.equal(csv.startsWith('\uFEFF'), true);
  assert.match(csv, /2026-12-30/);
  assert.match(csv, /480\.5/);
});

test('inventoryReportRows handles both full inventory items and summary availability counts', () => {
  const detailed = inventoryReportRows(sampleData.availability.inventory, sampleData.inventoryReport);
  assert.equal(detailed[1][0], 'Coffee Beans');
  const fallback = inventoryReportRows(sampleData.availability.inventory);
  assert.equal(fallback[1][1], 2);
});
