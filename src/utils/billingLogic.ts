import type {
  AuditLog,
  ClientHistoryEntry,
  Company,
  Complaint,
  Contact,
  CrmAction,
  CrmEntity,
  CrmNotification,
  Deal,
  DocumentLineType,
  Invoice,
  InvoiceApprovalStatus,
  InvoiceItem,
  InvoiceStatus,
  InvoiceType,
  LostReason,
  NumberingCounter,
  Payment,
  Product,
  Quote,
  QuoteItem,
  QuoteStatus,
  SatisfactionSurvey,
  SequenceChannel,
  SequenceEnrollment,
  SequenceStep,
  ServiceRequest,
  UserProfile,
} from '../types';

export const ENTITY_CODES: Record<string, string> = {
  'arena-business-center': 'ABC',
  improveo: 'IMP',
  'arena-studio-comm': 'ASC',
  'maison-artisanat': 'MA',
};

export function getEntityShortCode(entityId: string, entities?: CrmEntity[]): string {
  if (ENTITY_CODES[entityId]) return ENTITY_CODES[entityId];
  const entity = entities?.find((e) => e.id === entityId);
  if (entity) {
    const letters = entity.name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('')
      .slice(0, 4);
    if (letters) return letters;
  }
  return entityId.slice(0, 3).toUpperCase() || 'GRP';
}

export function formatDocumentNumber(
  prefix: 'DEV' | 'FAC',
  entityCode: string,
  year: number,
  sequence: number
): string {
  return `${prefix}-${entityCode}-${year}-${String(sequence).padStart(4, '0')}`;
}

export function getNextSequenceNumber(
  _counters: NumberingCounter[],
  existingNumbers: string[],
  prefix: 'DEV' | 'FAC',
  entityId: string,
  entityCode: string,
  year: number
): { number: string; nextCounter: NumberingCounter } {
  const safeCode = sanitizeCounterEntityCode(entityCode);
  const counterId = `${prefix}-${safeCode}-${year}`;
  const seq = extractMaxSequenceForPrefix(existingNumbers, prefix, safeCode, year);
  const nextSeq = seq + 1;
  return {
    number: formatDocumentNumber(prefix, safeCode, year, nextSeq),
    nextCounter: {
      id: counterId,
      prefix,
      entityId,
      entityCode: safeCode,
      year,
      lastSequence: nextSeq,
      updatedAt: new Date().toISOString(),
    },
  };
}

export function extractMaxSequenceForPrefix(
  existingNumbers: string[],
  prefix: 'DEV' | 'FAC',
  entityCode: string,
  year: number
): number {
  const safeCode = sanitizeCounterEntityCode(entityCode);
  const matchingPrefix = `${prefix}-${safeCode}-${year}-`;
  let maxSeq = 0;
  for (const rawNum of existingNumbers) {
    const num = typeof rawNum === 'string' ? rawNum.trim() : '';
    if (num && num.startsWith(matchingPrefix)) {
      const parsed = Number.parseInt(num.slice(matchingPrefix.length), 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return maxSeq;
}

// --- Normalisation & Anti-doublon ---
export function normalizeText(value: string | undefined): string {
  return (value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function normalizePhone(value: string | undefined): string {
  return (value ?? '').replace(/[^0-9+]/g, '');
}

export function findDuplicateCompanies(
  companies: Company[],
  candidate: { legalName?: string; tradeName?: string; email?: string; phone?: string },
  excludeId?: string
): Company[] {
  const normLegal = normalizeText(candidate.legalName);
  const normTrade = normalizeText(candidate.tradeName);
  const normEmail = (candidate.email ?? '').trim().toLowerCase();
  const normPhone = normalizePhone(candidate.phone);

  return companies.filter((c) => {
    if (excludeId && c.id === excludeId) return false;
    const matchEmail = normEmail && c.email && c.email.trim().toLowerCase() === normEmail;
    const matchPhone =
      normPhone.length >= 6 &&
      (normalizePhone(c.phone) === normPhone || normalizePhone(c.whatsapp) === normPhone);
    const matchName =
      (normLegal.length >= 3 && normalizeText(c.legalName) === normLegal) ||
      (normTrade.length >= 3 &&
        (normalizeText(c.tradeName) === normTrade || normalizeText(c.legalName) === normTrade));
    return Boolean(matchEmail || matchPhone || matchName);
  });
}

export function findDuplicateContacts(
  contacts: Contact[],
  candidate: { fullName?: string; email?: string; phone?: string; whatsapp?: string },
  excludeId?: string
): Contact[] {
  const normName = normalizeText(candidate.fullName);
  const normEmail = (candidate.email ?? '').trim().toLowerCase();
  const normPhone = normalizePhone(candidate.phone);
  const normWa = normalizePhone(candidate.whatsapp);

  return contacts.filter((c) => {
    if (excludeId && c.id === excludeId) return false;
    const matchEmail = normEmail && c.email && c.email.trim().toLowerCase() === normEmail;
    const cPhone = normalizePhone(c.phone);
    const cWa = normalizePhone(c.whatsapp);
    const matchPhone =
      (normPhone.length >= 6 && (cPhone === normPhone || cWa === normPhone)) ||
      (normWa.length >= 6 && (cPhone === normWa || cWa === normWa));
    const matchName = normName.length >= 4 && normalizeText(c.fullName) === normName;
    return Boolean(matchEmail || matchPhone || matchName);
  });
}

export function mergeCompanyRecords(primary: Company, duplicate: Company): Company {
  const tags = Array.from(new Set([...primary.tags, ...duplicate.tags]));
  const combinedNotes = [primary.notes, duplicate.notes]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n---\n');
  return {
    ...primary,
    tradeName: primary.tradeName || duplicate.tradeName,
    legalStatus: primary.legalStatus || duplicate.legalStatus,
    nif: primary.nif || duplicate.nif,
    stat: primary.stat || duplicate.stat,
    rcs: primary.rcs || duplicate.rcs || '',
    address: primary.address || duplicate.address,
    city: primary.city || duplicate.city,
    country: primary.country || duplicate.country,
    phone: primary.phone || duplicate.phone,
    whatsapp: primary.whatsapp || duplicate.whatsapp,
    email: primary.email || duplicate.email,
    website: primary.website || duplicate.website,
    primaryContactId: primary.primaryContactId || duplicate.primaryContactId,
    tags,
    notes: combinedNotes,
    isVip: primary.isVip || duplicate.isVip,
    updatedAt: new Date().toISOString(),
  };
}

export function mergeContactRecords(primary: Contact, duplicate: Contact): Contact {
  const tags = Array.from(new Set([...primary.tags, ...duplicate.tags]));
  const combinedNotes = [primary.notes, duplicate.notes]
    .map((s) => s.trim())
    .filter(Boolean)
    .join('\n---\n');
  return {
    ...primary,
    jobTitle: primary.jobTitle || duplicate.jobTitle,
    cin: primary.cin || duplicate.cin || '',
    phone: primary.phone || duplicate.phone,
    whatsapp: primary.whatsapp || duplicate.whatsapp,
    email: primary.email || duplicate.email,
    companyId: primary.companyId || duplicate.companyId,
    isVip: primary.isVip || duplicate.isVip,
    tags,
    consentMarketing: primary.consentMarketing || duplicate.consentMarketing,
    gdprConsentDate: primary.gdprConsentDate || duplicate.gdprConsentDate,
    notes: combinedNotes,
    updatedAt: new Date().toISOString(),
  };
}

// --- Calculs Devis & Factures ---
export const EARLY_BIRD_DEFAULT_LABEL = 'Offre early bird';

export interface LineInput {
  id: string;
  productId?: string;
  lineType?: DocumentLineType;
  discountPercentage?: number;
  label: string;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  orderIndex: number;
}

export function isDiscountLine(line: { lineType?: DocumentLineType } | null | undefined): boolean {
  return line?.lineType === 'discount';
}

export function isDiscountProduct(
  product: Pick<Product, 'lineType'> | null | undefined
): boolean {
  return product?.lineType === 'discount';
}

export function formatCatalogProductOptionLabel(
  product: Pick<
    Product,
    'name' | 'lineType' | 'discountPercentage' | 'price' | 'currency' | 'pricingType'
  >,
  formatCurrencyFn: (amount: number, currency?: string) => string
): string {
  if (isDiscountProduct(product)) {
    const hasPct =
      product.discountPercentage !== undefined &&
      product.discountPercentage !== null &&
      Number.isFinite(Number(product.discountPercentage));
    if (hasPct) {
      const pct = Math.max(0, Math.min(100, roundCurrency(Number(product.discountPercentage))));
      return `${product.name} — Remise -${pct} %`;
    }
    return `${product.name} — Remise -${formatCurrencyFn(product.price, product.currency)}`;
  }
  return `${product.name} — ${formatCurrencyFn(product.price, product.currency)}${
    product.pricingType === 'tiered' ? ' (échelonné)' : ''
  }`;
}

export function buildDocumentLineFromProduct(
  product: Product,
  orderIndex: number,
  idPrefix = 'dl'
): LineInput {
  const id = `${idPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;
  if (isDiscountProduct(product)) {
    const hasPct =
      product.discountPercentage !== undefined &&
      product.discountPercentage !== null &&
      Number.isFinite(Number(product.discountPercentage));
    return {
      id,
      productId: product.id,
      lineType: 'discount',
      discountPercentage: hasPct
        ? Math.max(0, Math.min(100, roundCurrency(Number(product.discountPercentage))))
        : undefined,
      label: product.name,
      description: product.description || '',
      quantity: 1,
      unitPrice: hasPct ? 0 : Math.max(0, roundCurrency(Number(product.price) || 0)),
      vatRate: 0,
      orderIndex,
    };
  }
  return {
    id,
    productId: product.id,
    lineType: 'item',
    label: product.name,
    description: product.description || '',
    quantity: 1,
    unitPrice: resolveProductUnitPrice(product, 1),
    vatRate: 0,
    orderIndex,
  };
}

export function formatDocumentLineDisplayLabel(line: {
  label: string;
  lineType?: DocumentLineType;
  discountPercentage?: number;
}): string {
  if (
    isDiscountLine(line) &&
    line.discountPercentage !== undefined &&
    Number.isFinite(Number(line.discountPercentage))
  ) {
    const pct = Math.max(0, Math.min(100, roundCurrency(Number(line.discountPercentage))));
    if (!line.label.includes('%')) {
      return `${line.label} (-${pct} %)`;
    }
  }
  return line.label;
}

export function formatSignedDocumentAmount(
  value: number,
  options?: { negative?: boolean; includeZeroSign?: boolean }
): string {
  const numeric = Number(value) || 0;
  const roundedAbs = Math.abs(Math.round(numeric));
  const formatted = roundedAbs
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const shouldPrefixMinus = Boolean(options?.negative) || numeric < 0;
  if (shouldPrefixMinus && (roundedAbs > 0 || options?.includeZeroSign)) {
    return `-${formatted}`;
  }
  return formatted;
}

export function formatSignedCurrency(
  amount: number,
  currency: string | undefined,
  formatCurrencyFn: (val: number, curr?: string) => string,
  options?: { negative?: boolean; includeZeroSign?: boolean }
): string {
  const numeric = Number(amount) || 0;
  const absVal = Math.abs(numeric);
  const formattedPositive = formatCurrencyFn(absVal, currency);
  const shouldPrefixMinus = Boolean(options?.negative) || numeric < 0;
  if (shouldPrefixMinus && (Math.round(absVal) > 0 || options?.includeZeroSign)) {
    return `-${formattedPositive}`;
  }
  return formattedPositive;
}

export function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function computeDocumentTotals<T extends LineInput>(lines: T[]): {
  lines: (T & { lineTotal: number })[];
  grossSubtotal: number;
  discountTotal: number;
  subtotal: number;
  vatAmount: number;
  total: number;
} {
  let grossSubtotal = 0;

  for (const line of lines) {
    if (isDiscountLine(line)) continue;
    const qty = Math.max(0, Number(line.quantity) || 0);
    const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
    const lineNet = roundCurrency(qty * unitPrice);
    grossSubtotal = roundCurrency(grossSubtotal + lineNet);
  }

  let discountTotal = 0;

  const normalizedLines = lines.map((line, index) => {
    if (isDiscountLine(line)) {
      const hasPct =
        line.discountPercentage !== undefined &&
        line.discountPercentage !== null &&
        Number.isFinite(Number(line.discountPercentage));

      if (hasPct) {
        const pct = Math.max(0, Math.min(100, roundCurrency(Number(line.discountPercentage) || 0)));
        const unitPrice = roundCurrency(grossSubtotal * (pct / 100));
        discountTotal = roundCurrency(discountTotal + unitPrice);
        return {
          ...line,
          lineType: 'discount' as DocumentLineType,
          discountPercentage: pct,
          quantity: 1,
          unitPrice,
          vatRate: 0,
          lineTotal: unitPrice,
          orderIndex: line.orderIndex ?? index,
        };
      }

      const qty = Math.max(0, Number(line.quantity) || 0);
      const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
      const lineNet = roundCurrency(qty * unitPrice);
      discountTotal = roundCurrency(discountTotal + lineNet);
      return {
        ...line,
        lineType: 'discount' as DocumentLineType,
        discountPercentage: undefined,
        quantity: qty,
        unitPrice,
        vatRate: 0,
        lineTotal: lineNet,
        orderIndex: line.orderIndex ?? index,
      };
    }

    const qty = Math.max(0, Number(line.quantity) || 0);
    const unitPrice = Math.max(0, Number(line.unitPrice) || 0);
    const lineNet = roundCurrency(qty * unitPrice);
    return {
      ...line,
      quantity: qty,
      unitPrice,
      // TVA non applicable pour les 4 entités Arena Group
      vatRate: 0,
      lineTotal: lineNet,
      orderIndex: line.orderIndex ?? index,
    };
  });

  const subtotal = roundCurrency(Math.max(0, grossSubtotal - discountTotal));

  return {
    lines: normalizedLines,
    grossSubtotal,
    discountTotal,
    subtotal,
    vatAmount: 0,
    total: subtotal,
  };
}

export interface InvoiceCalculationOptions {
  invoiceType?: InvoiceType;
  depositPercentage?: number;
  deductedDepositAmount?: number;
}

export function computeInvoiceTotals<T extends LineInput>(
  lines: T[],
  options: InvoiceCalculationOptions = {}
): {
  lines: (T & { lineTotal: number })[];
  grossSubtotal: number;
  discountTotal: number;
  subtotal: number;
  vatAmount: number;
  invoiceType: InvoiceType;
  depositPercentage: number;
  deductedDepositAmount: number;
  total: number;
} {
  const base = computeDocumentTotals(lines);
  const invoiceType: InvoiceType =
    options.invoiceType === 'deposit'
      ? 'deposit'
      : options.invoiceType === 'balance'
      ? 'balance'
      : 'standard';

  if (invoiceType === 'deposit') {
    const rawPct = Number(options.depositPercentage);
    const depositPercentage =
      Number.isFinite(rawPct) && rawPct > 0 ? Math.min(100, roundCurrency(rawPct)) : 100;
    const total = roundCurrency(base.subtotal * (depositPercentage / 100));
    return {
      lines: base.lines,
      grossSubtotal: base.grossSubtotal,
      discountTotal: base.discountTotal,
      subtotal: base.subtotal,
      vatAmount: 0,
      invoiceType: 'deposit',
      depositPercentage,
      deductedDepositAmount: 0,
      total,
    };
  }

  const rawDeducted = Math.max(0, Number(options.deductedDepositAmount) || 0);
  const deductedDepositAmount = Math.min(base.subtotal, roundCurrency(rawDeducted));
  const total = roundCurrency(Math.max(0, base.subtotal - deductedDepositAmount));

  if (invoiceType === 'balance') {
    const rawPct = Number(options.depositPercentage);
    const derivedPct =
      base.subtotal > 0 && deductedDepositAmount > 0
        ? Math.min(100, roundCurrency((deductedDepositAmount / base.subtotal) * 100))
        : 100;
    const depositPercentage =
      Number.isFinite(rawPct) && rawPct > 0 ? Math.min(100, roundCurrency(rawPct)) : derivedPct || 100;

    return {
      lines: base.lines,
      grossSubtotal: base.grossSubtotal,
      discountTotal: base.discountTotal,
      subtotal: base.subtotal,
      vatAmount: 0,
      invoiceType: 'balance',
      depositPercentage,
      deductedDepositAmount,
      total,
    };
  }

  return {
    lines: base.lines,
    grossSubtotal: base.grossSubtotal,
    discountTotal: base.discountTotal,
    subtotal: base.subtotal,
    vatAmount: 0,
    invoiceType: 'standard',
    depositPercentage: 100,
    deductedDepositAmount,
    total,
  };
}

export function getPaidDepositInvoicesForClient(
  invoices: Invoice[],
  params: {
    companyId?: string;
    contactId?: string;
    excludeInvoiceId?: string;
    todayIso?: string;
  }
): Invoice[] {
  const { companyId, contactId, excludeInvoiceId, todayIso } = params;
  if (!companyId && !contactId) return [];
  const referenceIso = todayIso ?? new Date().toISOString();
  return invoices
    .filter((inv) => {
      if (excludeInvoiceId && inv.id === excludeInvoiceId) return false;
      if (inv.invoiceType !== 'deposit') return false;
      if (resolveInvoiceStatus(inv, referenceIso) !== 'Payée') return false;
      if (companyId) {
        return inv.companyId === companyId || (Boolean(contactId) && inv.contactId === contactId);
      }
      return Boolean(contactId && inv.contactId === contactId);
    })
    .sort((a, b) => (b.issueDate || b.createdAt).localeCompare(a.issueDate || a.createdAt));
}

export function getDepositInvoicesForEntity(
  invoices: Invoice[],
  params: {
    entityId?: string;
    excludeInvoiceId?: string;
  }
): Invoice[] {
  const { entityId, excludeInvoiceId } = params;
  if (!entityId) return [];
  return invoices
    .filter((inv) => {
      if (excludeInvoiceId && inv.id === excludeInvoiceId) return false;
      if (inv.entityId !== entityId) return false;
      if (inv.invoiceType !== 'deposit') return false;
      if (inv.status === 'Annulée' || inv.status === 'Brouillon') return false;
      return true;
    })
    .sort((a, b) => (b.issueDate || b.createdAt).localeCompare(a.issueDate || a.createdAt));
}

export function buildBalanceLinesFromDepositItems(
  invoiceItems: Array<{
    productId?: string;
    lineType?: DocumentLineType;
    discountPercentage?: number;
    invoiceId: string;
    label: string;
    description?: string;
    quantity: number;
    unitPrice: number;
    orderIndex: number;
  }>,
  depositInvoiceId: string
): LineInput[] {
  if (!depositInvoiceId) return [];
  return invoiceItems
    .filter((item) => item.invoiceId === depositInvoiceId)
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((item, idx) => ({
      id: `il-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
      productId: item.productId,
      lineType: item.lineType,
      discountPercentage: item.discountPercentage,
      label: item.label,
      description: item.description ?? '',
      quantity: item.quantity,
      unitPrice: item.unitPrice,
      vatRate: 0,
      orderIndex: idx,
    }));
}

export function getDocumentAmountInWordsPrefix(kind: 'quote' | 'invoice'): string {
  return kind === 'quote'
    ? 'Arrêté le présent devis à la somme de '
    : 'Arrêtée la présente facture à la somme de ';
}

export function shouldRenderStampAndSignature(kind: 'quote' | 'invoice'): boolean {
  return kind === 'invoice';
}

export interface ClientFiscalLine {
  label: 'CIN' | 'NIF' | 'STAT' | 'RCS';
  value: string;
}

export function getClientFiscalInfo(
  company?: Pick<Company, 'legalName' | 'nif' | 'stat' | 'rcs'> | null,
  contact?: Pick<Contact, 'cin'> | null
): {
  isIndividual: boolean;
  lines: ClientFiscalLine[];
} {
  const hasAffiliatedCompany = Boolean(company && company.legalName?.trim());
  if (!hasAffiliatedCompany) {
    return {
      isIndividual: true,
      lines: [{ label: 'CIN', value: (contact?.cin ?? '').trim() }],
    };
  }
  return {
    isIndividual: false,
    lines: [
      { label: 'NIF', value: (company?.nif ?? '').trim() },
      { label: 'STAT', value: (company?.stat ?? '').trim() },
      { label: 'RCS', value: (company?.rcs ?? '').trim() },
    ],
  };
}

function groupDigitsByPattern(digits: string, groups: number[]): string {
  const parts: string[] = [];
  let offset = 0;
  for (const size of groups) {
    if (offset >= digits.length) break;
    parts.push(digits.slice(offset, offset + size));
    offset += size;
  }
  if (offset < digits.length) {
    parts.push(digits.slice(offset));
  }
  return parts.join(' ');
}

/**
 * Normalise un NIF au format XXXX XXX XXX (même collé lors d'un copier-coller).
 */
export function formatNif(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;
  return groupDigitsByPattern(digits, [4, 3, 3]);
}

/**
 * Normalise un STAT au format XXXXX XX XXX X XXXXX (16 chiffres)
 * ou XXXXX XX XXXX X XXXXX (17 chiffres), même collé lors d'un copier-coller.
 */
export function formatStat(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return trimmed;
  const groups = digits.length >= 17 ? [5, 2, 4, 1, 5] : [5, 2, 3, 1, 5];
  return groupDigitsByPattern(digits, groups);
}

/**
 * Normalise un numéro RCS lors de la saisie / copier-coller au format XXXX X XXXXX.
 */
export function formatRcsInput(
  raw?: string | null,
  options?: { preserveTrailingSpace?: boolean }
): string {
  const preserveTrailing = Boolean(options?.preserveTrailingSpace);
  const rawStr = raw ?? '';
  const hasTrailingSpace = preserveTrailing && /\s$/.test(rawStr) && rawStr.trim().length > 0;

  let cleaned = rawStr
    .trim()
    .replace(/^rcs\s*:\s*/i, '')
    .replace(/^rcs\s+(?=\d{4}[\s\-/]*[a-zA-Z])/i, '')
    .replace(/\s+/g, ' ');

  if (!cleaned) return '';

  cleaned = cleaned.replace(
    /(\d{4})[\s\-/]*([A-Za-z])[\s\-/]*(\d+)/g,
    (_m, year: string, letter: string, num: string) =>
      `${year} ${letter.toUpperCase()} ${num}`
  );
  cleaned = cleaned.replace(
    /(\d{4})[\s\-/]*([A-Za-z])$/g,
    (_m, year: string, letter: string) => `${year} ${letter.toUpperCase()}`
  );

  if (hasTrailingSpace && !cleaned.endsWith(' ')) {
    return `${cleaned} `;
  }
  return cleaned;
}

/**
 * Normalise l'affichage d'un RCS pour les documents (sans préfixe "RCS :" redondant).
 */
export function formatRcsDisplay(raw?: string | null): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/^rcs\s*:?\s*/i, '')
    .replace(/\s+/g, ' ');
  if (!cleaned) return '';
  return cleaned.replace(
    /(\d{4})[\s\-/]*([A-Za-z])[\s\-/]*(\d+)/g,
    (_m, year: string, letter: string, num: string) =>
      `${year} ${letter.toUpperCase()} ${num}`
  );
}

