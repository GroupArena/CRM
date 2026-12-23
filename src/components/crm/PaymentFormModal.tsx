import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import { useCrm } from '../../context/CrmContext';
import { useAuth } from '../../hooks/useAuth';
import { PAYMENT_METHODS, type Invoice, type Payment, type PaymentMethod } from '../../types';
import {
  canEditPayments,
  PAYMENT_UPDATE_DENIED_MESSAGE,
  validatePaymentMutationInput,
} from '../../utils/billingLogic';
import { formatCurrency } from '../../utils/crmLogic';

interface PaymentFormModalProps {
  open: boolean;
  onClose: () => void;
  invoice?: Invoice | null;
  initialPayment?: Payment | null;
}

export function PaymentFormModal({
  open,
  onClose,
  invoice,
  initialPayment,
}: PaymentFormModalProps) {
  const { scopedInvoices, invoices, recordPayment, updatePayment } = useCrm();
  const { user } = useAuth();

  const isEditMode = Boolean(initialPayment);
  const canEdit = canEditPayments(user);

  const unpaidInvoices = scopedInvoices.filter(
    (i) => i.status !== 'Payée' && i.status !== 'Annulée'
  );

  const [invoiceId, setInvoiceId] = useState(
    initialPayment?.invoiceId ?? invoice?.id ?? ''
  );
  const [amount, setAmount] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Virement');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const activeInvoice = isEditMode
    ? invoices.find((i) => i.id === initialPayment?.invoiceId) ?? invoice ?? null
    : invoice || scopedInvoices.find((i) => i.id === invoiceId) || unpaidInvoices[0];

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (initialPayment) {
      setInvoiceId(initialPayment.invoiceId);
      setAmount(String(initialPayment.amount));
      setPaymentDate((initialPayment.paymentDate || '').slice(0, 10));
      setPaymentMethod(initialPayment.paymentMethod);
      setReference(initialPayment.reference ?? '');
      setNotes(initialPayment.notes ?? '');
      return;
    }
    const target = invoice || unpaidInvoices[0];
    setInvoiceId(target?.id ?? '');
    setAmount(target ? String(target.remainingAmount) : '');
    setPaymentDate(new Date().toISOString().slice(0, 10));
    setPaymentMethod('Virement');
    setReference('');
    setNotes('');
  }, [open, invoice, initialPayment]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isEditMode && !canEdit) {
      setErrorMsg(PAYMENT_UPDATE_DENIED_MESSAGE);
      return;
    }
    if (!activeInvoice) {
      setErrorMsg('Veuillez sélectionner une facture.');
      return;
    }
    const numAmount = initialPayment ? initialPayment.amount : Number(amount);
    const validationError = validatePaymentMutationInput({
      amount: numAmount,
      paymentDate,
      paymentMethod,
      reference,
      notes,
    });
    if (validationError) {
      setErrorMsg(validationError);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      if (initialPayment) {
        await updatePayment(initialPayment.id, {
          paymentDate,
          paymentMethod,
          reference,
          notes,
        });
      } else {
        await recordPayment({
          invoiceId: activeInvoice.id,
          amount: numAmount,
          paymentDate,
          paymentMethod,
          reference,
          notes,
        });
      }
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors du paiement.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={isEditMode ? 'Modifier le paiement' : 'Enregistrer un paiement'}
      subtitle={
        activeInvoice
          ? isEditMode
            ? `Facture ${activeInvoice.invoiceNumber} · Total : ${formatCurrency(
                activeInvoice.total,
                activeInvoice.currency
              )} (Modification réservée aux Super Admins)`
            : `Facture ${activeInvoice.invoiceNumber} · Reste à payer : ${formatCurrency(
                activeInvoice.remainingAmount,
                activeInvoice.currency
              )}`
          : 'Sélectionnez une facture à régler.'
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        {isEditMode && !canEdit && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            {PAYMENT_UPDATE_DENIED_MESSAGE}
          </div>
        )}

        {errorMsg && (
          <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMsg}
          </div>
        )}

        {!isEditMode && !invoice && (
          <div>
            <label htmlFor="pay-invoice" className="block text-xs font-medium text-slate-700 mb-1">
              Facture concernée *
            </label>
            <select
              id="pay-invoice"
              value={invoiceId}
              onChange={(e) => {
                const iid = e.target.value;
                setInvoiceId(iid);
                const found = scopedInvoices.find((i) => i.id === iid);
                if (found) setAmount(String(found.remainingAmount));
              }}
              className="w-full h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm"
            >
              {unpaidInvoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoiceNumber} — Reste {formatCurrency(i.remainingAmount, i.currency)}
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="pay-amount" className="block text-xs font-medium text-slate-700 mb-1">
              Montant encaissé ({activeInvoice?.currency || 'MGA'}) *
            </label>
            <input
              id="pay-amount"
              type="number"
              min="0.01"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={isEditMode}
              readOnly={isEditMode}
              aria-describedby={isEditMode ? 'pay-amount-locked-hint' : undefined}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm font-sans tabular-nums disabled:bg-slate-100 disabled:text-slate-500 disabled:cursor-not-allowed"
              required
            />
            {isEditMode && (
              <p id="pay-amount-locked-hint" className="mt-1 text-[11px] text-slate-500">
                La modification du montant se fait uniquement dans la facture.
              </p>
            )}
          </div>
          <div>
            <label htmlFor="pay-date" className="block text-xs font-medium text-slate-700 mb-1">
              Date de paiement *
            </label>
            <input
              id="pay-date"
              type="date"
              value={paymentDate}
              onChange={(e) => setPaymentDate(e.target.value)}
              disabled={isEditMode && !canEdit}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm disabled:bg-slate-50"
              required
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="pay-method" className="block text-xs font-medium text-slate-700 mb-1">
              Mode de paiement
            </label>
            <select
              id="pay-method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              disabled={isEditMode && !canEdit}
              className="w-full h-9 rounded-lg border border-slate-200 bg-white px-3 text-sm disabled:bg-slate-50"
            >
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 mb-1">
              Référence transaction
            </label>
            <input
              id="pay-ref"
              type="text"
              maxLength={120}
              value={reference}
              onChange={(e) => setReference(e.target.value)}
              disabled={isEditMode && !canEdit}
              placeholder="VIR-2026-..."
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm font-sans tabular-nums disabled:bg-slate-50"
            />
          </div>
        </div>

        <div>
          <label htmlFor="pay-notes" className="block text-xs font-medium text-slate-700 mb-1">
            Notes
          </label>
          <textarea
            id="pay-notes"
            rows={2}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            disabled={isEditMode && !canEdit}
            className="w-full rounded-lg border border-slate-200 p-2.5 text-sm disabled:bg-slate-50"
          />
        </div>

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Annuler
          </button>
          <button
            type="submit"
            disabled={submitting || !activeInvoice || (isEditMode && !canEdit)}
            className="h-9 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {submitting
              ? 'Validation...'
              : isEditMode
                ? 'Enregistrer les modifications'
                : 'Enregistrer le paiement'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
