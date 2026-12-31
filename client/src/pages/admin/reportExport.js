export function formatInr(value) {
  const num = Number(value || 0);
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export function formatAsciiInr(value) {
  const num = Number(value || 0);
  return `INR ${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function xmlEscape(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function pdfAscii(value) {
  return String(value ?? '')
    .replaceAll('₹', 'INR ')
    .replaceAll('·', '-')
    .replaceAll('×', 'x')
    .replaceAll('—', '-')
    .replace(/[^\x20-\x7E]/g, '?');
}

function pdfEscape(value) {
  return pdfAscii(value).replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function colName(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = typeof file.data === 'string' ? encoder.encode(file.data) : file.data;
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const endRecord = new Uint8Array(22);
  const ev = new DataView(endRecord.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLength = offset + centralSize + endRecord.length;
  const output = new Uint8Array(totalLength);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, endRecord]) {
    output.set(part, pos);
    pos += part.length;
  }
  return output;
}

function safeSheetName(name, fallback) {
  const cleaned = String(name || fallback).replace(/[\\/*?:[\]]/g, '').trim().slice(0, 31);
  return cleaned || fallback;
}

function buildWorksheetXml(headers, rows) {
  const allRows = headers?.length ? [headers, ...rows] : rows;
  const rowsXml = allRows.map((row, rIndex) => {
    const isHeader = Boolean(headers?.length) && rIndex === 0;
    const cellsXml = row.map((cell, cIndex) => {
      const ref = `${colName(cIndex)}${rIndex + 1}`;
      if (typeof cell === 'number' && Number.isFinite(cell)) {
        return `<c r="${ref}"${isHeader ? ' s="1"' : ''}><v>${cell}</v></c>`;
      }
      return `<c r="${ref}" t="inlineStr"${isHeader ? ' s="1"' : ''}><is><t>${xmlEscape(cell)}</t></is></c>`;
    }).join('');
    return `<row r="${rIndex + 1}">${cellsXml}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rowsXml}</sheetData></worksheet>`;
}

export function createXlsxBytes(sheets) {
  const validSheets = sheets.map((sheet, idx) => ({
    name: safeSheetName(sheet.name, `Sheet${idx + 1}`),
    headers: sheet.headers || [],
    rows: sheet.rows || [],
  }));

  const files = [
    {
      name: '[Content_Types].xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${validSheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('\n')}
</Types>`,
    },
    {
      name: '_rels/.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`,
    },
    {
      name: 'xl/styles.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
</styleSheet>`,
    },
    {
      name: 'xl/workbook.xml',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${validSheets.map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets>
</workbook>`,
    },
    {
      name: 'xl/_rels/workbook.xml.rels',
      data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${validSheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('\n')}
<Relationship Id="rId${validSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`,
    },
    ...validSheets.map((sheet, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: buildWorksheetXml(sheet.headers, sheet.rows),
    })),
  ];

  return buildZip(files);
}

export function createCsvString(headers, rows) {
  const lines = [headers, ...rows].map((row) =>
    row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','),
  );
  return `\uFEFF${lines.join('\n')}`;
}