/**
 * Formate les mentions fiscales sur 2 lignes :
 *   NIF: XXXX XXX XXX | STAT: XXXXX XX XXX X XXXXX
 *   RCS: XXXX X XXXXX
 */
export function formatFiscalPairLines(fiscal?: {
  nif?: string | null;
  stat?: string | null;
  rcs?: string | null;
} | null): string[] {
  if (!fiscal) return [];
  const nif = formatNif(fiscal.nif);
  const stat = formatStat(fiscal.stat);
  const rcs = formatRcsDisplay(fiscal.rcs);
  const lines: string[] = [];

  const firstParts: string[] = [];
  if (nif) firstParts.push(`NIF: ${nif}`);
  if (stat) firstParts.push(`STAT: ${stat}`);
  if (firstParts.length > 0) {
    lines.push(firstParts.join(' | '));
  }
  if (rcs) {
    lines.push(`RCS: ${rcs}`);
  }
  return lines;
}

export function getDocumentClientFiscalDisplayLines(
  company?: Pick<Company, 'legalName' | 'nif' | 'stat' | 'rcs'> | null,
  contact?: Pick<Contact, 'cin'> | null
): string[] {
  const info = getClientFiscalInfo(company, contact);
  if (info.isIndividual) {
    const cinLine = info.lines.find((l) => l.label === 'CIN');
    return [`CIN: ${cinLine?.value ?? ''}`];
  }
  return formatFiscalPairLines({
    nif: company?.nif,
    stat: company?.stat,
    rcs: company?.rcs,
  });
}

export const INDIVIDUAL_COMPANY_SELECT_VALUE = '__individual__';

export function normalizePersistedCompanyId(companySelectValue: string): string {
  if (!companySelectValue || companySelectValue === INDIVIDUAL_COMPANY_SELECT_VALUE) {
    return '';
  }
  return companySelectValue;
}

export function formatCompanyRecipientName(
  company?: (Pick<Company, 'legalStatus'> & { legalName?: string; tradeName?: string }) | null
): string {
  const legalName = (company?.legalName ?? '').trim() || (company?.tradeName ?? '').trim();
  if (!legalName) return '';
  const legalStatus = (company?.legalStatus ?? '').trim();
  if (!legalStatus || legalStatus.toLowerCase() === 'autre') {
    return legalName;
  }
  const escapedStatus = legalStatus.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const alreadyHasStatusAtEnd = new RegExp(`(?:^|[\\s,.-])${escapedStatus}$`, 'i').test(
    legalName
  );
  return alreadyHasStatusAtEnd ? legalName : `${legalName} ${legalStatus}`;
}

export function partitionContactsForCompany<
  T extends Pick<Contact, 'id' | 'companyId'>,
  C extends Pick<Company, 'id' | 'primaryContactId'>
>(
  contacts: T[],
  companySelectValue: string,
  companies: C[]
): {
  mode: 'all' | 'individual' | 'company';
  primaryGroup: T[];
  secondaryGroup: T[];
} {
  if (!companySelectValue) {
    return { mode: 'all', primaryGroup: contacts, secondaryGroup: [] };
  }
  if (companySelectValue === INDIVIDUAL_COMPANY_SELECT_VALUE) {
    return {
      mode: 'individual',
      primaryGroup: contacts.filter((c) => !c.companyId),
      secondaryGroup: contacts.filter((c) => Boolean(c.companyId)),
    };
  }
  const selectedCompany = companies.find((c) => c.id === companySelectValue);
  const isAffiliated = (c: T) =>
    c.companyId === companySelectValue ||
    (Boolean(selectedCompany?.primaryContactId) && c.id === selectedCompany?.primaryContactId);
  return {
    mode: 'company',
    primaryGroup: contacts.filter(isAffiliated),
    secondaryGroup: contacts.filter((c) => !isAffiliated(c)),
  };
}

export function resolveClientSelectionOnContactChange(
  nextContactId: string,
  contacts: Pick<Contact, 'id' | 'companyId'>[]
): { contactId: string; companySelectValue: string } {
  if (!nextContactId) {
    return { contactId: '', companySelectValue: '' };
  }
  const matchedContact = contacts.find((c) => c.id === nextContactId);
  if (!matchedContact) {
    return { contactId: nextContactId, companySelectValue: '' };
  }
  return {
    contactId: nextContactId,
    companySelectValue: matchedContact.companyId
      ? matchedContact.companyId
      : INDIVIDUAL_COMPANY_SELECT_VALUE,
  };
}

