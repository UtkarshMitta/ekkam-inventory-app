import { useMemo, useState } from 'react';
import { buildQuoteView, quoteToWhatsApp, whatsAppLink, type QuoteView } from '../lib/quoteView';
import type { AppSettings, Quote } from '../lib/types';
import { useToast } from '../ui/ui';

export function quoteViewFor(q: Quote, s: AppSettings): QuoteView {
  return buildQuoteView(q, {
    number: q.number,
    createdAt: new Date(q.createdAt),
    preparedBy: q.createdByName,
    footer: s.quoteFooter,
    companyLine: s.companyLine,
  });
}

/** The client-facing quote, with PDF and WhatsApp sharing. */
export function QuoteScreen(props: {
  quote: Quote;
  appSettings: AppSettings;
  onBack: () => void;
  backLabel: string;
  onEdit?: () => void;
  onDuplicate?: () => void;
}) {
  const v = useMemo(() => quoteViewFor(props.quote, props.appSettings), [props.quote, props.appSettings]);
  return (
    <>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn ghost" onClick={props.onBack}>
          ← {props.backLabel}
        </button>
        <span className="spacer" />
        {props.onDuplicate && (
          <button className="btn small" onClick={props.onDuplicate}>
            Duplicate & edit
          </button>
        )}
        {props.onEdit && (
          <button className="btn small" onClick={props.onEdit}>
            Edit
          </button>
        )}
      </div>
      <ShareBar view={v} phone={props.quote.client.phone} />
      <QuotePaper view={v} />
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

  return (
    <div className="card" style={{ padding: 12 }}>
      <div className="row">
        <a className="btn primary" href={whatsAppLink(text, phone)} target="_blank" rel="noreferrer">
          WhatsApp text
        </a>
        <button className="btn" onClick={sharePdf} disabled={busy}>
          Share PDF
        </button>
        <button className="btn" onClick={download} disabled={busy}>
          Download PDF
        </button>
        <button className="btn ghost" onClick={copy}>
          Copy text
        </button>
      </div>
      {!phone && <p className="tiny muted" style={{ margin: '8px 0 0' }}>No phone number: WhatsApp will ask who to send it to.</p>}
    </div>
  );
}

export function QuotePaper({ view: v }: { view: QuoteView }) {
  return (
    <article className="paper">
      <img className="logo" src={`${import.meta.env.BASE_URL}brand/logo-square.png`} alt="Ekkam" />
      {v.companyLine && <div className="company">{v.companyLine}</div>}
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
      {v.sections.map((s) => (
        <div className="sec" key={s.key}>
          <h4>{s.title}</h4>
          {s.rows.map((r, i) => (
            <div className="r" key={i}>
              <span>
                {r.label}
                {r.qty && <span className="muted"> × {r.qty}</span>}
              </span>
              {r.amount && <span className="num">{r.amount}</span>}
            </div>
          ))}
        </div>
      ))}
      {v.totals.length > 0 && (
        <div className="totals">
          {v.totals.map((t) => (
            <div className="r" key={t.label}>
              <span>{t.label}</span>
              <span className="num">{t.value}</span>
            </div>
          ))}
        </div>
      )}
      {v.footer && <div className="foot">{v.footer}</div>}
    </article>
  );
}
