import { useState } from 'react';
import { enqueue } from '../data/sync';
import { uid } from '../lib/defaults';
import { UNITS } from '../lib/stock';
import type { StockItem, Unit } from '../lib/types';
import { Modal, useToast } from '../ui/ui';

/** Add a stock item or edit its name, unit or category. Shows straight away; reaches the master sheet once approved. */
export function ItemModal(props: {
  item: StockItem | null;
  initialName?: string;
  items: StockItem[];
  /** Categories set by admins; the only ones allowed. */
  categories: string[];
  hasStock: boolean;
  onClose: () => void;
  onSaved?: (item: StockItem) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(props.item?.name ?? props.initialName ?? '');
  const [unit, setUnit] = useState<Unit>(props.item?.unit ?? 'units');
  const [category, setCategory] = useState(props.item?.category ?? '');
  const [error, setError] = useState('');
  const categories = props.categories;

  const save = async () => {
    const n = name.trim();
    if (!n) return setError('Enter a name');
    if (props.items.some((i) => i.name.toLowerCase() === n.toLowerCase() && i.id !== props.item?.id)) {
      return setError(`${n} already exists`);
    }
    if (categories.length && !categories.includes(category)) return setError('Choose a category');
    const itemId = props.item?.id ?? uid('i-').slice(0, 12);
    await enqueue({ type: 'saveItem', id: uid('op-'), at: new Date().toISOString(), itemId, name: n, unit, category: category.trim(), isNew: !props.item });
    toast(props.item ? 'Item updated' : 'Item added');
    props.onSaved?.({ id: itemId, name: n, unit, category: category.trim(), pendingMaster: true, unapproved: false, fromProduct: false });
    props.onClose();
  };

  return (
    <Modal title={props.item ? 'Edit item' : 'New stock item'} onClose={props.onClose}>
      <form
        className="grid"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label className="field">
          Name
          <input type="text" value={name} autoFocus onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid grid-2">
          <label className="field">
            Counted in
            <select value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Category
            <select value={categories.includes(category) ? category : ''} onChange={(e) => setCategory(e.target.value)}>
              <option value="">{categories.length ? 'Choose…' : 'No categories set up yet'}</option>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>
        {props.item && unit !== props.item.unit && props.hasStock && (
          <p className="tiny over-text" style={{ margin: 0 }}>
            This item already has stock counted in {props.item.unit}. Changing the unit doesn’t convert existing quantities.
          </p>
        )}
        {!categories.length && (
          <p className="tiny muted" style={{ margin: 0 }}>
            An admin sets the categories in Inventory → Admin → Categories.
          </p>
        )}
        <p className="tiny muted" style={{ margin: 0 }}>
          Shows in the app straight away. It’s written to the master sheet once someone approves it in Admin → Review.
        </p>
        {error && <p className="error-text" style={{ margin: 0 }}>{error}</p>}
        <div className="actions">
          <button type="button" className="btn" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary">
            {props.item ? 'Save' : 'Add item'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