export function resolveClientSelectionOnCompanyChange(
  nextCompanySelectValue: string,
  currentContactId: string,
  companies: Pick<Company, 'id' | 'primaryContactId'>[],
  contacts: Pick<Contact, 'id' | 'companyId'>[]
): { companySelectValue: string; contactId: string } {
  if (!nextCompanySelectValue) {
    return { companySelectValue: '', contactId: '' };
  }

  const currentContact = currentContactId
    ? contacts.find((c) => c.id === currentContactId)
    : undefined;

  if (nextCompanySelectValue === INDIVIDUAL_COMPANY_SELECT_VALUE) {
    return {
      companySelectValue: INDIVIDUAL_COMPANY_SELECT_VALUE,
      contactId: currentContact && !currentContact.companyId ? currentContact.id : '',
    };
  }

  if (currentContact && currentContact.companyId === nextCompanySelectValue) {
    return {
      companySelectValue: nextCompanySelectValue,
      contactId: currentContact.id,
    };
  }

  const company = companies.find((c) => c.id === nextCompanySelectValue);
  const primaryContact = company?.primaryContactId
    ? contacts.find((c) => c.id === company.primaryContactId)
    : undefined;
  const matchedContact =
    primaryContact && (!primaryContact.companyId || primaryContact.companyId === nextCompanySelectValue)
      ? primaryContact
      : contacts.find((c) => c.companyId === nextCompanySelectValue) ?? primaryContact;

  return {
    companySelectValue: nextCompanySelectValue,
    contactId: matchedContact?.id ?? '',
  };
}

export function getInvoiceTotalsDisplaySpec(params: {
  kind: 'quote' | 'invoice';
  invoiceType?: InvoiceType;
  subtotal: number;
  depositPercentage?: number;
  deductedDepositAmount?: number;
}): {
  docTitle: string;
  isDeposit: boolean;
  isBalance: boolean;
  resolvedDepositPct: number;
  netLabel: string;
  depositRowLabel: string | null;
} {
  const { kind, invoiceType, subtotal, depositPercentage, deductedDepositAmount } = params;
  const isDeposit = kind === 'invoice' && invoiceType === 'deposit';
  const isBalance =
    kind === 'invoice' &&
    (invoiceType === 'balance' ||
      (!isDeposit && Boolean(deductedDepositAmount && deductedDepositAmount > 0)));

  const resolvedDepositPct =
    depositPercentage && depositPercentage > 0 && depositPercentage < 100
      ? depositPercentage
      : subtotal > 0 && deductedDepositAmount && deductedDepositAmount > 0
      ? Math.round((deductedDepositAmount / subtotal) * 100)
      : depositPercentage ?? 100;

  const docTitle =
    kind === 'quote'
      ? 'DEVIS'
      : isDeposit
      ? "FACTURE D'ACOMPTE"
      : isBalance
      ? 'FACTURE DE SOLDE'
      : 'FACTURE';

  const depositRowLabel = isDeposit
    ? `ACOMPTE FACTURÉ (${depositPercentage ?? 100}%)`
    : isBalance
    ? `ACOMPTE PAYÉ (${resolvedDepositPct}%)`
    : null;

  const netLabel = isDeposit || isBalance ? 'NET À PAYER' : 'TOTAL';

  return {
    docTitle,
    isDeposit,
    isBalance,
    resolvedDepositPct,
    netLabel,
    depositRowLabel,
  };
}

// --- Conversion Euro (Cours d'achat banque) & Validation Factures Commercial -> Super Admin ---
export interface EuroConversionResult {
  euroAmount: number;
  exchangeRate: number;
  formattedEuro: string;
}

