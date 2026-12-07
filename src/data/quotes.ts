import { db } from './db';
import { enqueue } from './sync';
import { calculate, hasContents, quoteTotal } from '../lib/pricing';
import { uid } from '../lib/defaults';
import type { Quote, QuoteDraft, User } from '../lib/types';

function quoteNumber(d: Date) {
  const ymd = `${String(d.getFullYear()).slice(2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `EK-${ymd}-${rand}`;
}

/** Saves a new quote, or a new version of one being edited, and queues it for sync. */
export async function saveQuote(draft: QuoteDraft, user: User, editing: Quote | null): Promise<Quote> {
  const now = new Date();
  const t = calculate(draft);
  const grandTotal = quoteTotal(draft);
  const perHamper = hasContents(draft) ? t.perHamper : draft.sets[0]?.perHamper ?? 0;
  const snapshot: QuoteDraft = structuredClone(draft);
  const quote: Quote = editing
    ? {
        ...editing,
        ...snapshot,
        updatedAt: now.toISOString(),
        edits: [...editing.edits, { at: now.toISOString(), by: user.id, byName: user.name }],
        perHamper,
        grandTotal,
      }
    : {
        ...snapshot,
        id: uid('q-'),
        number: quoteNumber(now),
        createdAt: now.toISOString(),
        createdBy: user.id,
        createdByName: user.name,
        updatedAt: now.toISOString(),
        edits: [],
        perHamper,
        grandTotal,
      };

  await db.quotes.put(quote);
  await enqueue({ type: 'saveQuote', id: uid('op-'), at: quote.updatedAt, quote });

  // Every custom price goes to the admin log, once per line and price.
  const client = [draft.client.name, draft.client.company, draft.client.phone].filter(Boolean).join(' · ');
  for (const l of [...draft.lines, ...draft.sets.flatMap((x) => x.lines)]) {
    if (l.customPrice == null) continue;
    const id = `cp-${quote.id}-${l.id}-${l.customPrice}`;
    if (await db.outbox.where('id').equals(id).count()) continue;
    if ([...editing?.lines ?? [], ...(editing?.sets ?? []).flatMap((x) => x.lines)].some((x) => x.id === l.id && x.customPrice === l.customPrice)) continue;
    await enqueue({
      type: 'logCustomPrice',
      id,
      at: quote.updatedAt,
      entry: {
        skuId: l.skuId,
        name: l.name,
        weightG: l.weightG,
        mrp: l.mrp,
        customPrice: l.customPrice,
        quoteNumber: quote.number,
        client,
      },
    });
  }
  return quote;
}