export function createPdfBytes({ title, subtitle, sections }) {
  const pageWidth = 842;
  const pageHeight = 595;
  const marginX = 40;
  const maxChars = 128;

  const lines = [];
  const pushWrapped = (text, style = 'body') => {
    const clean = pdfAscii(text);
    if (!clean) {
      lines.push({ text: '', style });
      return;
    }
    if (clean.length <= maxChars) {
      lines.push({ text: clean, style });
      return;
    }
    for (let pos = 0; pos < clean.length; pos += maxChars) {
      lines.push({ text: clean.slice(pos, pos + maxChars), style });
    }
  };

  for (const section of sections || []) {
    pushWrapped(section.heading, 'section');
    if (section.headers?.length && section.rows?.length) {
      const colWidths = section.headers.map((header, colIdx) => {
        const longestCell = section.rows.reduce((max, row) => Math.max(max, pdfAscii(row[colIdx]).length), pdfAscii(header).length);
        return Math.min(28, Math.max(8, longestCell + 1));
      });
      const formatRow = (row) => row.map((cell, colIdx) => {
        const str = pdfAscii(cell);
        const w = colWidths[colIdx];
        return (str.length > w ? `${str.slice(0, w - 1)}.` : str).padEnd(w, ' ');
      }).join(' | ').slice(0, maxChars);

      pushWrapped(formatRow(section.headers), 'tableHeader');
      pushWrapped('-'.repeat(Math.min(maxChars, formatRow(section.headers).length)), 'rule');
      for (const row of section.rows) {
        pushWrapped(formatRow(row), 'tableRow');
      }
    } else if (section.note) {
      pushWrapped(section.note, 'body');
    }
    lines.push({ text: '', style: 'spacer' });
  }

  const linesPerPage = 32;
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }

  const pageObjectIds = pages.map((_, idx) => 5 + idx * 2);
  const objects = [];
  objects.push('1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj');
  objects.push(`2 0 obj << /Type /Pages /Kids [${pageObjectIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >> endobj`);
  objects.push('3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj');
  objects.push('4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj');

  pages.forEach((pageLines, pageIdx) => {
    const pageId = 5 + pageIdx * 2;
    const contentId = pageId + 1;
    const streamCommands = [
      'BT',
      '/F1 15 Tf',
      `1 0 0 1 ${marginX} ${pageHeight - 44} Tm`,
      `(${pdfEscape(title)}) Tj`,
      '/F2 9 Tf',
      `1 0 0 1 ${marginX} ${pageHeight - 60} Tm`,
      `(${pdfEscape(`${subtitle} | Page ${pageIdx + 1} of ${pages.length}`)}) Tj`,
      'ET',
    ];

    let y = pageHeight - 86;
    for (const item of pageLines) {
      if (item.style === 'spacer') {
        y -= 8;
        continue;
      }
      const font = item.style === 'section' || item.style === 'tableHeader' ? '/F1 10 Tf' : '/F2 8.5 Tf';
      streamCommands.push('BT', font, `1 0 0 1 ${marginX} ${y} Tm`, `(${pdfEscape(item.text)}) Tj`, 'ET');
      y -= item.style === 'section' ? 16 : 13;
    }

    const stream = streamCommands.join('\n');
    objects.push(`${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >> endobj`);
    objects.push(`${contentId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`);
  });

  const chunks = ['%PDF-1.4\n'];
  const offsets = [0];
  let byteLength = chunks[0].length;
  for (const obj of objects) {
    offsets.push(byteLength);
    const chunk = `${obj}\n`;
    chunks.push(chunk);
    byteLength += chunk.length;
  }
  const xrefStart = byteLength;
  const xrefRows = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i < offsets.length; i += 1) {
    xrefRows.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  xrefRows.push(
    `trailer << /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefStart),
    '%%EOF',
  );
  chunks.push(xrefRows.join('\n'));
  return new TextEncoder().encode(chunks.join(''));
}

export function buildReportExportModel(reportName, data, periodLabel) {
  const summary = data?.summary || {};
  const breakdown = data?.ordersBreakdown || {};
  const pay = data?.paymentsReport || {};
  const tz = data?.period?.timeZone || 'Asia/Kolkata';
  const rangeText = data?.period?.fromKey && data?.period?.endKey
    ? `${data.period.fromKey} to ${data.period.endKey} (${tz})`
    : periodLabel;

  const summaryRows = [
    ['Report', reportName],
    ['Period', `${periodLabel} — ${rangeText}`],
    ['Currency', data?.currency || 'INR'],
    ['Collected Revenue (Paid Non-Cancelled)', summary.collectedRevenue ?? 0],
    ['Gross Order Value (Non-Cancelled)', summary.grossOrderValue ?? 0],
    ['Outstanding Due (Unpaid Non-Cancelled)', summary.outstandingDue ?? 0],
    ['Refunded Amount', summary.refundedAmount ?? 0],
    ['Cancelled Order Value', summary.cancelledOrderValue ?? 0],
    ['Total Orders', breakdown.totalOrders ?? summary.totalOrders ?? 0],
    ['Completed Orders', breakdown.completedOrders ?? 0],
    ['Pending Orders', breakdown.pendingOrders ?? 0],
    ['Cancelled Orders', breakdown.cancelledOrders ?? 0],
    ['Average Order Value (Non-Cancelled)', summary.averageOrderValue ?? 0],
  ];

  let detailSheetName = 'Details';
  let detailHeaders = [];
  let detailRows = [];

  if (reportName === 'Sales Report') {
    detailSheetName = 'Sales Trend';
    detailHeaders = ['Date / Bucket', 'Collected Revenue (INR)', 'Gross Order Value (INR)', 'Total Orders', 'Cancelled Orders'];
    detailRows = (data?.trend || []).map((row) => [
      row.date,
      row.collectedRevenue ?? row.revenue ?? 0,
      row.grossOrderValue ?? 0,
      row.orders ?? 0,
      row.cancelledOrders ?? 0,
    ]);
  } else if (reportName === 'Orders Report') {
    detailSheetName = 'Orders';
    detailHeaders = ['Order #', 'Channel', 'Customer', 'Items', 'Amount (INR)', 'Fulfillment', 'Payment Status', 'Method', 'Order Status', 'Created At'];
    detailRows = (data?.orders || []).map((row) => [
      row.id,
      row.channel || 'ONLINE',
      row.customer,
      row.item,
      row.amount ?? 0,
      row.fulfillment,
      row.paymentStatus || 'DUE',
      row.paymentMethod || '—',
      row.status,
      row.createdAt ? new Date(row.createdAt).toLocaleString('en-IN', { timeZone: tz }) : '—',
    ]);
  } else if (reportName === 'Payments Report') {
    detailSheetName = 'Payments Reconciliation';
    detailHeaders = ['Category / Metric', 'Verified Records', 'Count', 'Amount (INR)'];
    detailRows = [
      ['Cash Collections (Ledger Net)', pay.cashCollections?.verifiedRecordsExist ? 'Yes' : 'No', pay.cashCollections?.count ?? 0, pay.cashCollections?.netAmount ?? 0],
      ['UPI Collections (Verified Ledger)', pay.upiCollections?.verifiedRecordsExist ? 'Yes' : 'No verified records', pay.upiCollections?.count ?? 0, pay.upiCollections?.amount ?? 0],
      ['Card Collections (Verified Ledger)', pay.onlineCardCollections?.verifiedRecordsExist ? 'Yes' : 'No verified records', pay.onlineCardCollections?.count ?? 0, pay.onlineCardCollections?.amount ?? 0],
      ['Online Orders Marked Paid (No Ledger)', 'Order status', '—', pay.onlineCardCollections?.onlineMarkedPaidTotal ?? 0],
      ['Outstanding Payments (DUE)', 'Order status', pay.outstandingPayments?.count ?? 0, pay.outstandingPayments?.amount ?? 0],
      ['Ledger Refunds / Reversals', 'Ledger entries', pay.refunds?.ledgerCount ?? 0, pay.refunds?.ledgerAmount ?? 0],
      ['Order Refunds (REFUNDED)', 'Order status', pay.refunds?.orderRefundedCount ?? 0, pay.refunds?.orderRefundedAmount ?? 0],
      ['Payment Failures', 'Not tracked in schema', 'Unavailable', 'Unavailable'],
      ['POS Ledger vs Paid Orders Variance', 'Reconciliation', pay.reconciliation?.duplicateLedgerKeys ?? 0, pay.reconciliation?.posLedgerVariance ?? 0],
    ];
  } else if (reportName === 'Menu Performance Report') {
    detailSheetName = 'Product Sales';
    detailHeaders = ['Product', 'Category', 'Units Sold', 'Paid Units', 'Gross Order Value (INR)', 'Paid Revenue (INR)', 'Avg Unit Price (INR)'];
    detailRows = (data?.products || data?.topItems || []).map((row) => [
      row.name,
      row.categoryName || 'Uncategorized',
      row.units ?? 0,
      row.paidUnits ?? 0,
      row.orderValue ?? row.revenue ?? 0,
      row.revenue ?? 0,
      row.averageUnitPrice ?? 0,
    ]);
  } else if (reportName === 'Inventory Report') {
    detailSheetName = 'Inventory Stock';
    const items = data?.inventoryReport?.items || [];
    if (items.length) {
      detailHeaders = ['Item Name', 'Category', 'Current Stock', 'Minimum Stock', 'Unit', 'Status', 'Active'];
      detailRows = items.map((item) => [
        item.name,
        item.category,
        item.quantityOnHand,
        item.minimumQuantity,
        item.baseUnit,
        item.stockStatus,
        item.isActive ? 'Yes' : 'No',
      ]);
    } else {
      const inv = data?.availability?.inventory;
      detailHeaders = ['Metric', 'Count'];
      detailRows = [
        ['Tracked items', inv?.itemCount ?? 0],
        ['Active items', inv?.activeItems ?? 0],
        ['Inactive items', inv?.inactiveItems ?? 0],
        ['Low stock items', inv?.lowStock ?? 0],
        ['Out of stock items', inv?.outOfStock ?? 0],
      ];
    }
  } else {
    detailSheetName = 'Availability';
    detailHeaders = ['Report', 'Availability', 'Reason'];
    detailRows = [[reportName, 'Unavailable', data?.availability?.customers?.reason || 'No customer records collection is configured.']];
  }

  const sheets = [
    { name: 'Summary', headers: ['Metric', 'Value'], rows: summaryRows },
    { name: detailSheetName, headers: detailHeaders, rows: detailRows },
  ];

  if (reportName === 'Sales Report' && data?.categories?.length) {
    sheets.push({
      name: 'Categories',
      headers: ['Category', 'Units Sold', 'Gross Order Value (INR)', 'Paid Revenue (INR)', 'Share (%)'],
      rows: data.categories.map((cat) => [cat.name, cat.units ?? 0, cat.orderValue ?? 0, cat.revenue ?? 0, cat.share ?? 0]),
    });
  }

  if (reportName === 'Inventory Report' && data?.inventoryReport?.movements?.length) {
    sheets.push({
      name: 'Movements',
      headers: ['Item', 'Kind', 'Delta', 'Balance After', 'Reference', 'Reason', 'Role', 'Occurred At'],
      rows: data.inventoryReport.movements.map((mv) => [
        mv.itemName,
        mv.kind,
        mv.deltaBaseUnits,
        mv.balanceAfterBaseUnits,
        mv.referenceId || mv.referenceType,
        mv.reason,
        mv.recordedByRole,
        mv.occurredAt ? new Date(mv.occurredAt).toLocaleString('en-IN', { timeZone: tz }) : '—',
      ]),
    });
  }

  return {
    title: `Glamour Cafe — ${reportName}`,
    subtitle: `${periodLabel} | ${rangeText}`,
    baseFileName: reportName.toLowerCase().replaceAll(' ', '-'),
    summaryHeaders: ['Metric', 'Value'],
    summaryRows,
    detailHeaders,
    detailRows,
    sheets,
  };
}

function triggerBlobDownload(filename, bytesOrText, mimeType) {
  const blob = new Blob([bytesOrText], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function exportReportFile(format, reportName, data, periodLabel) {
  const model = buildReportExportModel(reportName, data, periodLabel);
  if (format === 'xlsx') {
    const bytes = createXlsxBytes(model.sheets);
    triggerBlobDownload(`${model.baseFileName}.xlsx`, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    return model;
  }
  if (format === 'pdf') {
    const bytes = createPdfBytes({
      title: model.title,
      subtitle: model.subtitle,
      sections: model.sheets.map((sheet) => ({
        heading: sheet.name,
        headers: sheet.headers,
        rows: sheet.rows,
        note: sheet.rows.length ? '' : 'No records in selected range.',
      })),
    });
    triggerBlobDownload(`${model.baseFileName}.pdf`, bytes, 'application/pdf');
    return model;
  }
  const csv = createCsvString(model.detailHeaders, model.detailRows);
  triggerBlobDownload(`${model.baseFileName}.csv`, csv, 'text/csv;charset=utf-8');
  return model;
}