export function computeEuroConversion(
  amountMga: number,
  exchangeRate?: number
): EuroConversionResult | null {
  const safeAmount = Math.max(0, Number(amountMga) || 0);
  const rate = Number(exchangeRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  const euroAmount = roundCurrency(safeAmount / rate);
  const formattedEuro = `${euroAmount.toLocaleString('fr-FR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
  return {
    euroAmount,
    exchangeRate: rate,
    formattedEuro,
  };
}

export function getEffectiveInvoiceApprovalStatus(
  invoice: Pick<Invoice, 'approvalStatus'>
): InvoiceApprovalStatus {
  return invoice.approvalStatus ?? 'approved';
}

export function isInvoiceApproved(invoice: Pick<Invoice, 'approvalStatus'>): boolean {
  return getEffectiveInvoiceApprovalStatus(invoice) === 'approved';
}

export function canSendInvoiceToClient(
  invoice: Pick<Invoice, 'approvalStatus' | 'status'>
): boolean {
  return isInvoiceApproved(invoice) && invoice.status !== 'Annulée';
}

export function canValidateInvoices(
  user: Pick<UserProfile, 'role' | 'active'> | null | undefined
): boolean {
  return Boolean(user && user.active && user.role === 'super_admin');
}

export const QUOTE_DELETE_DENIED_MESSAGE =
  'Seul un Super Admin actif peut supprimer un devis.';
export const INVOICE_DELETE_DENIED_MESSAGE =
  'Seul un Super Admin actif peut supprimer une facture.';
export const PAYMENT_UPDATE_DENIED_MESSAGE =
  'Seul un Super Admin actif peut modifier un paiement.';

export function canDeleteQuotes(
  user: Pick<UserProfile, 'role' | 'active'> | null | undefined
): boolean {
  return Boolean(user && user.active && user.role === 'super_admin');
}

export function canDeleteInvoices(
  user: Pick<UserProfile, 'role' | 'active'> | null | undefined
): boolean {
  return Boolean(user && user.active && user.role === 'super_admin');
}

export function canEditPayments(
  user: Pick<UserProfile, 'role' | 'active'> | null | undefined
): boolean {
  return Boolean(user && user.active && user.role === 'super_admin');
}

export function validatePaymentMutationInput(input: {
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  reference?: string;
  notes?: string;
}): string | null {
  const numAmount = Number(input.amount);
  if (!Number.isFinite(numAmount) || numAmount <= 0) {
    return 'Le montant du règlement doit être strictement positif.';
  }
  const dateStr = (input.paymentDate ?? '').trim();
  if (!dateStr || dateStr.length > 40) {
    return 'La date de paiement est obligatoire.';
  }
  const allowedMethods = new Set([
    'Espèces',
    'Virement',
    'Chèque',
    'Carte',
    'Mobile Money',
    'Autre',
  ]);
  if (!allowedMethods.has(input.paymentMethod)) {
    return 'Le mode de paiement sélectionné est invalide.';
  }
  if ((input.reference ?? '').trim().length > 120) {
    return 'La référence ne peut pas dépasser 120 caractères.';
  }
  if ((input.notes ?? '').trim().length > 1000) {
    return 'Les notes ne peuvent pas dépasser 1000 caractères.';
  }
  return null;
}

export function requiresSuperAdminValidation(
  user: Pick<UserProfile, 'role'> | null | undefined
): boolean {
  return user?.role === 'sales';
}

export function canEditInvoiceRecord(
  user: Pick<UserProfile, 'uid' | 'role' | 'active' | 'entityIds'> | null | undefined,
  invoice: Pick<Invoice, 'entityId' | 'createdByUid' | 'approvalStatus'>
): boolean {
  if (!user || !user.active || user.role === 'reader') return false;
  if (user.role === 'super_admin') return true;
  if (!user.entityIds.includes(invoice.entityId)) return false;
  if (user.role === 'entity_admin' || user.role === 'manager') return true;
  return invoice.createdByUid === user.uid || getEffectiveInvoiceApprovalStatus(invoice) !== 'approved';
}

export function isNotificationVisibleToUser(
  notification: Pick<CrmNotification, 'entityId' | 'recipientRoles' | 'targetUserUid'>,
  user: Pick<UserProfile, 'uid' | 'role' | 'active' | 'entityIds'> | null | undefined
): boolean {
  if (!user || !user.active) return false;
  if (user.role === 'super_admin') {
    return (
      notification.recipientRoles.includes('super_admin') ||
      notification.targetUserUid === user.uid
    );
  }
  const hasRole = notification.recipientRoles.includes(user.role);
  const hasEntity = user.entityIds.includes(notification.entityId);
  const isTarget = notification.targetUserUid === user.uid;
  return isTarget || (hasRole && hasEntity);
}

export function isNotificationUnreadByUser(
  notification: Pick<CrmNotification, 'readByUids'>,
  userUid: string | undefined
): boolean {
  if (!userUid) return false;
  return !(notification.readByUids ?? []).includes(userUid);
}

// --- Produits & Services : Marges, Tarification échelonnée & Validation ---
export function computeProductMargin(price: number, unitCost: number): {
  unitMargin: number;
  marginRate: number;
} {
  const safePrice = Math.max(0, Number(price) || 0);
  const safeCost = Math.max(0, Number(unitCost) || 0);
  const unitMargin = roundCurrency(safePrice - safeCost);
  const marginRate =
    safePrice > 0 ? roundCurrency((unitMargin / safePrice) * 100) : 0;
  return { unitMargin, marginRate };
}

export function resolveProductUnitPrice(
  product: Pick<Product, 'price' | 'pricingType' | 'pricingTiers'>,
  quantity: number
): number {
  const basePrice = Math.max(0, Number(product.price) || 0);
  if (product.pricingType !== 'tiered' || !product.pricingTiers?.length) {
    return basePrice;
  }
  const qty = Math.max(1, Number(quantity) || 1);
  const sortedTiers = [...product.pricingTiers].sort((a, b) => a.minQty - b.minQty);
  const matched = sortedTiers.find((tier) => {
    const min = Math.max(1, Number(tier.minQty) || 1);
    const max =
      tier.maxQty === null || tier.maxQty === undefined || Number.isNaN(Number(tier.maxQty))
        ? Infinity
        : Number(tier.maxQty);
    return qty >= min && qty <= max;
  });
  if (matched) {
    return Math.max(0, Number(matched.unitPrice) || 0);
  }
  const fallbackHighest = [...sortedTiers].reverse().find((t) => qty >= t.minQty);
  return fallbackHighest ? Math.max(0, Number(fallbackHighest.unitPrice) || 0) : basePrice;
}

export function isSkuUnique(
  products: Pick<Product, 'id' | 'sku'>[],
  sku: string,
  excludeId?: string
): boolean {
  const norm = sku.trim().toLowerCase();
  if (!norm) return false;
  return !products.some(
    (p) => (!excludeId || p.id !== excludeId) && (p.sku ?? '').trim().toLowerCase() === norm
  );
}

export function isValidHttpUrl(url?: string): boolean {
  if (!url || !url.trim()) return true;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function validateProductInput(
  input: {
    id?: string;
    name: string;
    sku: string;
    folder?: string;
    lineType?: DocumentLineType;
    discountPercentage?: number;
    price: number;
    unitCost: number;
    pricingType: Product['pricingType'];
    pricingTiers?: Product['pricingTiers'];
    imageUrl?: string;
    productUrl?: string;
  },
  existingProducts: Pick<Product, 'id' | 'sku'>[]
): string | null {
  if (!input.name.trim()) return 'Le nom du produit, service ou remise est obligatoire.';
  if (!input.sku.trim()) return "L'identifiant unique UGS (SKU) est obligatoire.";
  if (!isSkuUnique(existingProducts, input.sku, input.id)) {
    return `Le code UGS (SKU) « ${input.sku.trim()} » est déjà utilisé par un autre produit.`;
  }
  if (input.lineType === 'discount' && input.discountPercentage !== undefined) {
    if (
      !Number.isFinite(input.discountPercentage) ||
      input.discountPercentage < 0 ||
      input.discountPercentage > 100
    ) {
      return 'Le pourcentage de remise doit être compris entre 0 et 100 %.';
    }
  }
  if (Number.isNaN(input.price) || input.price < 0) {
    return input.lineType === 'discount'
      ? 'Le montant de la remise doit être positif ou nul.'
      : 'Le prix unitaire doit être positif ou nul.';
  }
  if (Number.isNaN(input.unitCost) || input.unitCost < 0) {
    return 'Le coût unitaire doit être positif ou nul.';
  }
  if (input.lineType !== 'discount' && input.pricingType === 'tiered') {
    const tiers = input.pricingTiers ?? [];
    if (tiers.length === 0) {
      return 'Ajoutez au moins un palier de volume pour une tarification échelonnée.';
    }
    for (const tier of tiers) {
      if (Number.isNaN(tier.minQty) || tier.minQty < 1) {
        return 'La quantité minimale de chaque palier doit être supérieure ou égale à 1.';
      }
      if (tier.maxQty !== null && tier.maxQty !== undefined && tier.maxQty < tier.minQty) {
        return 'La quantité maximale d’un palier doit être supérieure ou égale à sa quantité minimale.';
      }
      if (Number.isNaN(tier.unitPrice) || tier.unitPrice < 0) {
        return 'Le prix unitaire de chaque palier doit être positif ou nul.';
      }
    }
  }
  if (!isValidHttpUrl(input.imageUrl)) {
    return "L'URL de l'image produit doit commencer par http:// ou https://.";
  }
  if (!isValidHttpUrl(input.productUrl)) {
    return 'Le lien vers la fiche produit du site doit commencer par http:// ou https://.';
  }
  return null;
}

export function resolveInvoiceStatus(
  invoice: Pick<Invoice, 'status' | 'total' | 'paidAmount' | 'dueDate'>,
  referenceDateIso: string
): InvoiceStatus {
  if (invoice.status === 'Annulée' || invoice.status === 'Brouillon') {
    return invoice.status;
  }
  const total = roundCurrency(Number(invoice.total) || 0);
  const paid = roundCurrency(Number(invoice.paidAmount) || 0);
  if (total > 0 && paid >= total) {
    return 'Payée';
  }
  if (paid > 0 && paid < total) {
    return 'Payée partiellement';
  }
  const today = referenceDateIso.slice(0, 10);
  if (invoice.dueDate && invoice.dueDate < today) {
    return 'En retard';
  }
  return 'Émise';
}

export function recalculateInvoiceWithPayments(
  invoice: Invoice,
  allPayments: Payment[],
  referenceDateIso: string
): Invoice {
  const paidAmount = roundCurrency(
    allPayments
      .filter((p) => p.invoiceId === invoice.id)
      .reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  );
  const remainingAmount = Math.max(0, roundCurrency(invoice.total - paidAmount));
  const nextStatus = resolveInvoiceStatus(
    {
      status: invoice.status === 'Brouillon' ? 'Émise' : invoice.status,
      total: invoice.total,
      paidAmount,
      dueDate: invoice.dueDate,
    },
    referenceDateIso
  );
  return {
    ...invoice,
    paidAmount,
    remainingAmount,
    status: nextStatus,
    updatedAt: new Date().toISOString(),
  };
}

// --- Séquences de relance ---
export function addDaysToDateIso(baseDateIso: string, delayDays: number): string {
  const cleanDate = baseDateIso.slice(0, 10);
  const parsed = new Date(`${cleanDate}T12:00:00Z`);
  if (Number.isNaN(parsed.getTime())) {
    return new Date(Date.now() + delayDays * 86400000).toISOString().slice(0, 10);
  }
  parsed.setUTCDate(parsed.getUTCDate() + delayDays);
  return parsed.toISOString().slice(0, 10);
}

export function computeSequenceMetrics(
  enrollments: SequenceEnrollment[],
  steps: SequenceStep[]
) {
  const total = enrollments.length;
  const active = enrollments.filter((e) => e.status === 'active').length;
  const completed = enrollments.filter((e) => e.status === 'completed').length;
  const callsMade = enrollments.reduce((sum, e) => sum + (e.callsMade || 0), 0);
  const meetingsBooked = enrollments.reduce((sum, e) => sum + (e.meetingsBooked || 0), 0);
  const repliesReceived = enrollments.reduce((sum, e) => sum + (e.repliesReceived || 0), 0);
  const responseRate = total > 0 ? Math.round((repliesReceived / total) * 100) : 0;

  const channelMap = new Map<SequenceChannel, { channel: SequenceChannel; steps: number; enrollments: number; replies: number }>();
  for (const ch of ['call', 'email', 'whatsapp', 'task'] as SequenceChannel[]) {
    channelMap.set(ch, { channel: ch, steps: 0, enrollments: 0, replies: 0 });
  }
  for (const s of steps) {
    const bucket = channelMap.get(s.channel);
    if (bucket) bucket.steps += 1;
  }
  for (const enr of enrollments) {
    const enrSteps = steps
      .filter((s) => s.sequenceId === enr.sequenceId)
      .sort((a, b) => a.order - b.order);
    const activeStep = enrSteps[Math.min(enr.currentStep, Math.max(0, enrSteps.length - 1))];
    if (activeStep) {
      const bucket = channelMap.get(activeStep.channel);
      if (bucket) {
        bucket.enrollments += 1;
        bucket.replies += enr.repliesReceived > 0 ? 1 : 0;
      }
    }
  }

  return {
    total,
    active,
    completed,
    callsMade,
    meetingsBooked,
    repliesReceived,
    responseRate,
    byChannel: Array.from(channelMap.values()).map((c) => ({
      ...c,
      responseRate: c.enrollments > 0 ? Math.round((c.replies / c.enrollments) * 100) : 0,
    })),
  };
}

// --- Historique unifié client (Contact ou Entreprise) ---
export function buildUnifiedClientHistory(params: {
  contactId?: string;
  companyId?: string;
  actions: CrmAction[];
  opportunities: Deal[];
  quotes: Quote[];
  invoices: Invoice[];
  payments: Payment[];
  complaints: Complaint[];
  serviceRequests: ServiceRequest[];
  enrollments: SequenceEnrollment[];
  auditLogs: AuditLog[];
  prospects?: { id: string; contactId?: string; companyId?: string }[];
  allowedEntityIds?: Set<string> | null;
}): ClientHistoryEntry[] {
  const {
    contactId,
    companyId,
    actions,
    opportunities,
    quotes,
    invoices,
    payments,
    complaints,
    serviceRequests,
    enrollments,
    auditLogs,
    prospects = [],
    allowedEntityIds,
  } = params;

  const linkedProspectIds = new Set(
    prospects
      .filter((p) => (contactId && p.contactId === contactId) || (companyId && p.companyId === companyId))
      .map((p) => p.id)
  );

  const matchContactOrCompany = (cId?: string, coId?: string, pId?: string) => {
    if (contactId && cId === contactId) return true;
    if (companyId && coId === companyId) return true;
    if (pId && linkedProspectIds.has(pId)) return true;
    return false;
  };

  const canAccessEntity = (entityId: string) =>
    !allowedEntityIds || allowedEntityIds.has(entityId);

  const entries: ClientHistoryEntry[] = [];

  for (const a of actions) {
    if (!canAccessEntity(a.entityId)) continue;
    if (!matchContactOrCompany(a.contactId, a.companyId, a.prospectId)) continue;
    entries.push({
      id: `hist-action-${a.id}`,
      entityId: a.entityId,
      category: 'action',
      interactionType: a.type,
      title: a.title,
      description: a.outcome || a.description || `Statut : ${a.status}`,
      date: a.completedAt || `${a.dueDate}T${a.dueTime || '09:00'}:00`,
      userUid: a.assignedToUid,
      status: a.status,
    });
  }

  for (const d of opportunities) {
    if (!canAccessEntity(d.entityId)) continue;
    if (!matchContactOrCompany(d.contactId, d.companyId, d.prospectId)) continue;
    entries.push({
      id: `hist-opp-${d.id}`,
      entityId: d.entityId,
      category: 'opportunity',
      interactionType: 'Opportunité',
      title: d.name,
      description: `Étape : ${d.stage || d.status}${d.lostReason ? ` · Motif : ${d.lostReason}` : ''}`,
      date: d.updatedAt || d.createdAt,
      userUid: d.ownerUid,
      status: d.status,
      amount: d.amount,
      currency: d.currency,
    });
  }

  for (const q of quotes) {
    if (!canAccessEntity(q.entityId)) continue;
    if (!matchContactOrCompany(q.contactId, q.companyId)) continue;
    entries.push({
      id: `hist-quote-${q.id}`,
      entityId: q.entityId,
      category: 'quote',
      interactionType: 'Devis',
      title: `Devis ${q.quoteNumber}`,
      description: `Validité jusqu'au ${q.validUntil}`,
      date: q.updatedAt || q.issueDate,
      userUid: q.createdByUid,
      status: q.status,
      amount: q.total,
      currency: q.currency,
    });
  }

  const matchedInvoiceIds = new Set<string>();
  const invoiceCurrencyMap = new Map<string, string>();
  for (const inv of invoices) {
    if (!canAccessEntity(inv.entityId)) continue;
    if (!matchContactOrCompany(inv.contactId, inv.companyId)) continue;
    matchedInvoiceIds.add(inv.id);
    invoiceCurrencyMap.set(inv.id, inv.currency || 'MGA');
    entries.push({
      id: `hist-inv-${inv.id}`,
      entityId: inv.entityId,
      category: 'invoice',
      interactionType: 'Facture',
      title: `Facture ${inv.invoiceNumber}`,
      description: `Échéance : ${inv.dueDate} · Payé : ${inv.paidAmount} ${inv.currency}`,
      date: inv.updatedAt || inv.issueDate,
      userUid: inv.createdByUid,
      status: inv.status,
      amount: inv.total,
      currency: inv.currency,
    });
  }

  for (const pay of payments) {
    if (!canAccessEntity(pay.entityId)) continue;
    if (!matchedInvoiceIds.has(pay.invoiceId)) continue;
    entries.push({
      id: `hist-pay-${pay.id}`,
      entityId: pay.entityId,
      category: 'payment',
      interactionType: 'Paiement',
      title: `Paiement (${pay.paymentMethod})`,
      description: pay.reference ? `Réf. ${pay.reference}` : pay.notes || 'Règlement enregistré',
      date: pay.paymentDate || pay.createdAt,
      userUid: pay.recordedByUid,
      status: 'Reçu',
      amount: pay.amount,
      currency: invoiceCurrencyMap.get(pay.invoiceId) ?? 'MGA',
    });
  }

  for (const c of complaints) {
    if (!canAccessEntity(c.entityId)) continue;
    if (!matchContactOrCompany(c.contactId, c.companyId)) continue;
    entries.push({
      id: `hist-comp-${c.id}`,
      entityId: c.entityId,
      category: 'complaint',
      interactionType: 'Réclamation',
      title: c.subject,
      description: c.resolution || c.description,
      date: c.updatedAt || c.createdAt,
      userUid: c.assignedToUid,
      status: c.status,
    });
  }

  for (const sr of serviceRequests) {
    if (!canAccessEntity(sr.entityId)) continue;
    if (!matchContactOrCompany(sr.contactId, sr.companyId)) continue;
    entries.push({
      id: `hist-sr-${sr.id}`,
      entityId: sr.entityId,
      category: 'service_request',
      interactionType: 'Demande supplémentaire',
      title: sr.subject,
      description: sr.description,
      date: sr.createdAt,
      userUid: '',
      status: sr.status,
    });
  }

  for (const enr of enrollments) {
    if (!canAccessEntity(enr.entityId)) continue;
    if (!contactId || enr.contactId !== contactId) continue;
    entries.push({
      id: `hist-seq-${enr.id}`,
      entityId: enr.entityId,
      category: 'sequence',
      interactionType: 'Séquence de relance',
      title: `Inscription séquence · Étape ${enr.currentStep + 1}`,
      description: `Appels : ${enr.callsMade} · Réponses : ${enr.repliesReceived}`,
      date: enr.updatedAt || enr.enrolledAt,
      userUid: '',
      status: enr.status,
    });
  }

  for (const log of auditLogs) {
    if (!canAccessEntity(log.entityId)) continue;
    if (
      (contactId && log.targetId === contactId) ||
      (companyId && log.targetId === companyId) ||
      linkedProspectIds.has(log.targetId)
    ) {
      entries.push({
        id: `hist-log-${log.id}`,
        entityId: log.entityId,
        category: 'status_change',
        interactionType: 'Changement de statut',
        title: log.summary,
        description: `Par ${log.actorName}`,
        date: log.createdAt,
        userUid: log.actorUid,
        status: log.actionType,
      });
    }
  }

  return entries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
}

// --- Reporting & KPIs Direction / Commercial ---
export function computeFinanceKpis(params: {
  quotes: Quote[];
  invoices: Invoice[];
  payments: Payment[];
  opportunities: Deal[];
  referenceDateIso: string;
}) {
  const { quotes, invoices, payments, opportunities, referenceDateIso } = params;
  const activeInvoices = invoices.filter((i) => i.status !== 'Annulée' && i.status !== 'Brouillon');
  const collectedRevenue = roundCurrency(
    payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0)
  );
  const billedRevenue = roundCurrency(
    activeInvoices.reduce((sum, i) => sum + (Number(i.total) || 0), 0)
  );
  const openPipelineValue = roundCurrency(
    opportunities
      .filter((o) => o.status === 'open')
      .reduce((sum, o) => sum + (Number(o.amount) || 0), 0)
  );
  const wonCount = opportunities.filter((o) => o.status === 'won').length;
  const lostCount = opportunities.filter((o) => o.status === 'lost').length;
  const closedCount = wonCount + lostCount;
  const conversionRate = closedCount > 0 ? Math.round((wonCount / closedCount) * 100) : 0;

  const quotesSent = quotes.filter((q) => q.status !== 'Brouillon').length;
  const quotesAccepted = quotes.filter(
    (q) => q.status === 'Accepté' || q.status === 'Converti en facture'
  ).length;
  const invoicesPaid = invoices.filter(
    (i) => resolveInvoiceStatus(i, referenceDateIso) === 'Payée'
  ).length;
  const invoicesOverdue = invoices.filter(
    (i) => resolveInvoiceStatus(i, referenceDateIso) === 'En retard'
  ).length;

  return {
    collectedRevenue,
    billedRevenue,
    openPipelineValue,
    conversionRate,
    quotesSent,
    quotesAccepted,
    invoicesPaid,
    invoicesOverdue,
  };
}

export function computeRevenueByEntity(
  invoices: Invoice[],
  payments: Payment[],
  entities: CrmEntity[]
) {
  return entities.map((entity) => {
    const entityInvoices = invoices.filter(
      (i) => i.entityId === entity.id && i.status !== 'Annulée' && i.status !== 'Brouillon'
    );
    const billed = roundCurrency(entityInvoices.reduce((sum, i) => sum + i.total, 0));
    const collected = roundCurrency(
      payments
        .filter((p) => p.entityId === entity.id)
        .reduce((sum, p) => sum + p.amount, 0)
    );
    return {
      entityId: entity.id,
      name: entity.name,
      color: entity.color,
      billed,
      collected,
    };
  });
}

export function computeLossReasonsBreakdown(opportunities: Deal[]) {
  const counts = new Map<string, { reason: string; count: number; amount: number }>();
  const reasons: LostReason[] = ['Prix', 'Concurrent', 'Timing', 'Pas de budget', 'Autre'];
  for (const r of reasons) {
    counts.set(r, { reason: r, count: 0, amount: 0 });
  }
  for (const opp of opportunities) {
    if (opp.status !== 'lost') continue;
    const key = opp.lostReason || 'Autre';
    const current = counts.get(key) ?? { reason: key, count: 0, amount: 0 };
    current.count += 1;
    current.amount = roundCurrency(current.amount + (Number(opp.amount) || 0));
    counts.set(key, current);
  }
  return Array.from(counts.values()).filter((x) => x.count > 0);
}

