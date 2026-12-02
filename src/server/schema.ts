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
