import type { Row, TableName } from './schema';
import { makeLine } from '../lib/stock';
import type { EntryLine, StockEntry, StockItem, Unit } from '../lib/types';

/**
 * Sample data for demo mode. Product names and prices are placeholders,
 * not Ekkam's real price list.
 */
const products: [name: string, weightG: number, mrp: number, category: string][] = [
  ['Roasted Dal Mix', 55, 60, 'Snacks'],
  ['Roasted Dal Mix', 100, 110, 'Snacks'],
  ['Thepla Crisps', 70, 90, 'Snacks'],
  ['Thepla Crisps', 160, 190, 'Snacks'],
  ['Masala Makhana', 50, 120, 'Snacks'],
  ['Masala Makhana', 100, 220, 'Snacks'],
  ['Peri Peri Makhana', 50, 125, 'Snacks'],
  ['Khakhra Bites', 100, 95, 'Snacks'],
  ['Banana Chips', 150, 110, 'Snacks'],
  ['Bhakarwadi', 200, 140, 'Snacks'],
  ['Goan Cashews', 100, 280, 'Dry fruits'],
  ['Goan Cashews', 250, 650, 'Dry fruits'],
  ['Salted Pistachios', 100, 320, 'Dry fruits'],
  ['California Almonds', 100, 240, 'Dry fruits'],
  ['California Almonds', 250, 560, 'Dry fruits'],
  ['Afghani Raisins', 100, 180, 'Dry fruits'],
  ['Medjool Dates', 200, 450, 'Dry fruits'],
  ['Trail Mix', 150, 299, 'Dry fruits'],
  ['Saunf Mukhwas', 80, 85, 'Mouth fresheners'],
  ['Paan Mukhwas', 80, 110, 'Mouth fresheners'],
  ['Rose Gulkand Mix', 100, 150, 'Mouth fresheners'],
  ['Chocolate Coated Almonds', 100, 260, 'Sweets'],
  ['Kaju Katli', 250, 450, 'Sweets'],
];

const stockItems: [id: string, name: string, unit: Unit, category: string][] = [
  ['i01', 'Goan Cashews (raw)', 'kg', 'Raw materials'],
  ['i02', 'Makhana (raw)', 'kg', 'Raw materials'],
  ['i03', 'Masala spice mix', 'kg', 'Raw materials'],
  ['i04', 'Roasted dal mix (bulk)', 'kg', 'Raw materials'],
  ['i05', 'California Almonds (raw)', 'kg', 'Raw materials'],
  ['i06', '215ml/53 RTC plastic bottle', 'units', 'Packaging'],
  ['i07', 'Printed pouch 50g', 'units', 'Packaging'],
  ['i08', 'Printed pouch 100g', 'units', 'Packaging'],
  ['i09', 'Kraft gift box (small)', 'units', 'Packaging'],
  ['i10', 'Goan Cashews 100g bottle', 'units', 'Finished goods'],
  ['i11', 'Masala Makhana 50g pouch', 'units', 'Finished goods'],
  ['i12', 'Roasted Dal Mix 100g pouch', 'units', 'Finished goods'],
  ['i13', 'Thepla Crisps 70g', 'units', 'Finished goods'],
];

function demoEntries(): Row[] {
  const items = new Map<string, StockItem>(
    stockItems.map(([id, name, unit, category]) => [id, { id, name, unit, category, pendingMaster: false, unapproved: false, fromProduct: false }]),
  );
  const line = (id: string, qty: number, unit?: Unit): EntryLine => makeLine(items.get(id)!, qty, unit ?? items.get(id)!.unit);
  const base = { toWarehouseId: '', party: '', outwardType: '' as const, dispatchDate: '', description: '', inputs: [], deletes: '' };
  const list: StockEntry[] = [
    { ...base, id: 'e01', type: 'inward', at: '2026-11-20T05:00:00.000Z', date: '2026-11-20', by: 'u4', byName: 'Godown Staff (demo)', warehouseId: 'w1', party: 'Konkan Cashew Traders', description: 'Bill 4471', lines: [line('i01', 50), line('i05', 20)] },
    { ...base, id: 'e02', type: 'inward', at: '2026-11-20T06:00:00.000Z', date: '2026-11-20', by: 'u4', byName: 'Godown Staff (demo)', warehouseId: 'w1', party: 'Shree Packaging', lines: [line('i06', 1000), line('i07', 2000), line('i08', 1000), line('i09', 300)] },
    { ...base, id: 'e03', type: 'inward', at: '2026-11-21T05:00:00.000Z', date: '2026-11-21', by: 'u1', byName: 'Admin (demo)', warehouseId: 'w2', party: 'Bihar Makhana Co.', lines: [line('i02', 30), line('i03', 8), line('i04', 25)] },
    { ...base, id: 'e04', type: 'transfer', at: '2026-11-22T05:00:00.000Z', date: '2026-11-22', by: 'u4', byName: 'Godown Staff (demo)', warehouseId: 'w1', toWarehouseId: 'w2', lines: [line('i01', 20), line('i06', 400), line('i07', 1200), line('i08', 600)] },
    { ...base, id: 'e05', type: 'manufacture', at: '2026-11-23T08:00:00.000Z', date: '2026-11-23', by: 'u1', byName: 'Admin (demo)', warehouseId: 'w2', lines: [line('i10', 200)], inputs: [line('i01', 20), line('i06', 200)] },
    { ...base, id: 'e06', type: 'manufacture', at: '2026-11-24T08:00:00.000Z', date: '2026-11-24', by: 'u1', byName: 'Admin (demo)', warehouseId: 'w2', lines: [line('i11', 500)], inputs: [line('i02', 22.5), line('i03', 2500, 'g'), line('i07', 500)] },
    { ...base, id: 'e07', type: 'transfer', at: '2026-11-25T05:00:00.000Z', date: '2026-11-25', by: 'u1', byName: 'Admin (demo)', warehouseId: 'w2', toWarehouseId: 'w3', lines: [line('i10', 150), line('i11', 400)] },
    { ...base, id: 'e08', type: 'outward', at: '2026-11-27T09:00:00.000Z', date: '2026-11-27', by: 'u1', byName: 'Admin (demo)', warehouseId: 'w3', party: 'Acme Corp (Diwali hampers)', outwardType: 'sale', dispatchDate: '2026-11-28', description: 'Invoice EK/26/311', lines: [line('i10', 60), line('i11', 120)] },
    { ...base, id: 'e09', type: 'outward', at: '2026-11-28T09:00:00.000Z', date: '2026-11-28', by: 'u4', byName: 'Godown Staff (demo)', warehouseId: 'w1', party: 'Trade fair samples', outwardType: 'sampling', dispatchDate: '2026-11-28', lines: [line('i09', 25)] },
  ];
  return list.map((e) => ({ id: e.id, type: e.type, date: e.date, warehouse: e.warehouseId, summary: '', party: e.party, byName: e.byName, at: e.at, deletes: '', data: JSON.stringify(e) }));
}