export function computeSalesByProduct(
  invoices: Invoice[],
  invoiceItems: InvoiceItem[],
  products: Product[]
) {
  const activeInvoiceIds = new Set(
    invoices.filter((i) => i.status !== 'Annulée' && i.status !== 'Brouillon').map((i) => i.id)
  );
  const map = new Map<string, { name: string; quantity: number; revenue: number }>();

  for (const item of invoiceItems) {
    if (!activeInvoiceIds.has(item.invoiceId)) continue;
    if (isDiscountLine(item)) continue;
    const prod = products.find((p) => p.id === item.productId);
    const key = prod?.name || item.label || 'Prestation diverse';
    const current = map.get(key) ?? { name: key, quantity: 0, revenue: 0 };
    current.quantity += Number(item.quantity) || 0;
    current.revenue = roundCurrency(current.revenue + (Number(item.lineTotal) || 0));
    map.set(key, current);
  }
  return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
}

export function computeSalesByClient(
  invoices: Invoice[],
  companies: Company[],
  contacts: Contact[]
) {
  const map = new Map<string, { clientName: string; billed: number; paid: number; count: number }>();
  for (const inv of invoices) {
    if (inv.status === 'Annulée' || inv.status === 'Brouillon') continue;
    const co = companies.find((c) => c.id === inv.companyId);
    const ct = contacts.find((c) => c.id === inv.contactId);
    const label = co?.legalName || ct?.fullName || 'Client';
    const key = inv.companyId || inv.contactId || inv.id;
    const cur = map.get(key) ?? { clientName: label, billed: 0, paid: 0, count: 0 };
    cur.billed = roundCurrency(cur.billed + inv.total);
    cur.paid = roundCurrency(cur.paid + inv.paidAmount);
    cur.count += 1;
    map.set(key, cur);
  }
  return Array.from(map.values()).sort((a, b) => b.billed - a.billed);
}

export function computeSalesByRep(
  opportunities: Deal[],
  invoices: Invoice[],
  users: UserProfile[]
) {
  const map = new Map<string, { name: string; wonDeals: number; wonAmount: number; billedAmount: number }>();
  for (const u of users) {
    map.set(u.uid, { name: u.displayName, wonDeals: 0, wonAmount: 0, billedAmount: 0 });
  }
  for (const opp of opportunities) {
    if (opp.status !== 'won') continue;
    const bucket = map.get(opp.ownerUid) ?? {
      name: 'Commercial',
      wonDeals: 0,
      wonAmount: 0,
      billedAmount: 0,
    };
    bucket.wonDeals += 1;
    bucket.wonAmount = roundCurrency(bucket.wonAmount + (Number(opp.amount) || 0));
    map.set(opp.ownerUid, bucket);
  }
  for (const inv of invoices) {
    if (inv.status === 'Annulée' || inv.status === 'Brouillon') continue;
    const bucket = map.get(inv.createdByUid) ?? {
      name: 'Commercial',
      wonDeals: 0,
      wonAmount: 0,
      billedAmount: 0,
    };
    bucket.billedAmount = roundCurrency(bucket.billedAmount + inv.total);
    map.set(inv.createdByUid, bucket);
  }
  return Array.from(map.values())
    .filter((r) => r.wonDeals > 0 || r.billedAmount > 0)
    .sort((a, b) => b.wonAmount + b.billedAmount - (a.wonAmount + a.billedAmount));
}

export function computeSalesByPeriod(invoices: Invoice[], payments: Payment[]) {
  const map = new Map<string, { period: string; billed: number; collected: number }>();
  for (const inv of invoices) {
    if (inv.status === 'Annulée' || inv.status === 'Brouillon') continue;
    const period = (inv.issueDate || inv.createdAt).slice(0, 7);
    if (!period) continue;
    const cur = map.get(period) ?? { period, billed: 0, collected: 0 };
    cur.billed = roundCurrency(cur.billed + inv.total);
    map.set(period, cur);
  }
  for (const pay of payments) {
    const period = (pay.paymentDate || pay.createdAt).slice(0, 7);
    if (!period) continue;
    const cur = map.get(period) ?? { period, billed: 0, collected: 0 };
    cur.collected = roundCurrency(cur.collected + pay.amount);
    map.set(period, cur);
  }
  return Array.from(map.values()).sort((a, b) => a.period.localeCompare(b.period));
}

export function computeSatisfactionSummary(surveys: SatisfactionSurvey[]) {
  const answered = surveys.filter((s) => s.rating > 0);
  const averageRating =
    answered.length > 0
      ? Math.round((answered.reduce((sum, s) => sum + s.rating, 0) / answered.length) * 10) / 10
      : 0;
  return {
    totalSurveys: surveys.length,
    answeredCount: answered.length,
    averageRating,
  };
}

// --- Liens d'intégration WhatsApp & Outlook ---
export function buildWhatsAppLink(phone: string, prefillText?: string): string {
  const digits = (phone || '').replace(/[^0-9]/g, '');
  const normalized = digits.startsWith('0') && digits.length === 10 ? `33${digits.slice(1)}` : digits;
  const query = prefillText ? `?text=${encodeURIComponent(prefillText)}` : '';
  return `https://wa.me/${normalized}${query}`;
}

export function buildMailtoLink(email: string, subject?: string, body?: string): string {
  const params = new URLSearchParams();
  if (subject) params.set('subject', subject);
  if (body) params.set('body', body);
  const qs = params.toString();
  return `mailto:${encodeURIComponent(email || '')}${qs ? `?${qs}` : ''}`;
}

export function formatInlineAddress(
  address?: string | null,
  city?: string | null,
  country?: string | null
): string {
  return [address, city, country]
    .map((part) => (part ?? '').trim().replace(/^,+|,+$/g, '').trim())
    .filter((part) => part.length > 0)
    .join(', ');
}

export const DEFAULT_PRODUCT_FOLDERS = [
  'Catalogue général',
  'Hébergement & Bureaux',
  'Conseil & Formation',
  'Studio & Communication',
  'Artisanat & Décoration',
  'Offres & Remises',
] as const;

export const DEFAULT_PRODUCT_CATEGORIES = [
  'Services',
  'Conseil',
  'Formation',
  'Domiciliation',
  'Communication',
  'Artisanat',
  'Abonnement',
  'Remises & Offres',
] as const;

export function buildCatalogOptions(
  existingValues: Array<string | undefined | null>,
  defaults: readonly string[],
  ...extraValues: Array<string | undefined | null>
): string[] {
  const seen = new Map<string, string>();
  for (const raw of [...defaults, ...existingValues, ...extraValues]) {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase('fr');
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'fr'));
}

export function dedupeCatalogValues(values: Array<string | undefined | null>): string[] {
  const seen = new Map<string, string>();
  for (const raw of values) {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLocaleLowerCase('fr');
    if (!seen.has(key)) {
      seen.set(key, trimmed);
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.localeCompare(b, 'fr'));
}

export function getManagedCatalogList(
  configuredList: string[] | undefined,
  defaults: readonly string[],
  existingProductValues: Array<string | undefined | null>
): string[] {
  if (configuredList !== undefined) {
    return dedupeCatalogValues(configuredList);
  }
  return buildCatalogOptions(existingProductValues, defaults);
}

export function resolveManagedCatalogOptions(
  configuredList: string[] | undefined,
  defaults: readonly string[],
  existingProductValues: Array<string | undefined | null>,
  ...extraValues: Array<string | undefined | null>
): string[] {
  const base = getManagedCatalogList(configuredList, defaults, existingProductValues);
  return dedupeCatalogValues([...base, ...extraValues]);
}

export function addManagedCatalogValue(currentList: string[], rawValue: string): string[] {
  const trimmed = rawValue.trim();
  if (!trimmed) return dedupeCatalogValues(currentList);
  return dedupeCatalogValues([...currentList, trimmed]);
}

export function renameManagedCatalogValue(
  currentList: string[],
  oldValue: string,
  newValue: string
): string[] {
  const oldKey = oldValue.trim().toLocaleLowerCase('fr');
  const cleanNew = newValue.trim();
  if (!cleanNew) return dedupeCatalogValues(currentList);
  const replaced = currentList.map((item) =>
    item.trim().toLocaleLowerCase('fr') === oldKey ? cleanNew : item
  );
  if (!replaced.some((item) => item.trim().toLocaleLowerCase('fr') === cleanNew.toLocaleLowerCase('fr'))) {
    replaced.push(cleanNew);
  }
  return dedupeCatalogValues(replaced);
}

export function removeManagedCatalogValue(currentList: string[], valueToRemove: string): string[] {
  const targetKey = valueToRemove.trim().toLocaleLowerCase('fr');
  return dedupeCatalogValues(
    currentList.filter((item) => item.trim().toLocaleLowerCase('fr') !== targetKey)
  );
}

export interface FormattedDescriptionLine {
  kind: 'blank' | 'bullet' | 'text';
  raw: string;
  bullet?: string;
  content: string;
  indentLevel: number;
}

export function parseFormattedDescriptionLines(
  description?: string | null
): FormattedDescriptionLine[] {
  if (!description || !description.trim()) return [];
  const normalized = description.replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');

  // Trim leading/trailing completely empty lines while keeping internal blank lines
  let start = 0;
  let end = rawLines.length - 1;
  while (start <= end && rawLines[start].trim() === '') start += 1;
  while (end >= start && rawLines[end].trim() === '') end -= 1;

  const result: FormattedDescriptionLine[] = [];
  for (let i = start; i <= end; i += 1) {
    const raw = rawLines[i];
    if (raw.trim() === '') {
      result.push({ kind: 'blank', raw, content: '', indentLevel: 0 });
      continue;
    }
    const leadingSpacesMatch = raw.match(/^(\s*)/);
    const leadingLen = leadingSpacesMatch ? leadingSpacesMatch[1].length : 0;
    const indentLevel = leadingLen >= 2 ? 1 : 0;
    const trimmedStart = raw.trimStart();
    const bulletMatch = trimmedStart.match(/^([-•*])\s+(.+)$/);
    if (bulletMatch) {
      result.push({
        kind: 'bullet',
        raw,
        bullet: bulletMatch[1],
        content: bulletMatch[2].trimEnd(),
        indentLevel,
      });
    } else {
      result.push({
        kind: 'text',
        raw,
        content: trimmedStart.trimEnd(),
        indentLevel,
      });
    }
  }
  return result;
}

export function computeRemovedLineItemIds(
  existingItems: Array<{ id: string }>,
  nextItems: Array<{ id?: string }>
): string[] {
  const nextIds = new Set(
    nextItems
      .map((item) => item.id)
      .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
  );
  const seenRemoved = new Set<string>();
  const removed: string[] = [];
  for (const existing of existingItems) {
    if (!existing.id || nextIds.has(existing.id) || seenRemoved.has(existing.id)) continue;
    seenRemoved.add(existing.id);
    removed.push(existing.id);
  }
  return removed;
}

export interface QuoteDeletionPlan {
  quoteId: string;
  removedQuoteItemIds: string[];
  unlinkedInvoiceIds: string[];
}

export function buildQuoteDeletionPlan(params: {
  quoteId: string;
  quoteItems: Array<Pick<QuoteItem, 'id' | 'quoteId'>>;
  invoices: Array<Pick<Invoice, 'id' | 'quoteId'>>;
}): QuoteDeletionPlan {
  const { quoteId, quoteItems, invoices } = params;
  return {
    quoteId,
    removedQuoteItemIds: quoteItems
      .filter((item) => item.quoteId === quoteId)
      .map((item) => item.id),
    unlinkedInvoiceIds: invoices
      .filter((inv) => inv.quoteId === quoteId)
      .map((inv) => inv.id),
  };
}

export function applyQuoteDeletionToState(params: {
  quoteId: string;
  quotes: Quote[];
  quoteItems: QuoteItem[];
  invoices: Invoice[];
  updatedAtIso?: string;
}): {
  quotes: Quote[];
  quoteItems: QuoteItem[];
  invoices: Invoice[];
  plan: QuoteDeletionPlan;
} {
  const {
    quoteId,
    quotes,
    quoteItems,
    invoices,
    updatedAtIso = new Date().toISOString(),
  } = params;
  const plan = buildQuoteDeletionPlan({ quoteId, quoteItems, invoices });
  const unlinkedSet = new Set(plan.unlinkedInvoiceIds);
  return {
    quotes: quotes.filter((q) => q.id !== quoteId),
    quoteItems: quoteItems.filter((item) => item.quoteId !== quoteId),
    invoices: invoices.map((inv) => {
      if (!unlinkedSet.has(inv.id)) return inv;
      const next = { ...inv, updatedAt: updatedAtIso };
      delete next.quoteId;
      return next;
    }),
    plan,
  };
}

export interface InvoiceDeletionPlan {
  invoiceId: string;
  removedInvoiceItemIds: string[];
  removedPaymentIds: string[];
  removedNotificationIds: string[];
  revertedQuoteUpdates: Array<{ quoteId: string; nextStatus: QuoteStatus }>;
  unlinkedDepositConsumerInvoiceIds: string[];
}

export function buildInvoiceDeletionPlan(params: {
  invoiceId: string;
  invoiceItems: Array<Pick<InvoiceItem, 'id' | 'invoiceId'>>;
  payments: Array<Pick<Payment, 'id' | 'invoiceId'>>;
  notifications: Array<Pick<CrmNotification, 'id' | 'invoiceId'>>;
  quotes: Array<Pick<Quote, 'id' | 'convertedInvoiceId' | 'status'>>;
  invoices: Array<Pick<Invoice, 'id' | 'deductedDepositInvoiceId'>>;
}): InvoiceDeletionPlan {
  const { invoiceId, invoiceItems, payments, notifications, quotes, invoices } = params;
  return {
    invoiceId,
    removedInvoiceItemIds: invoiceItems
      .filter((item) => item.invoiceId === invoiceId)
      .map((item) => item.id),
    removedPaymentIds: payments
      .filter((p) => p.invoiceId === invoiceId)
      .map((p) => p.id),
    removedNotificationIds: notifications
      .filter((n) => n.invoiceId === invoiceId)
      .map((n) => n.id),
    revertedQuoteUpdates: quotes
      .filter((q) => q.convertedInvoiceId === invoiceId)
      .map((q) => ({
        quoteId: q.id,
        nextStatus: q.status === 'Converti en facture' ? 'Accepté' : q.status,
      })),
    unlinkedDepositConsumerInvoiceIds: invoices
      .filter((inv) => inv.id !== invoiceId && inv.deductedDepositInvoiceId === invoiceId)
      .map((inv) => inv.id),
  };
}

export function applyInvoiceDeletionToState(params: {
  invoiceId: string;
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  payments: Payment[];
  notifications: CrmNotification[];
  quotes: Quote[];
  updatedAtIso?: string;
}): {
  invoices: Invoice[];
  invoiceItems: InvoiceItem[];
  payments: Payment[];
  notifications: CrmNotification[];
  quotes: Quote[];
  plan: InvoiceDeletionPlan;
} {
  const {
    invoiceId,
    invoices,
    invoiceItems,
    payments,
    notifications,
    quotes,
    updatedAtIso = new Date().toISOString(),
  } = params;
  const plan = buildInvoiceDeletionPlan({
    invoiceId,
    invoiceItems,
    payments,
    notifications,
    quotes,
    invoices,
  });
  const revertedQuoteMap = new Map(
    plan.revertedQuoteUpdates.map((entry) => [entry.quoteId, entry.nextStatus])
  );
  const unlinkedDepositConsumers = new Set(plan.unlinkedDepositConsumerInvoiceIds);

  return {
    invoices: invoices
      .filter((inv) => inv.id !== invoiceId)
      .map((inv) => {
        if (!unlinkedDepositConsumers.has(inv.id)) return inv;
        const next = { ...inv, updatedAt: updatedAtIso };
        delete next.deductedDepositInvoiceId;
        return next;
      }),
    invoiceItems: invoiceItems.filter((item) => item.invoiceId !== invoiceId),
    payments: payments.filter((p) => p.invoiceId !== invoiceId),
    notifications: notifications.filter((n) => n.invoiceId !== invoiceId),
    quotes: quotes.map((q) => {
      const nextStatus = revertedQuoteMap.get(q.id);
      if (!nextStatus) return q;
      const next: Quote = { ...q, status: nextStatus, updatedAt: updatedAtIso };
      delete next.convertedInvoiceId;
      return next;
    }),
    plan,
  };
}

export interface InvoiceRubberStampSpec {
  variant: 'paid' | 'overdue';
  label: 'PAYÉ' | 'EN RETARD';
  hex: string;
  rgb: [number, number, number];
}

export function getInvoiceRubberStampSpec(
  kind: 'invoice' | 'quote',
  invoiceStatus?: InvoiceStatus | null
): InvoiceRubberStampSpec | null {
  if (kind !== 'invoice' || !invoiceStatus) return null;
  if (invoiceStatus === 'Payée') {
    return {
      variant: 'paid',
      label: 'PAYÉ',
      hex: '#1D4ED8',
      rgb: [29, 78, 216],
    };
  }
  if (invoiceStatus === 'En retard') {
    return {
      variant: 'overdue',
      label: 'EN RETARD',
      hex: '#DC2626',
      rgb: [220, 38, 38],
    };
  }
  return null;
}

export function formatStampDateFr(dateStr?: string | null): string {
  if (!dateStr) return '';
  const clean = dateStr.trim().slice(0, 10);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return '';
  const d = String(parsed.getUTCDate()).padStart(2, '0');
  const m = String(parsed.getUTCMonth() + 1).padStart(2, '0');
  const y = parsed.getUTCFullYear();
  return `${d}/${m}/${y}`;
}

export function computeOverdueDays(
  dueDate?: string | null,
  referenceDateIso?: string | null
): number {
  if (!dueDate) return 0;
  const dueClean = dueDate.trim().slice(0, 10);
  const dueMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueClean);
  if (!dueMatch) return 0;
  const refClean = (referenceDateIso || new Date().toISOString()).trim().slice(0, 10);
  const refMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(refClean);
  if (!refMatch) return 0;
  const dueMs = Date.UTC(Number(dueMatch[1]), Number(dueMatch[2]) - 1, Number(dueMatch[3]));
  const refMs = Date.UTC(Number(refMatch[1]), Number(refMatch[2]) - 1, Number(refMatch[3]));
  const diffDays = Math.floor((refMs - dueMs) / 86_400_000);
  return diffDays > 0 ? diffDays : 0;
}

