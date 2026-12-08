import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRightCircle,
  CheckCircle2,
  Download,
  FileText,
  Printer,
  Trash2,
  XCircle,
} from 'lucide-react';
import { Modal } from '../ui/Modal';
import { QuoteStatusBadge } from '../ui/StatusBadge';
import { A4DocumentSheet, type A4DocumentSheetHandle } from './A4DocumentSheet';
import { useCrm } from '../../context/CrmContext';
import { useAuth } from '../../hooks/useAuth';
import type { Quote } from '../../types';
import { canDeleteQuotes } from '../../utils/billingLogic';
import { exportQuotePdf } from '../../utils/pdfExport';

interface QuoteDocumentModalProps {
  open: boolean;
  onClose: () => void;
  quote: Quote | null;
  onRequestDelete?: (quote: Quote) => void;
}

export function QuoteDocumentModal({
  open,
  onClose,
  quote,
  onRequestDelete,
}: QuoteDocumentModalProps) {
  const {
    entities,
    invoices,
    quoteItems,
    legalSettings,
    companies,
    contacts,
    updateQuoteStatus,
    convertQuoteToInvoice,
    addToast,
  } = useCrm();
  const { canWriteCrm, user } = useAuth();
  const canDeleteQuote = canDeleteQuotes(user);
  const [busyAction, setBusyAction] = useState(false);
  const sheetRef = useRef<A4DocumentSheetHandle>(null);

  if (!quote) return null;

  const entity = entities.find((e) => e.id === quote.entityId);
  const legal = legalSettings.find((l) => l.entityId === quote.entityId);
  const company = companies.find((c) => c.id === quote.companyId);
  const contact = contacts.find((c) => c.id === quote.contactId);
  const items = quoteItems
    .filter((i) => i.quoteId === quote.id)
    .sort((a, b) => a.orderIndex - b.orderIndex);
  const linkedInvoice = quote.convertedInvoiceId
    ? invoices.find((inv) => inv.id === quote.convertedInvoiceId)
    : undefined;

  const canConvert =
    canWriteCrm &&
    (quote.status === 'Accepté' || quote.status === 'Envoyé') &&
    !linkedInvoice;

  const handleDownloadPdf = async () => {
    const filename = await exportQuotePdf(quote, items, { entity, legal, company, contact });
    addToast({ type: 'success', title: 'Devis PDF téléchargé', description: filename });
  };

  const handleConvert = async () => {
    setBusyAction(true);
    try {
      await convertQuoteToInvoice(quote.id);
      onClose();
    } catch {
      // Le toast d'erreur est déjà affiché dans convertQuoteToInvoice
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Aperçu devis ${quote.quoteNumber}`}
      subtitle={`Modèle officiel ${entity?.name ?? 'Arena Group'} · Format A4 Charte graphique`}
      maxWidthClass="max-w-5xl"
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <QuoteStatusBadge status={quote.status} />
            {linkedInvoice ? (
              <Link
                to={`/invoices?preview=${linkedInvoice.id}`}
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
              >
                <FileText className="h-3.5 w-3.5" />
                Facture {linkedInvoice.invoiceNumber}
              </Link>
            ) : quote.convertedInvoiceId ? (
              <span className="text-xs font-medium text-emerald-700">
                Déjà converti en facture
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canWriteCrm && quote.status === 'Envoyé' && (
              <>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => updateQuoteStatus(quote.id, 'Accepté')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Accepter
                </button>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={() => updateQuoteStatus(quote.id, 'Refusé')}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                >
                  <XCircle className="h-3.5 w-3.5" />
                  Refuser
                </button>
              </>
            )}

            {canConvert && (
              <button
                type="button"
                disabled={busyAction}
                onClick={handleConvert}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3 text-xs font-semibold text-blue-700 hover:bg-blue-100 disabled:opacity-50"
              >
                <ArrowRightCircle className="h-3.5 w-3.5" />
                {busyAction ? 'Conversion...' : 'Convertir en facture'}
              </button>
            )}

            {canDeleteQuote && onRequestDelete && (
              <button
                type="button"
                disabled={busyAction}
                onClick={() => onRequestDelete(quote)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Supprimer
              </button>
            )}

            <button
              type="button"
              onClick={() => sheetRef.current?.print()}
              title="Imprimer le devis au format A4"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-800 hover:bg-slate-100"
            >
              <Printer className="h-3.5 w-3.5 text-[#19283E]" />
              Imprimer
            </button>

            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#19283E] px-3 text-xs font-medium text-white hover:bg-[#223552]"
            >
              <Download className="h-3.5 w-3.5 text-[#C9A125]" />
              Télécharger PDF client
            </button>
          </div>
        </div>

        <A4DocumentSheet
          ref={sheetRef}
          kind="quote"
          testId="quote-model-preview"
          documentNumber={quote.quoteNumber}
          entityId={quote.entityId}
          issueDate={quote.issueDate}
          secondaryDate={quote.validUntil}
          currency={quote.currency}
          subtotal={quote.subtotal}
          total={quote.total}
          showEuroConversion={quote.showEuroConversion}
          euroExchangeRate={quote.euroExchangeRate}
          euroBankName={quote.euroBankName}
          euroRateDate={quote.euroRateDate}
          notes={quote.notes}
          items={items}
          entity={entity}
          legal={legal}
          company={company}
          contact={contact}
        />
      </div>
    </Modal>
  );
}
