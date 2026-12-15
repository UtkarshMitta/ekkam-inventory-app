/**
 * Tables the backend keeps. In production each is a tab in the Google Sheet;
 * in demo mode they live in the browser. Headers are what the team sees in the sheet.
 */
export type ColType = 'string' | 'number' | 'boolean';
export interface TableDef {
  sheet: string;
  columns: [key: string, header: string, type: ColType][];
}

export const TABLES = {
  products: {
    sheet: 'Products',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Name', 'string'],
      ['weightG', 'Weight (g)', 'number'],
      ['mrp', 'MRP (incl. GST)', 'number'],
      ['category', 'Category', 'string'],
    ],
  },
  packaging: {
    sheet: 'Packaging',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Name', 'string'],
      ['price', 'Price (incl. GST)', 'number'],
    ],
  },
  users: {
    sheet: 'Users',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Name', 'string'],
      ['pin', 'PIN', 'string'],
      ['active', 'Active', 'boolean'],
      ['maxDiscount', 'Max discount %', 'number'],
      ['editCatalog', 'Edit products & prices', 'boolean'],
      ['removeItems', 'Remove items', 'boolean'],
      ['viewCustomPrices', 'View custom prices', 'boolean'],
      ['approveMaster', 'Approve to master', 'boolean'],
      ['manageUsers', 'Manage users', 'boolean'],
      ['viewAllQuotes', 'View all quotes', 'boolean'],
      ['sales', 'Sales access', 'boolean'],
      ['inventory', 'Inventory access', 'boolean'],
      ['warehouses', 'Warehouses', 'string'],
      ['viewAllWarehouses', 'View all warehouses', 'boolean'],
      ['viewWarehouses', 'Can view warehouses', 'string'],
      ['epoch', 'Sign-in version', 'string'],
      ['lastSeen', 'Last active', 'string'],
      ['editStockItems', 'Edit stock items', 'boolean'],
      ['deleteOthersEntries', "Delete others' entries", 'boolean'],
    ],
  },
  changes: {
    sheet: 'Pending Changes',
    columns: [
      ['id', 'ID', 'string'],
      ['type', 'Type', 'string'],
      ['skuId', 'Product ID', 'string'],
      ['name', 'Name', 'string'],
      ['weightG', 'Weight (g)', 'number'],
      ['category', 'Category', 'string'],
      ['mrp', 'New MRP', 'number'],
      ['oldMrp', 'Old MRP', 'number'],
      ['at', 'Changed at', 'string'],
      ['by', 'By (ID)', 'string'],
      ['byName', 'By', 'string'],
      ['privileged', 'By admin', 'boolean'],
      ['status', 'Status', 'string'],
      ['reviewedBy', 'Reviewed by', 'string'],
      ['reviewedAt', 'Reviewed at', 'string'],
    ],
  },
  customPrices: {
    sheet: 'Custom Prices',
    columns: [
      ['id', 'ID', 'string'],
      ['at', 'Date', 'string'],
      ['by', 'By (ID)', 'string'],
      ['byName', 'By', 'string'],
      ['skuId', 'Product ID', 'string'],
      ['name', 'Product', 'string'],
      ['weightG', 'Weight (g)', 'number'],
      ['mrp', 'MRP', 'number'],
      ['customPrice', 'Custom price', 'number'],
      ['quoteNumber', 'Quote', 'string'],
      ['client', 'Client', 'string'],
    ],
  },
  removed: {
    sheet: 'Removed Items',
    columns: [
      ['id', 'ID', 'string'],
      ['status', 'Status', 'string'],
      ['name', 'Name', 'string'],
      ['weightG', 'Weight (g)', 'number'],
      ['mrp', 'MRP', 'number'],
      ['category', 'Category', 'string'],
      ['removedBy', 'Removed by', 'string'],
      ['removedAt', 'Removed at', 'string'],
    ],
  },
  quotes: {
    sheet: 'Quotes',
    columns: [
      ['id', 'ID', 'string'],
      ['number', 'Quote no.', 'string'],
      ['createdAt', 'Created', 'string'],
      ['createdBy', 'Created by (ID)', 'string'],
      ['createdByName', 'Created by', 'string'],
      ['updatedAt', 'Updated', 'string'],
      ['client', 'Client', 'string'],
      ['grandTotal', 'Total', 'number'],
      ['data', 'Data (app use)', 'string'],
    ],
  },
  warehouses: {
    sheet: 'Warehouses',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Name', 'string'],
    ],
  },
  items: {
    sheet: 'Stock Items',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Name', 'string'],
      ['unit', 'Unit', 'string'],
      ['category', 'Category', 'string'],
    ],
  },
  recipes: {
    sheet: 'Recipes',
    columns: [
      ['id', 'ID', 'string'],
      ['product', 'Product made', 'string'],
      ['makes', 'Batch makes', 'number'],
      ['ingredient', 'Uses item', 'string'],
      ['qty', 'Quantity', 'number'],
      ['unit', 'Unit', 'string'],
    ],
  },
  entries: {
    sheet: 'Stock Entries',
    columns: [
      ['id', 'ID', 'string'],
      ['type', 'Type', 'string'],
      ['date', 'Date', 'string'],
      ['warehouse', 'Warehouse', 'string'],
      ['summary', 'Details', 'string'],
      ['party', 'Supplier / recipient', 'string'],
      ['byName', 'By', 'string'],
      ['at', 'Recorded at', 'string'],
      ['deletes', 'Deletes entry', 'string'],
      ['data', 'Data (app use)', 'string'],
    ],
  },
  itemChanges: {
    sheet: 'Pending Item Changes',
    columns: [
      ['id', 'ID', 'string'],
      ['type', 'Type', 'string'],
      ['itemId', 'Item ID', 'string'],
      ['name', 'Name', 'string'],
      ['unit', 'Unit', 'string'],
      ['category', 'Category', 'string'],
      ['oldName', 'Old name', 'string'],
      ['oldUnit', 'Old unit', 'string'],
      ['oldCategory', 'Old category', 'string'],
      ['at', 'Changed at', 'string'],
      ['by', 'By (ID)', 'string'],
      ['byName', 'By', 'string'],
      ['privileged', 'By admin', 'boolean'],
      ['status', 'Status', 'string'],
      ['reviewedBy', 'Reviewed by', 'string'],
      ['reviewedAt', 'Reviewed at', 'string'],
    ],
  },
  categories: {
    sheet: 'Categories',
    columns: [
      ['id', 'ID', 'string'],
      ['name', 'Category', 'string'],
    ],
  },
  merges: {
    sheet: 'Item Merges',
    columns: [
      ['id', 'ID', 'string'],
      ['targetName', 'Merged into', 'string'],
      ['sourceNames', 'Items merged', 'string'],
      ['newName', 'New name', 'string'],
      ['targetId', 'Into (ID)', 'string'],
      ['sourceIds', 'Merged (IDs)', 'string'],
      ['at', 'Requested at', 'string'],
      ['by', 'By (ID)', 'string'],
      ['byName', 'By', 'string'],
      ['status', 'Status', 'string'],
      ['reviewedBy', 'Reviewed by', 'string'],
      ['reviewedAt', 'Reviewed at', 'string'],
    ],
  },
  activity: {
    sheet: 'Admin History',
    columns: [
      ['id', 'ID', 'string'],
      ['at', 'When', 'string'],
      ['segment', 'Area', 'string'],
      ['byName', 'By', 'string'],
      ['action', 'Action', 'string'],
      ['details', 'Details', 'string'],
      ['by', 'By (ID)', 'string'],
    ],
  },
  settings: {
    sheet: 'Settings',
    columns: [
      ['key', 'Setting', 'string'],
      ['value', 'Value', 'string'],
    ],
  },
} satisfies Record<string, TableDef>;

export type TableName = keyof typeof TABLES;
export type Row = Record<string, string | number | boolean>;

/** Storage the backend logic runs on: Google Sheets in production, the browser in demo mode. */
export interface TableStore {
  all(table: TableName): Row[];
  append(table: TableName, row: Row): void;
  update(table: TableName, id: string, patch: Row): void;
  remove(table: TableName, id: string): void;
  replaceAll(table: TableName, rows: Row[]): void;
}

export interface ServerEnv {
  now(): string;
  uuid(): string;
  hash(text: string): string;
  getSession(token: string): string | null;
  setSession(token: string, userId: string): void;
}