export function getLatestPaymentDateForInvoice(
  invoiceId: string,
  payments: Pick<Payment, 'invoiceId' | 'paymentDate' | 'createdAt'>[]
): string | undefined {
  let latest = '';
  for (const p of payments) {
    if (p.invoiceId !== invoiceId) continue;
    const candidate = (p.paymentDate || p.createdAt || '').trim();
    if (!candidate) continue;
    if (
      !latest ||
      candidate.slice(0, 10) > latest.slice(0, 10) ||
      (candidate.slice(0, 10) === latest.slice(0, 10) && candidate > latest)
    ) {
      latest = candidate;
    }
  }
  return latest || undefined;
}

export function getInvoiceRubberStampSubLabel(params: {
  kind: 'invoice' | 'quote';
  invoiceStatus?: InvoiceStatus | null;
  paymentDate?: string | null;
  dueDate?: string | null;
  referenceDateIso?: string | null;
}): string | null {
  if (params.kind !== 'invoice' || !params.invoiceStatus) return null;
  if (params.invoiceStatus === 'Payée') {
    const formatted = formatStampDateFr(params.paymentDate);
    return formatted ? `LE ${formatted}` : null;
  }
  if (params.invoiceStatus === 'En retard') {
    const days = computeOverdueDays(params.dueDate, params.referenceDateIso);
    if (days > 0) {
      return `RETARD : ${days} ${days === 1 ? 'JOUR' : 'JOURS'}`;
    }
    const dueFormatted = formatStampDateFr(params.dueDate);
    return dueFormatted ? `ÉCH. ${dueFormatted}` : null;
  }
  return null;
}

function isSafeHttpUrlForFirestore(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return trimmed.length > 0 && trimmed.length <= 500 && /^https?:\/\/[^\s<>"]+$/i.test(trimmed);
}

function cleanOptionalString(val: unknown, maxLen: number): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, maxLen);
}

function cleanOptionalId(val: unknown): string | undefined {
  if (typeof val !== 'string') return undefined;
  const trimmed = val.trim();
  if (!trimmed || !/^[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) return undefined;
  return trimmed;
}

export function sanitizeCounterEntityCode(entityCode?: string | null): string {
  const cleaned = (entityCode || 'GRP').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16);
  return cleaned || 'GRP';
}

function safeNonNegNumber(val: unknown): number {
  const num = Number(val);
  return Number.isFinite(num) ? Math.max(0, num) : 0;
}

export function sanitizeQuoteForWrite(quote: Quote): Record<string, unknown> {
  const showEuro = Boolean(
    quote.showEuroConversion &&
      typeof quote.euroExchangeRate === 'number' &&
      Number.isFinite(quote.euroExchangeRate) &&
      quote.euroExchangeRate > 0
  );
  const clean: Record<string, unknown> = {
    id: (quote.id || '').trim().slice(0, 128),
    entityId: (quote.entityId || '').trim().slice(0, 128),
    contactId: (quote.contactId || '').trim().slice(0, 128),
    quoteNumber: (quote.quoteNumber || 'DEV').trim().slice(0, 60),
    status: quote.status,
    issueDate: (quote.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 40),
    validUntil: (quote.validUntil || quote.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 40),
    currency: (quote.currency || 'MGA').trim().slice(0, 10) || 'MGA',
    subtotal: safeNonNegNumber(quote.subtotal),
    vatAmount: safeNonNegNumber(quote.vatAmount),
    total: safeNonNegNumber(quote.total),
    showEuroConversion: showEuro,
    createdByUid: (quote.createdByUid || 'system').trim().slice(0, 128) || 'system',
  };

  const companyId = cleanOptionalId(quote.companyId);
  if (companyId) clean.companyId = companyId;
  const opportunityId = cleanOptionalId(quote.opportunityId);
  if (opportunityId) clean.opportunityId = opportunityId;
  if (typeof quote.notes === 'string') clean.notes = quote.notes.slice(0, 3000);
  if (typeof quote.legalMentions === 'string') clean.legalMentions = quote.legalMentions.slice(0, 3000);
  if (showEuro) {
    clean.euroExchangeRate = Number(quote.euroExchangeRate);
    const bankName = cleanOptionalString(quote.euroBankName, 120);
    if (bankName !== undefined) clean.euroBankName = bankName;
    const rateDate = cleanOptionalString(quote.euroRateDate, 40);
    if (rateDate !== undefined) clean.euroRateDate = rateDate;
  }
  if (isSafeHttpUrlForFirestore(quote.pdfUrl)) {
    clean.pdfUrl = quote.pdfUrl.trim();
  }
  const acceptedAt = cleanOptionalString(quote.acceptedAt, 40);
  if (acceptedAt) clean.acceptedAt = acceptedAt;
  const refusedAt = cleanOptionalString(quote.refusedAt, 40);
  if (refusedAt) clean.refusedAt = refusedAt;
  const convertedInvoiceId = cleanOptionalId(quote.convertedInvoiceId);
  if (convertedInvoiceId) clean.convertedInvoiceId = convertedInvoiceId;

  return clean;
}

export function sanitizeQuoteItemForWrite(item: QuoteItem): Record<string, unknown> {
  const isDiscount = item.lineType === 'discount';
  const clean: Record<string, unknown> = {
    id: (item.id || '').trim().slice(0, 128),
    quoteId: (item.quoteId || '').trim().slice(0, 128),
    entityId: (item.entityId || '').trim().slice(0, 128),
    label: (item.label || 'Prestation').trim().slice(0, 200) || 'Prestation',
    quantity: safeNonNegNumber(item.quantity),
    unitPrice: safeNonNegNumber(item.unitPrice),
    vatRate: safeNonNegNumber(item.vatRate),
    lineTotal: safeNonNegNumber(item.lineTotal),
    orderIndex: safeNonNegNumber(item.orderIndex),
  };
  const productId = cleanOptionalId(item.productId);
  if (productId) clean.productId = productId;
  if (isDiscount) {
    clean.lineType = 'discount';
    if (
      item.discountPercentage !== undefined &&
      item.discountPercentage !== null &&
      Number.isFinite(Number(item.discountPercentage))
    ) {
      clean.discountPercentage = Math.max(0, Math.min(100, Number(item.discountPercentage)));
    }
  } else if (item.lineType === 'item') {
    clean.lineType = 'item';
  }
  if (typeof item.description === 'string') {
    clean.description = item.description.slice(0, 2000);
  }
  return clean;
}

export function sanitizeInvoiceForWrite(invoice: Invoice): Record<string, unknown> {
  const showEuro = Boolean(
    invoice.showEuroConversion &&
      typeof invoice.euroExchangeRate === 'number' &&
      Number.isFinite(invoice.euroExchangeRate) &&
      invoice.euroExchangeRate > 0
  );
  const clean: Record<string, unknown> = {
    id: (invoice.id || '').trim().slice(0, 128),
    entityId: (invoice.entityId || '').trim().slice(0, 128),
    contactId: (invoice.contactId || '').trim().slice(0, 128),
    invoiceNumber: (invoice.invoiceNumber || 'FAC').trim().slice(0, 60),
    status: invoice.status,
    issueDate: (invoice.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 40),
    dueDate: (invoice.dueDate || invoice.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 40),
    currency: (invoice.currency || 'MGA').trim().slice(0, 10) || 'MGA',
    subtotal: safeNonNegNumber(invoice.subtotal),
    vatAmount: safeNonNegNumber(invoice.vatAmount),
    total: safeNonNegNumber(invoice.total),
    paidAmount: safeNonNegNumber(invoice.paidAmount),
    remainingAmount: safeNonNegNumber(invoice.remainingAmount),
    showEuroConversion: showEuro,
    createdByUid: (invoice.createdByUid || 'system').trim().slice(0, 128) || 'system',
  };

  const companyId = cleanOptionalId(invoice.companyId);
  if (companyId) clean.companyId = companyId;
  const quoteId = cleanOptionalId(invoice.quoteId);
  if (quoteId) clean.quoteId = quoteId;
  if (
    invoice.invoiceType === 'standard' ||
    invoice.invoiceType === 'deposit' ||
    invoice.invoiceType === 'balance'
  ) {
    clean.invoiceType = invoice.invoiceType;
  }
  if (
    typeof invoice.depositPercentage === 'number' &&
    Number.isFinite(invoice.depositPercentage) &&
    invoice.depositPercentage > 0 &&
    invoice.depositPercentage <= 100
  ) {
    clean.depositPercentage = invoice.depositPercentage;
  }
  const deductedDepositInvoiceId = cleanOptionalId(invoice.deductedDepositInvoiceId);
  if (deductedDepositInvoiceId) clean.deductedDepositInvoiceId = deductedDepositInvoiceId;
  if (
    typeof invoice.deductedDepositAmount === 'number' &&
    Number.isFinite(invoice.deductedDepositAmount) &&
    invoice.deductedDepositAmount >= 0
  ) {
    clean.deductedDepositAmount = invoice.deductedDepositAmount;
  }
  if (
    invoice.approvalStatus === 'pending_approval' ||
    invoice.approvalStatus === 'approved' ||
    invoice.approvalStatus === 'rejected'
  ) {
    clean.approvalStatus = invoice.approvalStatus;
  }

  const submittedForApprovalAt = cleanOptionalString(invoice.submittedForApprovalAt, 40);
  if (submittedForApprovalAt) clean.submittedForApprovalAt = submittedForApprovalAt;
  const submittedByUid = cleanOptionalId(invoice.submittedByUid);
  if (submittedByUid) clean.submittedByUid = submittedByUid;
  const submittedByName = cleanOptionalString(invoice.submittedByName, 120);
  if (submittedByName) clean.submittedByName = submittedByName;

  const approvedByUid = cleanOptionalId(invoice.approvedByUid);
  if (approvedByUid) clean.approvedByUid = approvedByUid;
  const approvedByName = cleanOptionalString(invoice.approvedByName, 120);
  if (approvedByName) clean.approvedByName = approvedByName;
  const approvedAt = cleanOptionalString(invoice.approvedAt, 40);
  if (approvedAt) clean.approvedAt = approvedAt;

  const rejectedByUid = cleanOptionalId(invoice.rejectedByUid);
  if (rejectedByUid) clean.rejectedByUid = rejectedByUid;
  const rejectedByName = cleanOptionalString(invoice.rejectedByName, 120);
  if (rejectedByName) clean.rejectedByName = rejectedByName;
  const rejectedAt = cleanOptionalString(invoice.rejectedAt, 40);
  if (rejectedAt) clean.rejectedAt = rejectedAt;
  const rejectedReason = cleanOptionalString(invoice.rejectedReason, 500);
  if (rejectedReason) clean.rejectedReason = rejectedReason;

  if (showEuro) {
    clean.euroExchangeRate = Number(invoice.euroExchangeRate);
    const bankName = cleanOptionalString(invoice.euroBankName, 120);
    if (bankName !== undefined) clean.euroBankName = bankName;
    const rateDate = cleanOptionalString(invoice.euroRateDate, 40);
    if (rateDate !== undefined) clean.euroRateDate = rateDate;
  }

  if (typeof invoice.legalMentions === 'string') {
    clean.legalMentions = invoice.legalMentions.slice(0, 3000);
  }
  if (typeof invoice.notes === 'string') {
    clean.notes = invoice.notes.slice(0, 3000);
  }
  if (isSafeHttpUrlForFirestore(invoice.pdfUrl)) {
    clean.pdfUrl = invoice.pdfUrl.trim();
  }

  return clean;
}