const yes = true;
const no = false;

export const demoSeed: Partial<Record<TableName, Row[]>> = {
  products: products.map(([name, weightG, mrp, category], i) => ({
    id: `p${String(i + 1).padStart(3, '0')}`,
    name,
    weightG,
    mrp,
    category,
  })),
  packaging: [
    { id: 'pk1', name: 'Kraft gift box (small)', price: 120 },
    { id: 'pk2', name: 'Kraft gift box (large)', price: 180 },
    { id: 'pk3', name: 'Premium rigid box with ribbon', price: 350 },
    { id: 'pk4', name: 'Wooden crate', price: 550 },
    { id: 'pk5', name: 'Jute bag', price: 90 },
  ],
  users: [
    { id: 'u1', name: 'Admin (demo)', pin: '1234', active: yes, maxDiscount: 40, editCatalog: yes, removeItems: yes, viewCustomPrices: yes, approveMaster: yes, manageUsers: yes, viewAllQuotes: yes, sales: yes, inventory: yes, warehouses: 'All', viewAllWarehouses: yes, editStockItems: yes, deleteOthersEntries: yes },
    { id: 'u2', name: 'Sales Executive (demo)', pin: '1234', active: yes, maxDiscount: 10, editCatalog: no, removeItems: no, viewCustomPrices: no, approveMaster: no, manageUsers: no, viewAllQuotes: no, sales: yes, inventory: no, warehouses: '', viewAllWarehouses: no, editStockItems: no, deleteOthersEntries: no },
    { id: 'u3', name: 'Senior Sales (demo)', pin: '1234', active: yes, maxDiscount: 20, editCatalog: yes, removeItems: no, viewCustomPrices: yes, approveMaster: no, manageUsers: no, viewAllQuotes: no, sales: yes, inventory: yes, warehouses: '', viewAllWarehouses: yes, editStockItems: no, deleteOthersEntries: no },
    { id: 'u4', name: 'Godown Staff (demo)', pin: '1234', active: yes, maxDiscount: 0, editCatalog: no, removeItems: no, viewCustomPrices: no, approveMaster: no, manageUsers: no, viewAllQuotes: no, sales: no, inventory: yes, warehouses: 'Main Godown', viewAllWarehouses: no, editStockItems: no, deleteOthersEntries: no },
  ],
  warehouses: [
    { id: 'w1', name: 'Main Godown' },
    { id: 'w2', name: 'Production Unit' },
    { id: 'w3', name: 'Dispatch Hub' },
  ],
  categories: ['Raw materials', 'Packaging', 'Finished goods', 'Snacks', 'Dry fruits', 'Mouth fresheners', 'Sweets'].map((name, i) => ({ id: `c${i + 1}`, name })),
  items: stockItems.map(([id, name, unit, category]) => ({ id, name, unit, category })),
  recipes: [
    // From the spec: 10 kg Goan Cashews + 100 bottles → 100 bottles of Goan Cashews 100g.
    { id: 'r1', product: 'Goan Cashews 100g bottle', makes: 100, ingredient: 'Goan Cashews (raw)', qty: 10, unit: 'kg' },
    { id: 'r2', product: 'Goan Cashews 100g bottle', makes: '', ingredient: '215ml/53 RTC plastic bottle', qty: 100, unit: 'units' },
    { id: 'r3', product: 'Masala Makhana 50g pouch', makes: 100, ingredient: 'Makhana (raw)', qty: 4.5, unit: 'kg' },
    { id: 'r4', product: 'Masala Makhana 50g pouch', makes: '', ingredient: 'Masala spice mix', qty: 500, unit: 'g' },
    { id: 'r5', product: 'Masala Makhana 50g pouch', makes: '', ingredient: 'Printed pouch 50g', qty: 100, unit: 'units' },
    { id: 'r6', product: 'Roasted Dal Mix 100g pouch', makes: 50, ingredient: 'Roasted dal mix (bulk)', qty: 5, unit: 'kg' },
    { id: 'r7', product: 'Roasted Dal Mix 100g pouch', makes: '', ingredient: 'Printed pouch 100g', qty: 50, unit: 'units' },
  ],
  entries: demoEntries(),
  settings: [
    { key: 'gstRate', value: '5' },
    { key: 'quoteFooter', value: 'Prices valid for 15 days. Thank you for choosing Ekkam.' },
  ],
};
