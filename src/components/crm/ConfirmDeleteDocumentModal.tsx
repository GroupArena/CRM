import { useState } from 'react';
import { AlertTriangle, Trash2 } from 'lucide-react';
import { Modal } from '../ui/Modal';

interface ConfirmDeleteDocumentModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void>;
  kind: 'quote' | 'invoice';
  documentNumber: string;
  clientLabel: string;
  amountLabel: string;
  warningDetails?: string[];
}

export function ConfirmDeleteDocumentModal({
  open,
  onClose,
  onConfirm,
  kind,
  documentNumber,
  clientLabel,
  amountLabel,
  warningDetails = [],
}: ConfirmDeleteDocumentModalProps) {
  const [deleting, setDeleting] = useState(false);

  const isInvoice = kind === 'invoice';
  const title = isInvoice ? 'Supprimer cette facture ?' : 'Supprimer ce devis ?';

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!deleting) onClose();
      }}
      title={title}
      subtitle={`${documentNumber} · ${clientLabel} · ${amountLabel}`}
      maxWidthClass="max-w-md"
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-red-200 bg-red-50 p-3 flex items-start gap-2.5 text-xs text-red-900">
          <AlertTriangle className="h-4 w-4 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <p className="font-semibold">
              Cette action est irréversible et réservée aux Super Admins.
            </p>
            <p>
              {isInvoice
                ? 'La facture ainsi que toutes ses lignes associées seront définitivement supprimées.'
                : 'Le devis ainsi que toutes ses lignes associées seront définitivement supprimés.'}
            </p>
          </div>
        </div>

        {warningDetails.length > 0 && (
          <ul className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 list-disc pl-6">
            {warningDetails.map((detail) => (
              <li key={detail}>{detail}</li>
            ))}
          </ul>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
          <button
            type="button"
            disabled={deleting}
            onClick={onClose}
            className="h-9 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={async () => {
              setDeleting(true);
              try {
                await onConfirm();
                onClose();
              } finally {
                setDeleting(false);
              }
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
          >
            <Trash2 className="h-4 w-4" />
            {deleting ? 'Suppression...' : 'Confirmer la suppression'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
