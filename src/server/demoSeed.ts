import type { Row, TableName } from './schema';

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
    { id: 'u1', name: 'Admin (demo)', pin: '1234', active: yes, maxDiscount: 40, editCatalog: yes, removeItems: yes, viewCustomPrices: yes, approveMaster: yes, manageUsers: yes, viewAllQuotes: yes },
    { id: 'u2', name: 'Sales Executive (demo)', pin: '1234', active: yes, maxDiscount: 10, editCatalog: no, removeItems: no, viewCustomPrices: no, approveMaster: no, manageUsers: no, viewAllQuotes: no },
    { id: 'u3', name: 'Senior Sales (demo)', pin: '1234', active: yes, maxDiscount: 20, editCatalog: yes, removeItems: no, viewCustomPrices: yes, approveMaster: no, manageUsers: no, viewAllQuotes: yes },
  ],
  settings: [
    { key: 'gstRate', value: '5' },
    { key: 'companyLine', value: 'Ekkam · Handcrafted Indian snacks' },
    { key: 'quoteFooter', value: 'Prices valid for 15 days. Thank you for choosing Ekkam.' },
  ],
};
