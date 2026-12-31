export function inventoryReportRows(availability, inventoryReport = null) {
  if (!availability?.available) return [['Inventory Report', 'Availability', 'Reason'], ['Inventory Report', 'Unavailable', availability?.reason || 'Inventory data is unavailable.']];
  if (inventoryReport?.items?.length) {
    return [
      ['Item Name', 'Category', 'Current Stock', 'Minimum Stock', 'Base Unit', 'Stock Status', 'Active'],
      ...inventoryReport.items.map((item) => [
        item.name,
        item.category,
        item.quantityOnHand,
        item.minimumQuantity,
        item.baseUnit,
        item.stockStatus,
        item.isActive ? 'Yes' : 'No',
      ]),
    ];
  }
  return [
    ['Metric', 'Count'],
    ['Tracked items', availability.itemCount ?? 0],
    ['Active items', availability.activeItems ?? 0],
    ['Inactive items', availability.inactiveItems ?? 0],
    ['Low stock items', availability.lowStock ?? 0],
    ['Out of stock items', availability.outOfStock ?? 0],
  ];
}
