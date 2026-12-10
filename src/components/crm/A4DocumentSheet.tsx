import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  FileText,
  Layers,
  Mail,
  Phone,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { BrandLogo } from '../ui/BrandLogo';
import type {
  Company,
  Contact,
  CrmEntity,
  DocumentLineType,
  InvoiceStatus,
  InvoiceType,
  LegalSetting,
} from '../../types';
import { getEntityInvoiceTheme } from '../../utils/branding';
import {
  computeEuroConversion,
  formatCompanyRecipientName,
  formatDocumentLineDisplayLabel,
  formatFiscalPairLines,
  formatInlineAddress,
  formatSignedDocumentAmount,
  getDocumentAmountInWordsPrefix,
  getDocumentClientFiscalDisplayLines,
  getInvoiceRubberStampSpec,
  getInvoiceRubberStampSubLabel,
  getInvoiceTotalsDisplaySpec,
  isDiscountLine,
  parseFormattedDescriptionLines,
  shouldRenderStampAndSignature,
  type FormattedDescriptionLine,
} from '../../utils/billingLogic';
import { formatCurrency, formatDateFr, sanitizeSafeImageSrc } from '../../utils/crmLogic';
import {
  clampPageNumber,
  computeA4PreviewScale,
  formatPageNumberLabel,
  getFooterRightTextHex,
  planA4Pages,
  type A4ItemSlice,
  type A4PagePlan,
  type A4PreviewViewMode,
} from '../../utils/documentPagination';
import { formatInvoiceAmountInWords } from '../../utils/numberToWordsFr';

// A4 standard dimensions at 96 DPI (210mm x 297mm)
export const A4_WIDTH_PX = 794;
export const A4_HEIGHT_PX = 1123;

// Usable content height between top banner (40px), bottom banner (48px), and body padding (16px + 6..10px)
// Fills rows right down above the bottom footer banner without clipping.
const PAGE_BODY_CAPACITY_PX = 1005;
const PAGE_SECTION_GAP_PX = 14;

