import { useMemo, useState } from 'react';
import { buildQuoteView, quoteToWhatsApp, whatsAppAppLink, whatsAppLink, whatsAppNumber, type QuoteView } from '../lib/quoteView';
import type { AppSettings, Quote } from '../lib/types';
import { normalizeDraft } from '../lib/defaults';
import { useToast } from '../ui/ui';

export function quoteViewFor(q: Quote, s: AppSettings): QuoteView {
  return buildQuoteView(normalizeDraft(q), {
    number: q.number,
    createdAt: new Date(q.createdAt),
    preparedBy: q.createdByName,
    footer: s.quoteFooter,
  });
}

/** The client-facing quote first, then the ways to share it. */
export function QuoteScreen(props: {
  quote: Quote;
  appSettings: AppSettings;
  onBack: () => void;
  backLabel: string;
  /** Extra actions: from History, Edit and Duplicate; from the calculator, New quote. */
  actions?: { label: string; onClick: () => void }[];
}) {
  const v = useMemo(() => quoteViewFor(props.quote, props.appSettings), [props.quote, props.appSettings]);
  return (
    <>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn ghost" onClick={props.onBack}>
          ← {props.backLabel}
        </button>
        <span className="spacer" />
        {props.actions?.map((a) => (
          <button key={a.label} className="btn small" onClick={a.onClick}>
            {a.label}
          </button>
        ))}
      </div>
      <QuotePaper view={v} />
      <ShareBar view={v} phone={props.quote.client.phone} />
      {props.quote.edits.length > 0 && (
        <p className="tiny muted">
          Edited {props.quote.edits.length} time{props.quote.edits.length > 1 ? 's' : ''}, last by {props.quote.edits.at(-1)!.byName} on{' '}
          {new Date(props.quote.edits.at(-1)!.at).toLocaleString('en-IN')}.
        </p>
      )}
    </>
  );
}

export function ShareBar({ view, phone }: { view: QuoteView; phone: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const text = useMemo(() => quoteToWhatsApp(view), [view]);

  // jsPDF is large, so it loads on first use (it's still cached for offline use).
  const makeFile = async () => {
    const { quotePdf, pdfFileName } = await import('./pdf');
    return new File([await quotePdf(view)], pdfFileName(view), { type: 'application/pdf' });
  };

  const download = async () => {
    setBusy(true);
    try {
      const file = await makeFile();
      const url = URL.createObjectURL(file);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      toast(`Couldn’t make the PDF: ${e instanceof Error ? e.message : e}`, 'warn');
    } finally {
      setBusy(false);
    }
  };

  const sharePdf = async () => {
    setBusy(true);
    try {
      const file = await makeFile();
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: file.name });
      } else {
        toast('This browser can’t share files — downloading instead');
        await download();
      }
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) toast('Sharing was cancelled', 'warn');
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    await navigator.clipboard.writeText(text);
    toast('Quote text copied');
  };

  const android = /android/i.test(navigator.userAgent);
  const hasPhone = whatsAppNumber(phone).length >= 10;

  return (
    <div className="card" style={{ padding: 12 }}>
      <h3 style={{ marginBottom: 8 }}>Send to the client</h3>
      {hasPhone ? (
        <>
          <p className="small" style={{ margin: '0 0 8px' }}>
            Opens your chat with <b>{phone}</b> with the quote typed in, ready to send.
          </p>
          <div className="row">
            <a className="btn primary" href={whatsAppAppLink('whatsapp', text, phone, android)} target="_blank" rel="noreferrer">
              Open chat in WhatsApp
            </a>
            <a className="btn primary" href={whatsAppAppLink('business', text, phone, android)} target="_blank" rel="noreferrer">
              Open chat in WhatsApp Business
            </a>
          </div>
          {!android && (
            <p className="tiny muted" style={{ margin: '6px 0 0' }}>
              On iPhone and computers, the phone decides which WhatsApp opens. Choosing between the two works on Android.
            </p>
          )}
        </>
      ) : (
        <div className="row">
          <a className="btn primary" href={whatsAppLink(text)} target="_blank" rel="noreferrer">
            WhatsApp text
          </a>
          <span className="tiny muted">Add the client’s phone number to open their chat directly.</span>
        </div>
      )}
      <h3 style={{ margin: '14px 0 6px' }}>PDF</h3>
      <div className="row">
        <button className="btn" onClick={sharePdf} disabled={busy}>
          Share PDF…
        </button>
        <button className="btn" onClick={download} disabled={busy}>
          Download PDF
        </button>
        <button className="btn ghost" onClick={copy}>
          Copy text
        </button>
      </div>
      <p className="tiny muted" style={{ margin: '6px 0 0' }}>
        “Share PDF” lets you pick WhatsApp or WhatsApp Business, then the client’s chat. Apps can’t attach a file straight into a chat on their own.
      </p>
    </div>
  );
}

export function QuotePaper({ view: v }: { view: QuoteView }) {
  return (
    <article className="paper">
      <img className="logo" src={`${import.meta.env.BASE_URL}brand/logo-square.png`} alt="Ekkam" />
      <div className="q-title">QUOTATION</div>
      <div className="meta">
        <div>
          <div>
            <span className="k">Quote no. </span>
            {v.number}
          </div>
          {v.date && (
            <div>
              <span className="k">Date </span>
              {v.date}
            </div>
          )}
          <div>
            <span className="k">Prepared by </span>
            {v.preparedBy}
          </div>
        </div>
        <div>
          {v.client.map((c) => (
            <div key={c.label}>
              <span className="k">{c.label} </span>
              {c.value}
            </div>
          ))}
        </div>
      </div>
      {v.hampers.map((h, hi) => (
        <div key={hi} className="hamper">
          {h.title && <h3 className="hamper-title">{h.title}</h3>}
          {h.sections.map((s) => (
            <div className="sec" key={s.key}>
              <div className="qrow head">
                <h4>{s.title}</h4>
                {v.columns.qty && <span>Qty</span>}
                {v.columns.rate && <span>Rate</span>}
                {v.columns.amount && <span>Amount</span>}
              </div>
              {s.rows.map((r, i) => (
                <div className={`qrow cols-${+v.columns.qty}${+v.columns.rate}${+v.columns.amount}`} key={i}>
                  <span className="label">{r.label}</span>
                  {v.columns.qty && <span className="num">{r.qty ?? ''}</span>}
                  {v.columns.rate && <span className="num">{r.rate ?? ''}</span>}
                  {v.columns.amount && <span className="num">{r.amount ?? ''}</span>}
                </div>
              ))}
            </div>
          ))}
          {h.totals.length > 0 && (
            <div className="hamper-totals">
              {h.totals.map((t) => (
                <div key={t.label}>
                  <span>{t.label}</span>
                  <span className="num">{t.value}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
      <div className="totals">
        {v.totals.map((t) => (
          <div className="r" key={t.label}>
            <span>{t.label}</span>
            <span className="num">{t.value}</span>
          </div>
        ))}
      </div>
      {v.footer && <div className="foot">{v.footer}</div>}
    </article>
  );
}