export function sanitizeInvoiceItemForWrite(item: InvoiceItem): Record<string, unknown> {
  const isDiscount = item.lineType === 'discount';
  const clean: Record<string, unknown> = {
    id: (item.id || '').trim().slice(0, 128),
    invoiceId: (item.invoiceId || '').trim().slice(0, 128),
    entityId: (item.entityId || '').trim().slice(0, 128),
    label: (item.label || 'Prestation').trim().slice(0, 200) || 'Prestation',
    quantity: safeNonNegNumber(item.quantity),
    unitPrice: safeNonNegNumber(item.unitPrice),
    vatRate: safeNonNegNumber(item.vatRate),
    lineTotal: safeNonNegNumber(item.lineTotal),
    orderIndex: safeNonNegNumber(item.orderIndex),
  };
  const productId = cleanOptionalId(item.productId);
  if (productId) clean.productId = productId;
  if (isDiscount) {
    clean.lineType = 'discount';
    if (
      item.discountPercentage !== undefined &&
      item.discountPercentage !== null &&
      Number.isFinite(Number(item.discountPercentage))
    ) {
      clean.discountPercentage = Math.max(0, Math.min(100, Number(item.discountPercentage)));
    }
  } else if (item.lineType === 'item') {
    clean.lineType = 'item';
  }
  if (typeof item.description === 'string') {
    clean.description = item.description.slice(0, 2000);
  }
  return clean;
}

export function sanitizeNotificationForWrite(
  notification: CrmNotification
): Record<string, unknown> {
  const clean: Record<string, unknown> = {
    id: notification.id,
    type: notification.type,
    entityId: notification.entityId,
    invoiceId: notification.invoiceId,
    invoiceNumber: (notification.invoiceNumber || '-').trim().slice(0, 60) || '-',
    title: (notification.title || 'Notification').trim().slice(0, 200) || 'Notification',
    message: (notification.message || 'Notification').trim().slice(0, 600) || 'Notification',
    actorUid: (notification.actorUid || 'system').trim().slice(0, 128) || 'system',
    recipientRoles: Array.isArray(notification.recipientRoles)
      ? notification.recipientRoles.slice(0, 10)
      : [],
    readByUids: Array.isArray(notification.readByUids)
      ? Array.from(new Set(notification.readByUids.filter((v) => typeof v === 'string' && v.trim()))).slice(0, 100)
      : [],
  };
  const actorName = cleanOptionalString(notification.actorName, 120);
  if (actorName) clean.actorName = actorName;
  const targetUserUid = cleanOptionalId(notification.targetUserUid);
  if (targetUserUid) clean.targetUserUid = targetUserUid;
  return clean;
}

const VALID_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s<>"]+$/i;
const ALLOWED_INVOICE_STATUSES = [
  'Brouillon',
  'Émise',
  'Payée partiellement',
  'Payée',
  'En retard',
  'Annulée',
];
const ALLOWED_INVOICE_TYPES = ['standard', 'deposit', 'balance'];
const ALLOWED_APPROVAL_STATUSES = ['pending_approval', 'approved', 'rejected'];
const ALLOWED_QUOTE_STATUSES = [
  'Brouillon',
  'Envoyé',
  'Accepté',
  'Refusé',
  'Expiré',
  'Converti en facture',
];
const INVOICE_REQUIRED_CLIENT_KEYS = [
  'id',
  'entityId',
  'contactId',
  'invoiceNumber',
  'status',
  'issueDate',
  'dueDate',
  'currency',
  'subtotal',
  'vatAmount',
  'total',
  'paidAmount',
  'remainingAmount',
  'createdByUid',
];
const INVOICE_ALLOWED_KEYS = new Set([
  'id',
  'entityId',
  'contactId',
  'companyId',
  'quoteId',
  'invoiceNumber',
  'invoiceType',
  'depositPercentage',
  'deductedDepositInvoiceId',
  'deductedDepositAmount',
  'status',
  'approvalStatus',
  'submittedForApprovalAt',
  'submittedByUid',
  'submittedByName',
  'approvedByUid',
  'approvedByName',
  'approvedAt',
  'rejectedByUid',
  'rejectedByName',
  'rejectedAt',
  'rejectedReason',
  'showEuroConversion',
  'euroExchangeRate',
  'euroBankName',
  'euroRateDate',
  'issueDate',
  'dueDate',
  'currency',
  'subtotal',
  'vatAmount',
  'total',
  'paidAmount',
  'remainingAmount',
  'legalMentions',
  'notes',
  'createdByUid',
  'pdfUrl',
  'createdAt',
  'updatedAt',
]);
const INVOICE_ITEM_REQUIRED_KEYS = [
  'id',
  'invoiceId',
  'entityId',
  'label',
  'quantity',
  'unitPrice',
  'vatRate',
  'lineTotal',
  'orderIndex',
];
const INVOICE_ITEM_ALLOWED_KEYS = new Set([
  'id',
  'invoiceId',
  'entityId',
  'productId',
  'lineType',
  'discountPercentage',
  'label',
  'description',
  'quantity',
  'unitPrice',
  'vatRate',
  'lineTotal',
  'orderIndex',
]);

function checkOptionalStringField(
  record: Record<string, unknown>,
  key: string,
  minLen: number,
  maxLen: number
): string | null {
  if (!(key in record)) return null;
  const val = record[key];
  if (typeof val !== 'string') return `${key} n'est pas une chaîne (${typeof val}).`;
  if (val.length < minLen || val.length > maxLen) {
    return `${key} longueur invalide (${val.length}, attendu ${minLen}..${maxLen}).`;
  }
  return null;
}

export function diagnoseQuoteDocForFullQuoteRule(
  quoteDoc: Record<string, unknown>
): string[] {
  const issues: string[] = [];
  const required = [
    'id',
    'entityId',
    'contactId',
    'quoteNumber',
    'status',
    'issueDate',
    'validUntil',
    'currency',
    'subtotal',
    'vatAmount',
    'total',
    'createdByUid',
    'createdAt',
    'updatedAt',
  ];
  const allowed = new Set([
    ...required,
    'companyId',
    'opportunityId',
    'notes',
    'legalMentions',
    'showEuroConversion',
    'euroExchangeRate',
    'euroBankName',
    'euroRateDate',
    'pdfUrl',
    'acceptedAt',
    'refusedAt',
    'convertedInvoiceId',
  ]);
  for (const req of required) {
    if (!(req in quoteDoc)) issues.push(`champ requis « ${req} » absent`);
  }
  for (const key of Object.keys(quoteDoc)) {
    if (!allowed.has(key)) issues.push(`champ non autorisé « ${key} »`);
  }
  if ('id' in quoteDoc && !VALID_ID_RE.test(String(quoteDoc.id ?? ''))) {
    issues.push('id invalide');
  }
  if ('entityId' in quoteDoc && !VALID_ID_RE.test(String(quoteDoc.entityId ?? ''))) {
    issues.push('entityId invalide');
  }
  if ('createdByUid' in quoteDoc && !VALID_ID_RE.test(String(quoteDoc.createdByUid ?? ''))) {
    issues.push('createdByUid invalide');
  }
  if ('contactId' in quoteDoc && (typeof quoteDoc.contactId !== 'string' || quoteDoc.contactId.length < 1 || quoteDoc.contactId.length > 128)) {
    issues.push('contactId invalide');
  }
  if ('quoteNumber' in quoteDoc && (typeof quoteDoc.quoteNumber !== 'string' || quoteDoc.quoteNumber.length < 3 || quoteDoc.quoteNumber.length > 60)) {
    issues.push('quoteNumber invalide');
  }
  if ('status' in quoteDoc && !ALLOWED_QUOTE_STATUSES.includes(String(quoteDoc.status ?? ''))) {
    issues.push('status invalide');
  }
  for (const [strKey, minLen, maxLen] of [
    ['issueDate', 1, 40],
    ['validUntil', 1, 40],
    ['currency', 1, 10],
    ['companyId', 0, 128],
    ['opportunityId', 0, 128],
    ['convertedInvoiceId', 0, 128],
    ['notes', 0, 3000],
    ['legalMentions', 0, 3000],
    ['euroBankName', 0, 120],
    ['euroRateDate', 0, 40],
    ['acceptedAt', 0, 40],
    ['refusedAt', 0, 40],
  ] as const) {
    const err = checkOptionalStringField(quoteDoc, strKey, minLen, maxLen);
    if (err) issues.push(err);
  }
  for (const numKey of ['subtotal', 'vatAmount', 'total'] as const) {
    if (numKey in quoteDoc) {
      const n = quoteDoc[numKey];
      if (typeof n !== 'number' || !Number.isFinite(n) || n < 0) {
        issues.push(`${numKey} invalide`);
      }
    }
  }
  if ('showEuroConversion' in quoteDoc && typeof quoteDoc.showEuroConversion !== 'boolean') {
    issues.push('showEuroConversion invalide');
  }
  if ('pdfUrl' in quoteDoc) {
    const pdf = quoteDoc.pdfUrl;
    if (typeof pdf !== 'string' || (pdf.length > 0 && !SAFE_HTTP_URL_RE.test(pdf)) || pdf.length > 500) {
      issues.push('pdfUrl invalide');
    }
  }
  if ('euroExchangeRate' in quoteDoc) {
    const r = quoteDoc.euroExchangeRate;
    if (typeof r !== 'number' || !Number.isFinite(r) || r <= 0) {
      issues.push('euroExchangeRate invalide');
    }
  }
  return issues;
}

export interface InvoiceBatchRuleDiagnosis {
  failingPath?: string;
  failingOperation?: 'create' | 'update';
  reasons: string[];
}