export interface A4LineItem {
  id: string;
  lineType?: DocumentLineType;
  discountPercentage?: number;
  label: string;
  description?: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface A4DocumentData {
  kind: 'invoice' | 'quote';
  documentNumber: string;
  entityId: string;
  issueDate: string;
  secondaryDate: string;
  currency: string;
  subtotal: number;
  total: number;
  invoiceType?: InvoiceType;
  invoiceStatus?: InvoiceStatus;
  paymentDate?: string;
  depositPercentage?: number;
  deductedDepositAmount?: number;
  showEuroConversion?: boolean;
  euroExchangeRate?: number;
  euroBankName?: string;
  euroRateDate?: string;
  notes?: string;
  items: A4LineItem[];
  entity?: CrmEntity;
  legal?: LegalSetting;
  company?: Company;
  contact?: Contact;
  testId?: string;
}

function formatLongDateFr(dateStr?: string): string {
  if (!dateStr) return '—';
  const clean = dateStr.slice(0, 10);
  const parsed = new Date(`${clean}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return parsed.toLocaleDateString('fr-FR', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatSpacedNumber(val: number): string {
  return Math.round(val)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function renderFormattedDescLine(
  line: FormattedDescriptionLine,
  lineKey: string | number,
  measureAttr?: string
) {
  if (line.kind === 'blank') {
    return (
      <div
        key={lineKey}
        data-measure-line={measureAttr}
        className="h-1.5"
        aria-hidden="true"
      />
    );
  }
  if (line.kind === 'bullet') {
    return (
      <div
        key={lineKey}
        data-measure-line={measureAttr}
        className={`flex items-start gap-1.5 leading-snug ${
          line.indentLevel > 0 ? 'pl-3' : ''
        }`}
      >
        <span className="shrink-0 select-none">{line.bullet}</span>
        <span className="min-w-0 break-words">{line.content}</span>
      </div>
    );
  }
  return (
    <div
      key={lineKey}
      data-measure-line={measureAttr}
      className={`leading-snug break-words ${line.indentLevel > 0 ? 'pl-3' : ''}`}
    >
      {line.content}
    </div>
  );
}

export interface A4DocumentSheetHandle {
  print: () => void;
}

export const A4DocumentSheet = forwardRef<A4DocumentSheetHandle, A4DocumentData>(function A4DocumentSheet(
  {
    kind,
    documentNumber,
    entityId,
    issueDate,
    secondaryDate,
    currency,
    subtotal,
    total,
    invoiceType,
    invoiceStatus,
    paymentDate,
    depositPercentage,
    deductedDepositAmount,
    showEuroConversion,
    euroExchangeRate,
    euroBankName,
    euroRateDate,
    notes,
    items,
    entity,
    legal,
    company,
    contact,
    testId,
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const measureRootRef = useRef<HTMLDivElement | null>(null);
  const docHeaderMeasureRef = useRef<HTMLDivElement | null>(null);
  const contHeaderMeasureRef = useRef<HTMLDivElement | null>(null);
  const tableHeaderMeasureRef = useRef<HTMLTableSectionElement | null>(null);
  const totalsMeasureRef = useRef<HTMLDivElement | null>(null);
  const wordsMeasureRef = useRef<HTMLDivElement | null>(null);
  const bottomMeasureRef = useRef<HTMLDivElement | null>(null);

  const [containerWidth, setContainerWidth] = useState(A4_WIDTH_PX);
  const [viewMode, setViewMode] = useState<A4PreviewViewMode>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [zoomOverride, setZoomOverride] = useState<'fit' | number>('fit');
  const [isPrinting, setIsPrinting] = useState(false);

  const fallbackPlan = useMemo<A4PagePlan[]>(
    () => [
      {
        pageNumber: 1,
        isFirstPage: true,
        isLastPage: true,
        showDocumentHeader: true,
        showContinuationHeader: false,
        showTableHeader: items.length > 0,
        itemSlices: items.map((_, idx) => ({
          itemIndex: idx,
          showMainRow: true,
          descStart: 0,
        })),
        showTotals: true,
        showWordsAndNotes: true,
        showBottomConditions: true,
      },
    ],
    [items]
  );

  const [pages, setPages] = useState<A4PagePlan[]>(fallbackPlan);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateWidth = () => {
      const avail = Math.max(240, el.clientWidth - 40);
      if (avail > 0) {
        setContainerWidth(avail);
      }
    };
    updateWidth();
    const obs = new ResizeObserver(updateWidth);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const theme = getEntityInvoiceTheme(entityId, entity?.color);
  const footerRightTextHex = getFooterRightTextHex(theme.secondaryRgb);
  const senderFiscalLines = formatFiscalPairLines(legal);
  const clientFiscalLines = getDocumentClientFiscalDisplayLines(company, contact);
  const clientAddressLine = formatInlineAddress(company?.address, company?.city, company?.country);

  const {
    docTitle,
    isDeposit,
    isBalance,
    depositRowLabel,
    netLabel,
  } = getInvoiceTotalsDisplaySpec({
    kind,
    invoiceType,
    subtotal,
    depositPercentage,
    deductedDepositAmount,
  });
  const rubberStamp = getInvoiceRubberStampSpec(kind, invoiceStatus);
  const rubberStampSubLabel = getInvoiceRubberStampSubLabel({
    kind,
    invoiceStatus,
    paymentDate,
    dueDate: secondaryDate,
  });

  const currencyLabel = currency === 'MGA' ? 'Ariary' : currency;
  const totalWords = formatInvoiceAmountInWords(total, currency);
  const euroCalc = showEuroConversion ? computeEuroConversion(total, euroExchangeRate) : null;
  const euroWords = euroCalc ? formatInvoiceAmountInWords(euroCalc.euroAmount, 'EUR') : '';

  const paymentTermsLines = (legal?.paymentTerms || '')
    .split('\n')
    .map((l) => l.trim().replace(/^[•-]\s*/, ''))
    .filter(Boolean);

  const parsedDescByIndex = useMemo(
    () => items.map((item) => parseFormattedDescriptionLines(item.description)),
    [items]
  );

  const recomputePagination = useCallback(() => {
    const measureRoot = measureRootRef.current;
    const docHeaderEl = docHeaderMeasureRef.current;
    const contHeaderEl = contHeaderMeasureRef.current;
    const tableHeaderEl = tableHeaderMeasureRef.current;
    const totalsEl = totalsMeasureRef.current;
    const wordsEl = wordsMeasureRef.current;
    const bottomEl = bottomMeasureRef.current;

    if (
      !measureRoot ||
      !docHeaderEl ||
      !contHeaderEl ||
      !tableHeaderEl ||
      !totalsEl ||
      !wordsEl ||
      !bottomEl
    ) {
      return;
    }

    const rowEls = Array.from(
      measureRoot.querySelectorAll<HTMLTableRowElement>('tr[data-measure-row]')
    );
    const itemHeights: number[] = [];
    const itemBaseHeights: number[] = [];
    const descLineHeightsByItem: number[][] = [];

    for (let idx = 0; idx < items.length; idx += 1) {
      const rowEl = rowEls.find((r) => Number(r.dataset.measureRow) === idx);
      const totalRowH = rowEl ? Math.ceil(rowEl.getBoundingClientRect().height) : 42;
      itemHeights.push(totalRowH);

      const lineEls = rowEl
        ? Array.from(rowEl.querySelectorAll<HTMLElement>('[data-measure-line]'))
        : [];
      let lineHeights: number[] = [];
      let baseRowH = totalRowH;

      if (lineEls.length > 0) {
        const firstRect = lineEls[0].getBoundingClientRect();
        const lastRect = lineEls[lineEls.length - 1].getBoundingClientRect();
        lineHeights = lineEls.map((el, k) => {
          const rect = el.getBoundingClientRect();
          if (k === 0) {
            return Math.max(4, rect.height);
          }
          const prevBottom = lineEls[k - 1].getBoundingClientRect().bottom;
          return Math.max(4, rect.bottom - prevBottom);
        });
        const exactLinesSpan = Math.max(0, lastRect.bottom - firstRect.top);
        baseRowH = Math.max(24, Math.ceil(totalRowH - exactLinesSpan));
      }

      descLineHeightsByItem.push(lineHeights);
      itemBaseHeights.push(baseRowH);
    }

    const nextPlan = planA4Pages({
      firstPageBodyHeight: PAGE_BODY_CAPACITY_PX,
      contPageBodyHeight: PAGE_BODY_CAPACITY_PX,
      documentHeaderHeight: Math.ceil(docHeaderEl.getBoundingClientRect().height),
      continuationHeaderHeight: Math.ceil(contHeaderEl.getBoundingClientRect().height),
      tableHeaderHeight: Math.ceil(tableHeaderEl.getBoundingClientRect().height) + 1,
      itemHeights,
      itemBaseHeights,
      descLineHeightsByItem,
      totalsHeight: Math.ceil(totalsEl.getBoundingClientRect().height),
      wordsHeight: Math.ceil(wordsEl.getBoundingClientRect().height),
      bottomConditionsHeight: Math.ceil(bottomEl.getBoundingClientRect().height),
      sectionGap: PAGE_SECTION_GAP_PX,
    });

    setPages(nextPlan);
  }, [items]);

  useLayoutEffect(() => {
    recomputePagination();
  }, [
    recomputePagination,
    kind,
    documentNumber,
    entityId,
    issueDate,
    secondaryDate,
    currency,
    subtotal,
    total,
    invoiceType,
    invoiceStatus,
    paymentDate,
    depositPercentage,
    deductedDepositAmount,
    showEuroConversion,
    euroExchangeRate,
    euroBankName,
    euroRateDate,
    notes,
    entity,
    legal,
    company,
    contact,
  ]);

  useEffect(() => {
    const measureRoot = measureRootRef.current;
    if (!measureRoot || typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(() => {
      recomputePagination();
    });
    obs.observe(measureRoot);

    let cancelled = false;
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!cancelled) recomputePagination();
      });
    }

    return () => {
      cancelled = true;
      obs.disconnect();
    };
  }, [recomputePagination]);

  const totalPages = pages.length;
  const activePage = clampPageNumber(currentPage, totalPages);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  const scale = computeA4PreviewScale(
    containerWidth,
    A4_WIDTH_PX,
    viewMode,
    totalPages,
    zoomOverride
  );
  const scaledW = Math.round(A4_WIDTH_PX * scale);
  const scaledH = Math.round(A4_HEIGHT_PX * scale);

  const goToPage = (targetPage: number) => {
    const next = clampPageNumber(targetPage, totalPages);
    setCurrentPage(next);
    if (viewMode === 'all') {
      requestAnimationFrame(() => {
        pageRefs.current[next]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
  };

  const handleZoomStep = (delta: number) => {
    const base = typeof zoomOverride === 'number' ? zoomOverride : scale;
    const snapped = Math.round((base + delta) * 20) / 20;
    setZoomOverride(Math.max(0.4, Math.min(1.25, snapped)));
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onAfterPrint = () => setIsPrinting(false);
    window.addEventListener('afterprint', onAfterPrint);
    return () => {
      window.removeEventListener('afterprint', onAfterPrint);
    };
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      print: () => {
        if (typeof window === 'undefined') return;
        recomputePagination();
        flushSync(() => {
          setIsPrinting(true);
        });
        const launchPrint = () => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              window.print();
            });
          });
        };
        if (typeof document !== 'undefined' && document.fonts?.ready) {
          document.fonts.ready.then(launchPrint).catch(launchPrint);
        } else {
          launchPrint();
        }
      },
    }),
    [recomputePagination]
  );

  const visiblePages =
    viewMode === 'single'
      ? pages.filter((p) => p.pageNumber === activePage)
      : pages;

  const renderTopBanner = () => (
    <div className="relative h-10 w-full shrink-0 overflow-hidden">
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: theme.softTintHex,
          clipPath: 'polygon(48% 0, 100% 0, 100% 100%, 44% 100%)',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: theme.secondaryHex,
          clipPath: 'polygon(52% 0, 56% 0, 52% 100%, 48% 100%)',
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          backgroundColor: theme.primaryHex,
          clipPath: 'polygon(0 0, 54% 0, 50% 100%, 0 100%)',
        }}
      />
    </div>
  );

  const renderDocumentHeader = () => (
    <div className="space-y-4">
      {/* Logo entité + Titre document */}
      <div className="flex items-start justify-between gap-4">
        <div className="h-14 w-52 flex items-center justify-start">
          <BrandLogo
            entityId={entityId}
            variant="light"
            alt={entity?.name ?? 'Logo entité'}
            customUrl={entity?.logoUrl?.trim() || undefined}
            className="h-full w-auto max-w-full object-contain object-left"
          />
        </div>
        <div className="text-right pt-2">
          <h2 className="font-display text-3xl font-extrabold tracking-tight text-slate-900">
            {docTitle}
          </h2>
        </div>
      </div>

      {/* DE: Bloc émetteur + Tampon officiel Payé / En retard (factures uniquement) */}
      <div className="flex items-center justify-between gap-6">
        <div className="text-[12px] leading-relaxed text-slate-800 space-y-0.5 min-w-0 flex-1 max-w-[470px]">
          <p className="font-bold text-slate-900 uppercase">DE:</p>
          <p className="font-bold text-slate-900 uppercase">
            {legal?.legalName || entity?.name || 'ARENA GROUP'}
          </p>
          {legal?.address && <p>{legal.address}</p>}
          {senderFiscalLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>

        {rubberStamp && (
          <div className="shrink-0 pr-3 flex items-center justify-end" aria-label={`Tampon ${rubberStamp.label}`}>
            <div
              style={{ transform: 'rotate(-11deg)' }}
              className="inline-flex flex-col items-center select-none pointer-events-none"
            >
              <div
                data-testid={`invoice-rubber-stamp-${rubberStamp.variant}`}
                style={{
                  borderColor: rubberStamp.hex,
                  backgroundColor:
                    rubberStamp.variant === 'paid'
                      ? 'rgba(29, 78, 216, 0.045)'
                      : 'rgba(220, 38, 38, 0.045)',
                }}
                className="inline-flex items-center justify-center rounded-[10px] border-[3.5px] p-[3px] opacity-85"
              >
                <div
                  style={{
                    borderColor: rubberStamp.hex,
                    color: rubberStamp.hex,
                  }}
                  className={`rounded-[6px] border-[1.25px] flex items-center justify-center ${
                    rubberStamp.variant === 'paid' ? 'px-5 py-2' : 'px-4 py-2'
                  }`}
                >
                  <span
                    className={`font-display font-extrabold uppercase whitespace-nowrap leading-none ${
                      rubberStamp.variant === 'paid'
                        ? 'text-[26px] tracking-[0.18em] pl-[0.18em]'
                        : 'text-[20px] tracking-[0.12em] pl-[0.12em]'
                    }`}
                  >
                    {rubberStamp.label}
                  </span>
                </div>
              </div>
              {rubberStampSubLabel && (
                <span
                  data-testid={`invoice-rubber-stamp-sublabel-${rubberStamp.variant}`}
                  style={{
                    color: rubberStamp.hex,
                    fontFamily: '"Courier New", Courier, "Liberation Mono", ui-monospace, monospace',
                  }}
                  className="mt-1.5 font-bold uppercase whitespace-nowrap leading-none text-[11px] tracking-[0.14em] opacity-85"
                >
                  {rubberStampSubLabel}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bloc Client + Métadonnées document */}
      <div className="grid grid-cols-12 gap-6 items-start">
        <div className="col-span-7 text-[12px] leading-relaxed text-slate-800 space-y-0.5">
          <p className="font-bold text-slate-900 uppercase">
            {kind === 'quote' ? 'DESTINATAIRE:' : 'FACTURÉ À:'}
          </p>
          <p className="font-bold text-slate-900">
            {formatCompanyRecipientName(company) || contact?.fullName || 'Client'}
          </p>
          {Boolean(formatCompanyRecipientName(company)) && contact?.fullName && (
            <p className="text-slate-600">À l&apos;attention de : {contact.fullName}</p>
          )}
          {clientAddressLine && <p>{clientAddressLine}</p>}
          {clientFiscalLines.map((line) => (
            <p key={line}>{line}</p>
          ))}
          <p>Téléphone : {company?.phone || contact?.phone || ''}</p>
          <p>Mail : {company?.email || contact?.email || ''}</p>
        </div>

        <div className="col-span-5 text-[12px] space-y-2 pt-1">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">
              {kind === 'quote' ? 'Devis No :' : 'Facture No :'}
            </span>
            <span className="font-bold font-sans tabular-nums text-slate-900">
              {documentNumber}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">Date d&apos;émission :</span>
            <span className="font-bold font-sans tabular-nums text-slate-900">
              {formatDateFr(issueDate)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-600">
              {kind === 'quote' ? "Valable jusqu'au :" : 'Date limite de payement :'}
            </span>
            <span className="font-bold font-sans tabular-nums text-slate-900">
              {formatDateFr(secondaryDate)}
            </span>
          </div>
        </div>
      </div>
    </div>
  );

  const renderContinuationHeader = () => (
    <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-2 text-[11px]">
      <div className="font-display font-bold text-slate-800">
        {docTitle} <span className="font-sans font-semibold text-slate-500">· N° {documentNumber}</span>
      </div>
      <div className="text-slate-500 truncate max-w-[340px]">
        {formatCompanyRecipientName(company) || contact?.fullName || 'Client'}
      </div>
    </div>
  );

  const renderTableHeadRow = () => (
    <tr style={{ backgroundColor: theme.tableHeaderHex }} className="text-white">
      <th className="py-3 px-2 text-center font-bold w-20">QUANTITÉ</th>
      <th className="py-3 px-2.5 text-center font-bold">DESCRIPTIONS</th>
      <th className="py-3 px-2 text-center font-bold w-28 whitespace-nowrap">
        PRIX UNITAIRE
        <div className="font-semibold text-[11px]">({currencyLabel})</div>
      </th>
      <th className="py-3 px-2 text-center font-bold w-28 whitespace-nowrap">
        MONTANT
        <div className="font-semibold text-[11px]">({currencyLabel})</div>
      </th>
    </tr>
  );

  const renderItemSliceRow = (slice: A4ItemSlice, keyPrefix: string, isMeasuring = false) => {
    const item = items[slice.itemIndex];
    if (!item) return null;
    const isDiscount = isDiscountLine(item);
    const displayLabel = formatDocumentLineDisplayLabel(item);
    const allDescLines = parsedDescByIndex[slice.itemIndex] ?? [];
    const visibleDescLines =
      slice.descEnd !== undefined
        ? allDescLines.slice(slice.descStart, slice.descEnd)
        : allDescLines.slice(slice.descStart);

    return (
      <tr
        key={`${keyPrefix}-${slice.itemIndex}-${slice.descStart}`}
        data-measure-row={isMeasuring ? slice.itemIndex : undefined}
        className={isDiscount ? 'bg-amber-50/40' : undefined}
      >
        <td className="py-2.5 px-2 text-center font-sans tabular-nums text-slate-800 whitespace-nowrap align-top">
          {slice.showMainRow ? item.quantity : ''}
        </td>
        <td className="py-2.5 px-2.5 text-slate-900 align-top">
          {slice.showMainRow ? (
            <div className={`font-medium ${isDiscount ? 'text-[#AD7300]' : ''}`}>
              {displayLabel}
            </div>
          ) : (
            <div className="text-[10.5px] font-medium text-slate-400 italic mb-0.5">
              {displayLabel} (suite)
            </div>
          )}
          {visibleDescLines.length > 0 && (
            <div className={`text-[11px] text-slate-500 space-y-0.5 ${slice.showMainRow ? 'mt-1' : ''}`}>
              {visibleDescLines.map((line, relIdx) =>
                renderFormattedDescLine(
                  line,
                  relIdx,
                  isMeasuring ? `${slice.itemIndex}-${slice.descStart + relIdx}` : undefined
                )
              )}
            </div>
          )}
        </td>
        <td
          className={`py-2.5 px-2 text-right font-sans tabular-nums whitespace-nowrap align-top ${
            isDiscount ? 'text-emerald-700 font-medium' : 'text-slate-800'
          }`}
        >
          {slice.showMainRow
            ? formatSignedDocumentAmount(item.unitPrice, {
                negative: isDiscount,
                includeZeroSign: isDiscount,
              })
            : ''}
        </td>
        <td
          className={`py-2.5 px-2 text-right font-sans tabular-nums whitespace-nowrap align-top ${
            isDiscount ? 'text-emerald-700 font-semibold' : 'text-slate-900'
          }`}
        >
          {slice.showMainRow
            ? formatSignedDocumentAmount(item.lineTotal, {
                negative: isDiscount,
                includeZeroSign: isDiscount,
              })
            : ''}
        </td>
      </tr>
    );
  };

  const renderTotalsBlock = () => (
    <div className="flex flex-col items-end space-y-1 text-[12px]">
      {isDeposit && (
        <>
          <div className="flex items-center gap-6 text-slate-600">
            <span>TOTAL PRESTATION (100%)</span>
            <span className="w-28 px-2 text-right font-sans tabular-nums whitespace-nowrap">
              {formatSpacedNumber(subtotal)}
            </span>
          </div>
          <div className="flex items-center gap-6 text-[#AD7300] font-medium">
            <span>{depositRowLabel}</span>
            <span className="w-28 px-2 text-right font-sans tabular-nums whitespace-nowrap">
              {formatSpacedNumber(total)}
            </span>
          </div>
        </>
      )}
      {isBalance && (
        <>
          <div className="flex items-center gap-6 text-slate-600">
            <span>TOTAL PRESTATION (100%)</span>
            <span className="w-28 px-2 text-right font-sans tabular-nums whitespace-nowrap">
              {formatSpacedNumber(subtotal)}
            </span>
          </div>
          <div className="flex items-center gap-6 text-emerald-700 font-medium">
            <span>{depositRowLabel}</span>
            <span className="w-28 px-2 text-right font-sans tabular-nums whitespace-nowrap">
              {formatSignedDocumentAmount(deductedDepositAmount ?? 0, {
                negative: true,
                includeZeroSign: true,
              })}
            </span>
          </div>
        </>
      )}
      <div className="flex items-center gap-6 text-sm font-bold text-slate-900 pt-1">
        <span className="font-display">{netLabel}</span>
        <span className="w-28 px-2 text-right font-display tabular-nums whitespace-nowrap">
          {formatSpacedNumber(total)}
        </span>
      </div>
      <span className="text-[11px] text-slate-500 px-2">TVA non applicable</span>
    </div>
  );

  const renderWordsBlock = () => (
    <div className="pt-1 space-y-2 text-[12px] text-slate-900 leading-relaxed">
      <p>
        {getDocumentAmountInWordsPrefix(kind)}
        <strong>{formatCurrency(total, currency)}</strong> ({totalWords})
        {euroCalc ? (
          <>
            {' '}
            soit <strong>{euroCalc.formattedEuro}*</strong> ({euroWords}) si payement effectué par
            virement international.
          </>
        ) : (
          '.'
        )}
      </p>
      {euroCalc && (
        <p className="text-[11px] text-slate-600">
          * Cours d&apos;achat de la Banque {euroBankName?.trim() || 'indiquée'} du{' '}
          {formatLongDateFr(euroRateDate || issueDate)}, 1€ ={' '}
          {formatSpacedNumber(euroCalc.exchangeRate)}Ar
        </p>
      )}
      {notes && notes.trim() && (
        <p className="text-[11px] text-slate-600 pt-1">
          <span className="font-semibold text-slate-800">Notes :</span> {notes}
        </p>
      )}
    </div>
  );

  const renderBottomConditionsBlock = () => (
    <div className="grid grid-cols-12 gap-6 pt-2 items-end">
      <div
        className={`${
          shouldRenderStampAndSignature(kind) ? 'col-span-7' : 'col-span-12'
        } text-[9.5px] text-slate-800 space-y-0.5 leading-snug`}
      >
        {kind === 'quote' ? (
          <>
            <p className="text-[10px] font-bold text-slate-900">Notes</p>
            <p>
              Merci de bien vouloir nous envoyer le Bon de Commande correspondant ou nous retourner
              la proforma signée avec la mention &quot;bon pour accord&quot; pour valider la
              commande
            </p>
          </>
        ) : (
          <>
            <p className="text-[10px] font-bold text-slate-900">
              Conditions et modalités de paiement:
            </p>
            {paymentTermsLines.map((line, i) => (
              <p key={i}>• {line}</p>
            ))}
            {(legal?.iban || legal?.bankName || legal?.bankAccountHolder) && (
              <div className="pt-0.5 space-y-0">
                <p className="font-semibold text-slate-900">• Coordonnées Bancaires:</p>
                {legal.bankAccountHolder && <p>Titulaire du compte: {legal.bankAccountHolder}</p>}
                {legal.bankName && <p>Banque: {legal.bankName}</p>}
                {legal.bankAddress && <p>Adresse: {legal.bankAddress}</p>}
                {legal.iban && <p className="font-sans tabular-nums">IBAN: {legal.iban}</p>}
                {legal.bic && <p className="font-sans tabular-nums">BIC: {legal.bic}</p>}
              </div>
            )}
            {(legal?.chequePayableTo?.trim() ||
              legal?.mvolaNumber?.trim() ||
              legal?.orangeMoneyNumber?.trim()) && (
              <div className="pt-0.5 space-y-0">
                <p className="font-semibold text-slate-900">• Chèque &amp; Mobile Money:</p>
                {legal.chequePayableTo?.trim() && (
                  <p>Chèque à l&apos;ordre de: {legal.chequePayableTo.trim()}</p>
                )}
                {legal.mvolaNumber?.trim() && (
                  <p className="font-sans tabular-nums">MVola : {legal.mvolaNumber.trim()}</p>
                )}
                {legal.orangeMoneyNumber?.trim() && (
                  <p className="font-sans tabular-nums">
                    Orange Money : {legal.orangeMoneyNumber.trim()}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {shouldRenderStampAndSignature(kind) && (
        <div className="col-span-5 flex flex-col items-end justify-end min-h-[164px] relative">
          {sanitizeSafeImageSrc(legal?.stampImageUrl) ||
          sanitizeSafeImageSrc(legal?.signatureImageUrl) ? (
            <div className="relative flex flex-col items-center justify-center w-64 min-h-[156px]">
              {sanitizeSafeImageSrc(legal?.stampImageUrl) && (
                <img
                  src={sanitizeSafeImageSrc(legal?.stampImageUrl)}
                  alt={`Tampon ${entity?.name ?? 'entité'}`}
                  onLoad={recomputePagination}
                  className="max-h-40 max-w-[230px] w-auto object-contain opacity-90"
                />
              )}
              {sanitizeSafeImageSrc(legal?.signatureImageUrl) && (
                <img
                  src={sanitizeSafeImageSrc(legal?.signatureImageUrl)}
                  alt={`Signature ${entity?.name ?? 'entité'}`}
                  onLoad={recomputePagination}
                  className={`max-h-20 max-w-[200px] w-auto object-contain ${
                    sanitizeSafeImageSrc(legal?.stampImageUrl) ? '-mt-12 relative z-10' : ''
                  }`}
                />
              )}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-slate-300 px-4 py-5 text-center text-[11px] text-slate-400">
              Cachet &amp; Signature
              <div className="text-[10px]">(À importer dans Paramètres)</div>
            </div>
          )}
        </div>
      )}
    </div>
  );

  const footerIconHex =
    entityId === 'arena-business-center'
      ? '#FF0E3B'
      : entityId === 'maison-artisanat'
      ? '#C9A125'
      : entityId === 'improveo' || entityId === 'arena-studio-comm'
      ? '#FFFFFF'
      : '#C9A125';

  const renderBottomFooterBanner = (pageNumber: number) => {
    const pageLabel = formatPageNumberLabel(pageNumber, totalPages);
    return (
      <div className="relative h-12 w-full shrink-0 overflow-hidden flex items-center px-12 text-white text-[12px]">
        <div
          className="absolute inset-0"
          style={{
            backgroundColor: theme.secondaryHex,
            clipPath: 'polygon(56% 0, 100% 0, 100% 100%, 50% 100%)',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            backgroundColor: theme.primaryHex,
            clipPath: 'polygon(0 0, 62% 0, 56% 100%, 0 100%)',
          }}
        />
        <div className="relative z-10 w-full flex items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-6 min-w-0">
            <span className="inline-flex items-center gap-1.5 font-sans tabular-nums">
              <Phone className="h-3.5 w-3.5" style={{ color: footerIconHex }} />
              {legal?.phone || '—'}
            </span>
            <span className="inline-flex items-center gap-1.5 truncate">
              <Mail className="h-3.5 w-3.5" style={{ color: footerIconHex }} />
              {legal?.email || '—'}
            </span>
          </div>
          {pageLabel && (
            <span
              data-testid={`a4-page-number-${pageNumber}`}
              style={{ color: footerRightTextHex }}
              className="shrink-0 font-semibold text-[11.5px] tabular-nums whitespace-nowrap"
            >
              {pageLabel}
            </span>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* Barre de navigation multi-pages sticky pour visionner l'ensemble des pages */}
      <div className="sticky -top-2 z-20 rounded-xl border border-slate-200 bg-white/95 backdrop-blur-xs px-3 py-2 shadow-xs flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium text-slate-700">
            Format A4 · {totalPages > 1 ? `${totalPages} pages` : '1 page'}
          </span>

          {totalPages > 1 && (
            <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
              <button
                type="button"
                onClick={() => goToPage(activePage - 1)}
                disabled={activePage <= 1}
                aria-label="Page précédente"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>

              {pages.length <= 8 ? (
                <div className="flex items-center gap-1" role="group" aria-label="Sélection de page">
                  {pages.map((p) => (
                    <button
                      key={p.pageNumber}
                      type="button"
                      onClick={() => goToPage(p.pageNumber)}
                      aria-label={`Aller à la page ${p.pageNumber}`}
                      aria-current={activePage === p.pageNumber ? 'page' : undefined}
                      className={`h-7 min-w-7 px-2 rounded-lg text-[11px] font-semibold tabular-nums transition-colors ${
                        activePage === p.pageNumber
                          ? 'bg-[#19283E] text-white'
                          : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {p.pageNumber}
                    </button>
                  ))}
                </div>
              ) : (
                <select
                  aria-label="Choisir une page"
                  value={activePage}
                  onChange={(e) => goToPage(Number(e.target.value))}
                  className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-semibold text-slate-800"
                >
                  {pages.map((p) => (
                    <option key={p.pageNumber} value={p.pageNumber}>
                      Page {p.pageNumber} / {totalPages}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => goToPage(activePage + 1)}
                disabled={activePage >= totalPages}
                aria-label="Page suivante"
                className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {totalPages > 1 && (
            <div
              role="group"
              aria-label="Mode d'affichage des pages"
              className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            >
              <button
                type="button"
                onClick={() => setViewMode('all')}
                aria-pressed={viewMode === 'all'}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  viewMode === 'all'
                    ? 'bg-white text-[#19283E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-3 w-3 text-[#C9A125]" />
                Toutes les pages
              </button>
              <button
                type="button"
                onClick={() => setViewMode('single')}
                aria-pressed={viewMode === 'single'}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  viewMode === 'single'
                    ? 'bg-white text-[#19283E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="h-3 w-3 text-[#C9A125]" />
                Page par page
              </button>
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                className={`inline-flex h-6 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors ${
                  viewMode === 'grid'
                    ? 'bg-white text-[#19283E] shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Columns2 className="h-3 w-3 text-[#C9A125]" />
                Grille
              </button>
            </div>
          )}

          <div className="inline-flex items-center gap-1 border-l border-slate-200 pl-2">
            <button
              type="button"
              onClick={() => handleZoomStep(-0.15)}
              aria-label="Zoom arrière"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoomOverride('fit')}
              title="Réinitialiser le zoom adapté à la fenêtre"
              className={`h-7 px-2 rounded-lg text-[11px] font-medium tabular-nums border transition-colors ${
                zoomOverride === 'fit'
                  ? 'border-[#19283E]/30 bg-slate-100 text-[#19283E]'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {Math.round(scale * 100)}%
            </button>
            <button
              type="button"
              onClick={() => handleZoomStep(0.15)}
              aria-label="Zoom avant"
              className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Passe de mesure invisible à taille A4 exacte (794px) pour pagination DOM fidèle */}
      <div
        ref={measureRootRef}
        aria-hidden="true"
        style={{
          position: 'fixed',
          left: '-99999px',
          top: 0,
          width: `${A4_WIDTH_PX}px`,
          visibility: 'hidden',
          pointerEvents: 'none',
        }}
        className="px-11 font-sans text-slate-900"
      >
        <div ref={docHeaderMeasureRef}>{renderDocumentHeader()}</div>
        <div ref={contHeaderMeasureRef}>{renderContinuationHeader()}</div>
        <table className="w-full border-collapse text-[12px]">
          <thead ref={tableHeaderMeasureRef}>{renderTableHeadRow()}</thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((_, idx) =>
              renderItemSliceRow({ itemIndex: idx, showMainRow: true, descStart: 0 }, 'm', true)
            )}
          </tbody>
        </table>
        <div ref={totalsMeasureRef}>{renderTotalsBlock()}</div>
        <div ref={wordsMeasureRef}>{renderWordsBlock()}</div>
        <div ref={bottomMeasureRef}>{renderBottomConditionsBlock()}</div>
      </div>

      <div
        ref={containerRef}
        className={`w-full rounded-xl border border-slate-200 bg-slate-100/80 p-3 sm:p-5 overflow-x-auto ${
          viewMode === 'grid' && totalPages > 1
            ? 'grid grid-cols-1 md:grid-cols-2 gap-4 items-start justify-items-center'
            : 'flex flex-col items-center gap-5'
        }`}
      >
        {visiblePages.map((page) => {
          const tableEndsHere = page.showTotals || page.isLastPage;
          const isGrid = viewMode === 'grid' && totalPages > 1;
          return (
            <div
              key={page.pageNumber}
              ref={(el) => {
                pageRefs.current[page.pageNumber] = el;
              }}
              className="flex flex-col items-center gap-1.5 shrink-0 scroll-mt-14"
            >
              {totalPages > 1 && (
                <div className="w-full flex items-center justify-between text-[11px] font-medium text-slate-500 px-0.5">
                  <span>
                    Page {page.pageNumber} sur {totalPages}
                  </span>
                  {isGrid && (
                    <button
                      type="button"
                      onClick={() => {
                        setCurrentPage(page.pageNumber);
                        setViewMode('single');
                      }}
                      className="text-[#19283E] hover:underline"
                    >
                      Agrandir
                    </button>
                  )}
                </div>
              )}

              <div
                style={{
                  width: `${scaledW}px`,
                  height: `${scaledH}px`,
                }}
                className={`relative shrink-0 ${
                  isGrid && activePage === page.pageNumber
                    ? 'ring-2 ring-[#C9A125] rounded-xs'
                    : ''
                }`}
              >
                <div
                  data-testid={page.isFirstPage ? testId : `${testId ?? 'a4-sheet'}-page-${page.pageNumber}`}
                  data-a4-sheet="true"
                  data-a4-page={page.pageNumber}
                  style={{
                    width: `${A4_WIDTH_PX}px`,
                    height: `${A4_HEIGHT_PX}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                  }}
                  className="bg-white shadow-md border border-slate-200 text-slate-900 font-sans flex flex-col justify-between overflow-hidden"
                >
                  {/* 1. Bandeau supérieur incliné selon la charte entité */}
                  {renderTopBanner()}

                  {/* 2. Corps du document A4 */}
                  <div
                    className={`flex-1 px-11 pt-4 ${
                      page.isLastPage ? 'pb-2.5' : 'pb-1.5'
                    } flex flex-col gap-3.5 min-h-0`}
                  >
                    {page.showDocumentHeader && renderDocumentHeader()}
                    {page.showContinuationHeader && renderContinuationHeader()}

                    {(page.showTableHeader || page.itemSlices.length > 0) && (
                      <div
                        className={
                          tableEndsHere
                            ? 'border-b border-slate-500'
                            : 'border-b border-slate-200'
                        }
                      >
                        <table className="w-full border-collapse text-[12px]">
                          {page.showTableHeader && <thead>{renderTableHeadRow()}</thead>}
                          <tbody className="divide-y divide-slate-100">
                            {page.itemSlices.map((slice) =>
                              renderItemSliceRow(slice, `p${page.pageNumber}`)
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {page.showTotals && renderTotalsBlock()}
                    {page.showWordsAndNotes && renderWordsBlock()}
                    {page.showBottomConditions && (
                      <div className="mt-auto">{renderBottomConditionsBlock()}</div>
                    )}
                  </div>

                  {/* 3. Bandeau inférieur incliné avec téléphone, email et pagination si > 1 page */}
                  {renderBottomFooterBanner(page.pageNumber)}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {isPrinting &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="a4-print-portal fixed -left-[99999px] top-0 pointer-events-none opacity-0"
            aria-hidden="true"
          >
            {pages.map((page) => {
              const tableEndsHere = page.showTotals || page.isLastPage;
              return (
                <div
                  key={`print-${page.pageNumber}`}
                  style={{
                    width: `${A4_WIDTH_PX}px`,
                    height: `${A4_HEIGHT_PX}px`,
                  }}
                  className="a4-print-page bg-white text-slate-900 font-sans flex flex-col justify-between overflow-hidden"
                >
                  {renderTopBanner()}
                  <div
                    className={`flex-1 px-11 pt-4 ${
                      page.isLastPage ? 'pb-2.5' : 'pb-1.5'
                    } flex flex-col gap-3.5 min-h-0`}
                  >
                    {page.showDocumentHeader && renderDocumentHeader()}
                    {page.showContinuationHeader && renderContinuationHeader()}

                    {(page.showTableHeader || page.itemSlices.length > 0) && (
                      <div
                        className={
                          tableEndsHere
                            ? 'border-b border-slate-500'
                            : 'border-b border-slate-200'
                        }
                      >
                        <table className="w-full border-collapse text-[12px]">
                          {page.showTableHeader && <thead>{renderTableHeadRow()}</thead>}
                          <tbody className="divide-y divide-slate-100">
                            {page.itemSlices.map((slice) =>
                              renderItemSliceRow(slice, `print-p${page.pageNumber}`)
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {page.showTotals && renderTotalsBlock()}
                    {page.showWordsAndNotes && renderWordsBlock()}
                    {page.showBottomConditions && (
                      <div className="mt-auto">{renderBottomConditionsBlock()}</div>
                    )}
                  </div>
                  {renderBottomFooterBanner(page.pageNumber)}
                </div>
              );
            })}
          </div>,
          document.body
        )}
    </div>
  );
});