export function diagnoseInvoiceWritePayloadsForRules(params: {
  invoice: Record<string, unknown>;
  items: Record<string, unknown>[];
  isNew: boolean;
  authUid?: string | null;
  emailVerified?: boolean | null;
  userDoc?: Record<string, unknown> | null;
  userReadError?: string | null;
  convertQuoteId?: string;
  quoteDoc?: Record<string, unknown> | null;
  quoteReadError?: string | null;
}): InvoiceBatchRuleDiagnosis {
  const {
    invoice,
    items,
    isNew,
    authUid,
    emailVerified,
    userDoc,
    userReadError,
    convertQuoteId,
    quoteDoc,
    quoteReadError,
  } = params;
  const reasons: string[] = [];
  let failingPath: string | undefined;
  let failingOperation: 'create' | 'update' | undefined;

  if (!authUid) {
    reasons.push('Session Firebase absente (authUid vide).');
    return { failingPath: 'users/unknown', failingOperation: 'create', reasons };
  }
  if (emailVerified !== true) {
    reasons.push('Email Firebase Auth non vérifié (email_verified != true).');
    return { failingPath: `users/${authUid}`, failingOperation: 'create', reasons };
  }

  let resolvedRole = '';
  let resolvedEntityIds: unknown[] = [];

  if (userReadError) {
    reasons.push(`Lecture du profil users/${authUid} refusée (${userReadError}).`);
    failingPath = failingPath ?? `users/${authUid}`;
  } else if (userDoc !== undefined) {
    if (!userDoc) {
      reasons.push(`Document utilisateur users/${authUid} introuvable dans Firestore.`);
      failingPath = failingPath ?? `users/${authUid}`;
    } else {
      if (userDoc.active !== true) {
        reasons.push(`Compte users/${authUid} inactif (active != true).`);
        failingPath = failingPath ?? `users/${authUid}`;
      }
      resolvedRole = String(userDoc.role ?? '');
      if (!['super_admin', 'entity_admin', 'manager', 'sales'].includes(resolvedRole)) {
        reasons.push(`Rôle Firestore « ${resolvedRole || 'aucun'} » insuffisant pour facturer.`);
        failingPath = failingPath ?? `users/${authUid}`;
      }
      const entityId = String(invoice.entityId ?? '');
      resolvedEntityIds = Array.isArray(userDoc.entityIds) ? userDoc.entityIds : [];
      if (resolvedRole !== 'super_admin' && !resolvedEntityIds.includes(entityId)) {
        reasons.push(`Entité « ${entityId} » absente des entityIds de l'utilisateur.`);
        failingPath = failingPath ?? `users/${authUid}`;
      }
    }
  }

  const invId = String(invoice.id ?? '');
  const invEntityId = String(invoice.entityId ?? '');
  const invContactId = String(invoice.contactId ?? '');
  const invCreatedBy = String(invoice.createdByUid ?? '');
  const invOp: 'create' | 'update' = isNew ? 'create' : 'update';
  const markInvFailure = (msg: string) => {
    reasons.push(msg);
    failingPath = failingPath ?? `invoices/${invId}`;
    failingOperation = failingOperation ?? invOp;
  };

  for (const reqKey of INVOICE_REQUIRED_CLIENT_KEYS) {
    if (!(reqKey in invoice)) {
      markInvFailure(`Champ facture requis manquant (« ${reqKey} »).`);
    }
  }
  for (const key of Object.keys(invoice)) {
    if (!INVOICE_ALLOWED_KEYS.has(key)) {
      markInvFailure(`Champ facture non autorisé par les règles (« ${key} »).`);
    }
  }

  if (!VALID_ID_RE.test(invId)) {
    markInvFailure(`ID facture invalide (${invId}).`);
  }
  if (!VALID_ID_RE.test(invEntityId)) {
    markInvFailure(`entityId facture invalide (${invEntityId}).`);
  }
  if (!invContactId || invContactId.length > 128) {
    markInvFailure(`contactId facture invalide (${invContactId}).`);
  }
  if (isNew && invCreatedBy !== authUid) {
    markInvFailure(`createdByUid (${invCreatedBy}) différent du compte connecté (${authUid}).`);
  }
  if (!VALID_ID_RE.test(invCreatedBy)) {
    markInvFailure(`createdByUid facture invalide (${invCreatedBy}).`);
  }

  for (const [optKey, minLen, maxLen] of [
    ['companyId', 0, 128],
    ['quoteId', 0, 128],
    ['deductedDepositInvoiceId', 0, 128],
    ['submittedForApprovalAt', 0, 40],
    ['submittedByUid', 0, 128],
    ['submittedByName', 0, 120],
    ['approvedByUid', 0, 128],
    ['approvedByName', 0, 120],
    ['approvedAt', 0, 40],
    ['rejectedByUid', 0, 128],
    ['rejectedByName', 0, 120],
    ['rejectedAt', 0, 40],
    ['rejectedReason', 0, 500],
    ['euroBankName', 0, 120],
    ['euroRateDate', 0, 40],
  ] as const) {
    const err = checkOptionalStringField(invoice, optKey, minLen, maxLen);
    if (err) markInvFailure(`Champ facture ${err}`);
  }

  if ('showEuroConversion' in invoice && typeof invoice.showEuroConversion !== 'boolean') {
    markInvFailure(`showEuroConversion invalide (${typeof invoice.showEuroConversion}).`);
  }
  if ('deductedDepositAmount' in invoice) {
    const dep = invoice.deductedDepositAmount;
    if (typeof dep !== 'number' || !Number.isFinite(dep) || dep < 0) {
      markInvFailure(`Montant d'acompte déduit invalide (${String(dep)}).`);
    }
  }

  const invNumber = String(invoice.invoiceNumber ?? '');
  if (invNumber.length < 3 || invNumber.length > 60) {
    markInvFailure(`Numéro de facture invalide (« ${invNumber} »).`);
  }
  const invStatus = String(invoice.status ?? '');
  if (!ALLOWED_INVOICE_STATUSES.includes(invStatus)) {
    markInvFailure(`Statut de facture invalide (« ${invStatus} »).`);
  }
  if ('invoiceType' in invoice && !ALLOWED_INVOICE_TYPES.includes(String(invoice.invoiceType ?? ''))) {
    markInvFailure(`Type de facture invalide (« ${String(invoice.invoiceType)} »).`);
  }
  if ('depositPercentage' in invoice) {
    const pct = invoice.depositPercentage;
    if (typeof pct !== 'number' || !Number.isFinite(pct) || pct <= 0 || pct > 100) {
      markInvFailure(`Pourcentage d'acompte invalide (${String(pct)}).`);
    }
  }
  if ('approvalStatus' in invoice && !ALLOWED_APPROVAL_STATUSES.includes(String(invoice.approvalStatus ?? ''))) {
    markInvFailure(`Statut de validation invalide (« ${String(invoice.approvalStatus)} »).`);
  }
  if (
    isNew &&
    resolvedRole === 'sales' &&
    String(invoice.approvalStatus ?? 'pending_approval') !== 'pending_approval'
  ) {
    markInvFailure(
      'Un commercial doit créer une facture avec approvalStatus = "pending_approval".'
    );
  }
  const issueDate = String(invoice.issueDate ?? '');
  if (!issueDate || issueDate.length > 40) {
    markInvFailure(`Date d'émission invalide (« ${issueDate} »).`);
  }
  const dueDate = String(invoice.dueDate ?? '');
  if (!dueDate || dueDate.length > 40) {
    markInvFailure(`Date d'échéance invalide (« ${dueDate} »).`);
  }
  const currency = String(invoice.currency ?? '');
  if (!currency || currency.length > 10) {
    markInvFailure(`Devise invalide (« ${currency} »).`);
  }
  for (const numField of ['subtotal', 'vatAmount', 'total', 'paidAmount', 'remainingAmount'] as const) {
    const val = invoice[numField];
    if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
      markInvFailure(`Montant ${numField} invalide (${String(val)}).`);
    }
  }
  if ('euroExchangeRate' in invoice) {
    const rate = invoice.euroExchangeRate;
    if (typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0) {
      markInvFailure(`Taux de change EUR invalide (${String(rate)}).`);
    }
  }
  if ('legalMentions' in invoice && (typeof invoice.legalMentions !== 'string' || invoice.legalMentions.length > 3000)) {
    markInvFailure('Mentions légales invalides ou trop longues (> 3000 caractères).');
  }
  if ('notes' in invoice && (typeof invoice.notes !== 'string' || invoice.notes.length > 3000)) {
    markInvFailure('Notes facture invalides ou trop longues (> 3000 caractères).');
  }
  if ('pdfUrl' in invoice && !isSafeHttpUrlForFirestore(invoice.pdfUrl)) {
    markInvFailure('URL PDF facture invalide.');
  }

  for (const item of items) {
    const itemId = String(item.id ?? '');
    const itemLabel = String(item.label ?? '');
    const itemInvoiceId = String(item.invoiceId ?? '');
    const itemEntityId = String(item.entityId ?? '');
    const markItemFailure = (msg: string) => {
      reasons.push(msg);
      failingPath = failingPath ?? `invoiceItems/${itemId}`;
      failingOperation = failingOperation ?? 'create';
    };

    for (const reqKey of INVOICE_ITEM_REQUIRED_KEYS) {
      if (!(reqKey in item)) {
        markItemFailure(`Champ ligne requis manquant (« ${reqKey} » sur ${itemId}).`);
      }
    }
    for (const key of Object.keys(item)) {
      if (!INVOICE_ITEM_ALLOWED_KEYS.has(key)) {
        markItemFailure(`Champ ligne non autorisé par les règles (« ${key} » sur ${itemId}).`);
      }
    }

    if (!VALID_ID_RE.test(itemId)) {
      markItemFailure(`ID ligne facture invalide (${itemId}).`);
    }
    if (!VALID_ID_RE.test(itemInvoiceId) || itemInvoiceId !== invId) {
      markItemFailure(`invoiceId ligne facture invalide (${itemId} → ${itemInvoiceId}).`);
    }
    if (!VALID_ID_RE.test(itemEntityId) || itemEntityId !== invEntityId) {
      markItemFailure(`entityId ligne facture invalide (${itemId} → ${itemEntityId}).`);
    }
    const prodErr = checkOptionalStringField(item, 'productId', 0, 128);
    if (prodErr) {
      markItemFailure(`Champ ligne ${prodErr}`);
    }
    if ('lineType' in item && item.lineType !== 'item' && item.lineType !== 'discount') {
      markItemFailure(`lineType ligne facture invalide (${String(item.lineType)} sur ${itemId}).`);
    }
    if (!itemLabel || itemLabel.length > 200) {
      markItemFailure(`Libellé ligne facture invalide (${itemId}).`);
    }
    if ('description' in item && (typeof item.description !== 'string' || item.description.length > 2000)) {
      markItemFailure(`Description ligne facture trop longue (${itemId}).`);
    }
    if ('discountPercentage' in item) {
      const pct = item.discountPercentage;
      if (typeof pct !== 'number' || !Number.isFinite(pct) || pct < 0 || pct > 100) {
        markItemFailure(`Remise ligne facture invalide (${itemId}).`);
      }
    }
    for (const numField of ['quantity', 'unitPrice', 'vatRate', 'lineTotal', 'orderIndex'] as const) {
      const val = item[numField];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) {
        markItemFailure(`Valeur ${numField} invalide sur la ligne ${itemId}.`);
      }
    }
  }

  if (convertQuoteId) {
    if (!VALID_ID_RE.test(convertQuoteId)) {
      reasons.push(`ID devis source invalide (${convertQuoteId}).`);
      failingPath = failingPath ?? `quotes/${convertQuoteId}`;
      failingOperation = failingOperation ?? 'update';
    } else if (quoteReadError) {
      reasons.push(
        `Lecture du devis source quotes/${convertQuoteId} refusée par Firestore (${quoteReadError}).`
      );
      failingPath = failingPath ?? `quotes/${convertQuoteId}`;
      failingOperation = failingOperation ?? 'update';
    } else if (quoteDoc === null) {
      reasons.push(`Devis source quotes/${convertQuoteId} introuvable dans Firestore.`);
      failingPath = failingPath ?? `quotes/${convertQuoteId}`;
      failingOperation = failingOperation ?? 'update';
    } else if (quoteDoc) {
      if (!('entityId' in quoteDoc)) {
        reasons.push(`Devis quotes/${convertQuoteId} sans champ entityId.`);
        failingPath = failingPath ?? `quotes/${convertQuoteId}`;
        failingOperation = failingOperation ?? 'update';
      } else if (
        resolvedRole &&
        resolvedRole !== 'super_admin' &&
        !resolvedEntityIds.includes(String(quoteDoc.entityId ?? ''))
      ) {
        reasons.push(
          `Entité du devis « ${String(quoteDoc.entityId ?? '')} » non autorisée pour cet utilisateur.`
        );
        failingPath = failingPath ?? `quotes/${convertQuoteId}`;
        failingOperation = failingOperation ?? 'update';
      }
      if (!('id' in quoteDoc)) {
        reasons.push(`Devis quotes/${convertQuoteId} sans champ id interne.`);
        failingPath = failingPath ?? `quotes/${convertQuoteId}`;
        failingOperation = failingOperation ?? 'update';
      }
      if ('status' in quoteDoc && !ALLOWED_QUOTE_STATUSES.includes(String(quoteDoc.status ?? ''))) {
        reasons.push(`Statut actuel du devis quotes/${convertQuoteId} invalide (${String(quoteDoc.status)}).`);
        failingPath = failingPath ?? `quotes/${convertQuoteId}`;
        failingOperation = failingOperation ?? 'update';
      }
    }
  }

  return { failingPath, failingOperation, reasons };
}

export function buildInvoiceWriteDiagnosticFingerprint(params: {
  invoice: Record<string, unknown>;
  items: Record<string, unknown>[];
  authUid?: string | null;
  userDoc?: Record<string, unknown> | null;
  quoteDoc?: Record<string, unknown> | null;
  quoteProbeResult?: string;
  stepTrace?: string;
}): string {
  const { invoice, items, authUid, userDoc, quoteDoc, quoteProbeResult, stepTrace } = params;
  const role = userDoc ? String(userDoc.role ?? '?') : 'absent';
  const active = userDoc ? String(userDoc.active) : '?';
  const entCount =
    userDoc && Array.isArray(userDoc.entityIds) ? String(userDoc.entityIds.length) : '?';
  const approval = String(invoice.approvalStatus ?? 'absent');
  const invKeys = Object.keys(invoice).sort().join(',');
  const parts = [
    `rôle=${role}(active=${active},entités=${entCount})`,
    `uidMatch=${authUid ? String(authUid === invoice.createdByUid) : '?'}`,
    `approval=${approval}`,
    `lignes=${items.length}`,
    `clésFacture=[${invKeys}]`,
  ];
  if (items.length > 0) {
    const itemKeys0 = Object.keys(items[0]).sort().join(',');
    parts.push(`clésLigne0=[${itemKeys0}]`);
  }
  if (quoteDoc) {
    const quoteIssues = diagnoseQuoteDocForFullQuoteRule(quoteDoc);
    parts.push(
      `devisStatus=${String(quoteDoc.status ?? '?')}`,
      `devisSchémaComplet=${quoteIssues.length === 0 ? 'ok' : quoteIssues.join(';')}`
    );
  }
  if (quoteProbeResult) {
    parts.push(`testDevisUpdate=${quoteProbeResult}`);
  }
  if (stepTrace) {
    parts.push(`trace=${stepTrace}`);
  }
  return parts.join(' | ');
}

export function compareDocumentNumbersDesc(
  numberA?: string | null,
  numberB?: string | null,
  fallbackDateA?: string | null,
  fallbackDateB?: string | null
): number {
  const cleanA = (numberA ?? '').trim();
  const cleanB = (numberB ?? '').trim();
  if (cleanA || cleanB) {
    const byNumber = cleanB.localeCompare(cleanA, 'fr', {
      numeric: true,
      sensitivity: 'base',
    });
    if (byNumber !== 0) return byNumber;
  }
  return (fallbackDateB ?? '').localeCompare(fallbackDateA ?? '');
}

