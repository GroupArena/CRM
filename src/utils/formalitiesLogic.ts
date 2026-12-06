import type {
  FormalityActivityType,
  FormalityAdminFee,
  FormalityDocumentItem,
  FormalityPack,
  FormalityProcedureType,
} from '../types';
import { formatCurrency } from './crmLogic';

export function buildDefaultPackTitle(params: {
  procedureType: FormalityProcedureType;
  legalForm: string;
  withDomiciliation: boolean;
  activityType: FormalityActivityType;
}): string {
  const domText = params.withDomiciliation ? 'Avec domiciliation' : 'Sans domiciliation';
  const base = `${params.procedureType} ${params.legalForm.trim() || 'Société'} — ${domText}`;
  return params.activityType === 'Réglementée' ? `${base} (Activité réglementée)` : base;
}

export function computeAdminFeeUnitAmount(
  fee: Pick<
    FormalityAdminFee,
    'calculationMode' | 'unitRate' | 'ratePercentage' | 'minimumAmount' | 'amount'
  >,
  capitalAmount: number
): number {
  const safeCapital = Math.max(0, Number(capitalAmount) || 0);
  if (fee.calculationMode === 'capital_percentage') {
    const pct = Math.max(0, Number(fee.ratePercentage) || 0);
    const min = Math.max(0, Number(fee.minimumAmount) || 0);
    const computed = Math.round((safeCapital * pct) / 100);
    return Math.max(min, computed);
  }
  const unit = Number(fee.unitRate);
  if (Number.isFinite(unit) && unit >= 0) {
    return Math.round(unit);
  }
  return Math.max(0, Math.round(Number(fee.amount) || 0));
}

export function computeAdminFeeLineTotal(
  fee: Pick<
    FormalityAdminFee,
    'quantity' | 'calculationMode' | 'unitRate' | 'ratePercentage' | 'minimumAmount' | 'amount'
  >,
  capitalAmount: number
): number {
  const qty = Math.max(0, Number(fee.quantity) || 0);
  const unitAmount = computeAdminFeeUnitAmount(fee, capitalAmount);
  return Math.round(qty * unitAmount);
}

export function computePackAdminFeesTotal(
  fees: Array<
    Pick<
      FormalityAdminFee,
      'quantity' | 'calculationMode' | 'unitRate' | 'ratePercentage' | 'minimumAmount' | 'amount'
    >
  >,
  capitalAmount: number
): number {
  return fees.reduce(
    (sum, fee) => sum + computeAdminFeeLineTotal(fee, capitalAmount),
    0
  );
}

export function extractUniqueDocumentConditions(docs: FormalityDocumentItem[]): string[] {
  const set = new Set<string>();
  for (const d of docs) {
    const cond = (d.conditions || '').trim();
    if (cond) set.add(cond);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
}

export function filterDocumentsForClientConditions(
  docs: FormalityDocumentItem[],
  excludedConditions: ReadonlySet<string>
): FormalityDocumentItem[] {
  return docs.filter((docItem) => {
    const cond = (docItem.conditions || '').trim();
    if (!cond) return true;
    return !excludedConditions.has(cond);
  });
}

export function formatPackSummaryForClient(params: {
  pack: FormalityPack;
  fees: FormalityAdminFee[];
  documents: FormalityDocumentItem[];
  capitalAmount?: number;
  excludedConditions?: ReadonlySet<string>;
}): string {
  const capital = Math.max(0, Number(params.capitalAmount ?? params.pack.defaultCapital) || 0);
  const sortedFees = [...params.fees].sort((a, b) => a.orderIndex - b.orderIndex);
  const sortedDocs = filterDocumentsForClientConditions(
    [...params.documents].sort((a, b) => a.orderIndex - b.orderIndex),
    params.excludedConditions ?? new Set<string>()
  );
  const totalFees = computePackAdminFeesTotal(sortedFees, capital);

  const lines: string[] = [
    `ARENA BUSINESS CENTER — ${params.pack.title.toUpperCase()}`,
    `Démarche : ${params.pack.procedureType} | Activité : ${params.pack.activityType} | Statut : ${params.pack.legalForm} | Domiciliation : ${params.pack.withDomiciliation ? 'AVEC' : 'SANS'}`,
    `Capital de référence : ${formatCurrency(capital, 'MGA')}`,
    '',
    '1. FRAIS ADMINISTRATIFS',
  ];

  sortedFees.forEach((fee, index) => {
    const lineTotal = computeAdminFeeLineTotal(fee, capital);
    const condSuffix = fee.conditions.trim() ? ` [${fee.conditions.trim()}]` : '';
    const qtyPrefix = fee.quantity > 1 ? `${fee.quantity} × ` : '';
    lines.push(
      `  ${index + 1}. ${qtyPrefix}${fee.label}${condSuffix} : ${formatCurrency(lineTotal, 'MGA')}`
    );
  });

  lines.push(`  Sous-total frais administratifs : ${formatCurrency(totalFees, 'MGA')}`);
  lines.push('');
  lines.push('2. LISTE DES DOCUMENTS À FOURNIR');

  sortedDocs.forEach((docItem, index) => {
    const extras: string[] = [];
    if (docItem.conditions.trim()) extras.push(`Condition : ${docItem.conditions.trim()}`);
    if (docItem.observations.trim()) extras.push(`Obs. : ${docItem.observations.trim()}`);
    const suffix = extras.length > 0 ? ` (${extras.join(' · ')})` : '';
    lines.push(
      `  ${index + 1}. [${docItem.quantity}] ${docItem.label}${suffix}`
    );
  });

  if (params.pack.notes.trim()) {
    lines.push('');
    lines.push(`Notes : ${params.pack.notes.trim()}`);
  }

  return lines.join('\n');
}

export interface ParsedCsvPackBundle {
  pack: FormalityPack;
  fees: FormalityAdminFee[];
  documents: FormalityDocumentItem[];
}

export function parseCsvRowsSemicolon(csvText: string): string[][] {
  const cleanText = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentCell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentCell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ';') {
      currentRow.push(currentCell.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
      currentCell = '';
    } else if (ch === '\n') {
      currentRow.push(currentCell.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else if (ch === '\r') {
      if (next === '\n') i++;
      currentRow.push(currentCell.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += ch;
    }
  }

  if (currentCell.length > 0 || currentRow.length > 0) {
    currentRow.push(currentCell.replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim());
    rows.push(currentRow);
  }

  return rows;
}

export function parseFrenchNumber(value: string): number {
  const digits = value.replace(/[\s\u00A0\u202F]/g, '').replace(',', '.');
  const parsed = Number(digits);
  return Number.isFinite(parsed) ? parsed : 0;
}

function detectFeePercentageRule(label: string): {
  calculationMode: 'fixed' | 'capital_percentage';
  ratePercentage?: number;
  minimumAmount?: number;
} {
  const pctMatch = label.match(/(\d+(?:[.,]\d+)?)\s*%\s*du\s*capital/i);
  if (!pctMatch) {
    return { calculationMode: 'fixed' };
  }
  const ratePercentage = Number(pctMatch[1].replace(',', '.'));
  const minMatch = label.match(/minimum\s*([\d\s\u00A0\u202F]+)\s*Ar/i);
  const minimumAmount = minMatch ? parseFrenchNumber(minMatch[1]) : 0;
  return {
    calculationMode: 'capital_percentage',
    ratePercentage: Number.isFinite(ratePercentage) ? ratePercentage : 0,
    minimumAmount: Number.isFinite(minimumAmount) ? minimumAmount : 0,
  };
}

export function parseFormalitiesCsv(
  csvText: string,
  options?: {
    entityId?: string;
    procedureType?: FormalityProcedureType;
    idPrefix?: string;
    nowIso?: string;
  }
): ParsedCsvPackBundle[] {
  const entityId = options?.entityId ?? 'arena-business-center';
  const procedureType = options?.procedureType ?? 'Création';
  const idPrefix = options?.idPrefix ?? `form-imp-${Date.now()}`;
  const now = options?.nowIso ?? new Date().toISOString();

  const rows = parseCsvRowsSemicolon(csvText);
  const bundles: ParsedCsvPackBundle[] = [];

  let currentPack: FormalityPack | null = null;
  let currentFees: FormalityAdminFee[] = [];
  let currentDocs: FormalityDocumentItem[] = [];
  let section: 'none' | 'fees' | 'docs' = 'none';
  let hasExplicitTitle = false;

  const flushPack = () => {
    if (!currentPack) return;
    // Detect inconsistent header when a Création pack contains lease/landlord docs without domiciliation fee
    if (currentPack.procedureType === 'Création') {
      const hasDomiciliationDoc = currentDocs.some((d) =>
        d.label.toLowerCase().includes('contrat de domiciliation')
      );
      const hasLeaseLandlordDoc = currentDocs.some(
        (d) =>
          d.label.toLowerCase().includes('contrat de bail signé') ||
          d.conditions.toLowerCase() === 'locataire'
      );
      if (currentPack.withDomiciliation && !hasDomiciliationDoc && hasLeaseLandlordDoc) {
        currentPack.withDomiciliation = false;
      }
    }
    if (!hasExplicitTitle || !currentPack.title.trim()) {
      currentPack.title = buildDefaultPackTitle({
        procedureType: currentPack.procedureType,
        legalForm: currentPack.legalForm,
        withDomiciliation: currentPack.withDomiciliation,
        activityType: currentPack.activityType,
      });
    }
    bundles.push({
      pack: currentPack,
      fees: currentFees,
      documents: currentDocs,
    });
    currentPack = null;
    currentFees = [];
    currentDocs = [];
    section = 'none';
    hasExplicitTitle = false;
  };

  for (const rawRow of rows) {
    const cols = [
      rawRow[0] ?? '',
      rawRow[1] ?? '',
      rawRow[2] ?? '',
      rawRow[3] ?? '',
      rawRow[4] ?? '',
      rawRow[5] ?? '',
    ];
    const isEmpty = cols.every((c) => c === '');
    if (isEmpty) continue;

    const c0 = cols[0].toLowerCase();
    const c1 = cols[1];
    const c2 = cols[2];

    if (c0.startsWith('activité') || c0.startsWith('activite')) {
      flushPack();
      const idx = bundles.length + 1;
      const activityRaw = c1.toLowerCase();
      const activityType: FormalityActivityType =
        activityRaw.includes('non') ? 'Non réglementée' : 'Réglementée';
      currentPack = {
        id: `${idPrefix}-pack-${idx}`,
        entityId,
        title: '',
        procedureType,
        activityType,
        legalForm: 'SARL',
        withDomiciliation: false,
        defaultCapital: 1000000,
        notes: '',
        active: true,
        createdAt: now,
        updatedAt: now,
      };
      continue;
    }

    if (!currentPack) continue;

    if (c0.startsWith('démarche') || c0.startsWith('demarche')) {
      if (c1.toLowerCase().includes('modif')) currentPack.procedureType = 'Modification';
      else if (c1.toLowerCase().includes('domicil')) currentPack.procedureType = 'Domiciliation';
      else if (c1.toLowerCase().includes('créat') || c1.toLowerCase().includes('creat')) {
        currentPack.procedureType = 'Création';
      } else if (c1) {
        currentPack.procedureType = 'Autre';
      }
      continue;
    }

    if (c0.startsWith('statut juridique')) {
      currentPack.legalForm = c1 || 'Société';
      continue;
    }

    if (c0.startsWith('domiciliation')) {
      currentPack.withDomiciliation = c1.toUpperCase().includes('AVEC');
      continue;
    }

    if (c0.startsWith('intitulé') || c0.startsWith('intitule')) {
      if (c1.trim()) {
        currentPack.title = c1.trim();
        hasExplicitTitle = true;
      }
      continue;
    }

    if (c0.startsWith('capital')) {
      const cap = parseFrenchNumber(c1);
      if (cap > 0) currentPack.defaultCapital = cap;
      continue;
    }

    if (c0.startsWith('notes')) {
      currentPack.notes = c1.trim();
      continue;
    }

    if (c0.startsWith('frais administratif')) {
      section = 'fees';
      continue;
    }

    if (c0.startsWith('liste des documents')) {
      section = 'docs';
      continue;
    }

    if (c1.toLowerCase().includes('sous-total') || c2.toLowerCase().includes('sous-total')) {
      continue;
    }

    if (section === 'fees' && c2) {
      const quantity = Math.max(1, parseFrenchNumber(c1) || 1);
      const unitRate = parseFrenchNumber(cols[3]);
      const amount = parseFrenchNumber(cols[4]);
      const conditions = cols[5];
      const rule = detectFeePercentageRule(c2);

      if (rule.calculationMode === 'capital_percentage' && unitRate > 0) {
        currentPack.defaultCapital = unitRate;
      }

      const feeIndex = currentFees.length;
      currentFees.push({
        id: `${currentPack.id}-fee-${feeIndex + 1}`,
        packId: currentPack.id,
        entityId,
        label: c2,
        quantity,
        calculationMode: rule.calculationMode,
        unitRate: rule.calculationMode === 'fixed' ? unitRate || amount : unitRate || 1000000,
        ...(rule.ratePercentage !== undefined ? { ratePercentage: rule.ratePercentage } : {}),
        ...(rule.minimumAmount !== undefined ? { minimumAmount: rule.minimumAmount } : {}),
        amount: amount || (rule.calculationMode === 'fixed' ? unitRate * quantity : 0),
        conditions,
        orderIndex: feeIndex,
        updatedAt: now,
      });
      continue;
    }

    if (section === 'docs' && c2) {
      const quantity = Math.max(1, parseFrenchNumber(c1) || 1);
      const docIndex = currentDocs.length;
      currentDocs.push({
        id: `${currentPack.id}-doc-${docIndex + 1}`,
        packId: currentPack.id,
        entityId,
        label: c2,
        quantity,
        observations: cols[4],
        conditions: cols[5],
        orderIndex: docIndex,
        updatedAt: now,
      });
    }
  }

  flushPack();
  return bundles;
}

function escapeCsvSemicolonCell(value: string): string {
  const safe = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/[;"\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function formatCsvRow(cols: string[]): string {
  return cols.map(escapeCsvSemicolonCell).join(';');
}

export function exportFormalitiesToCsv(
  packs: FormalityPack[],
  fees: FormalityAdminFee[],
  documents: FormalityDocumentItem[]
): string {
  const sortedPacks = [...packs].sort((a, b) => {
    const procOrder = a.procedureType.localeCompare(b.procedureType, 'fr');
    if (procOrder !== 0) return procOrder;
    return a.title.localeCompare(b.title, 'fr');
  });

  const lines: string[] = [];

  sortedPacks.forEach((pack, packIndex) => {
    if (packIndex > 0) {
      lines.push(formatCsvRow(['', '', '', '', '', '']));
    }
    const activityText =
      pack.activityType === 'Non réglementée' ? 'NON - RÈGLEMENTÉE' : 'RÈGLEMENTÉE';
    lines.push(formatCsvRow(['Activité', activityText, '', '', '', '']));
    lines.push(formatCsvRow(['Démarche', pack.procedureType, '', '', '', '']));
    lines.push(formatCsvRow(['Statut Juridique', pack.legalForm, '', '', '', '']));
    lines.push(formatCsvRow(['Domiciliation', pack.withDomiciliation ? 'AVEC' : 'SANS', '', '', '', '']));
    lines.push(formatCsvRow(['Intitulé', pack.title, '', '', '', '']));
    lines.push(formatCsvRow(['Capital de référence', String(pack.defaultCapital || 1000000), '', '', '', '']));
    if (pack.notes.trim()) {
      lines.push(formatCsvRow(['Notes', pack.notes.trim(), '', '', '', '']));
    }

    const packFees = fees
      .filter((f) => f.packId === pack.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const packDocs = documents
      .filter((d) => d.packId === pack.id)
      .sort((a, b) => a.orderIndex - b.orderIndex);
    const referenceCapital = pack.defaultCapital || 1000000;
    const subtotal = computePackAdminFeesTotal(packFees, referenceCapital);

    lines.push(formatCsvRow(['Frais Administratifs', 'Qté', 'Détails', 'Taux', 'Montant (Ar)', 'Conditions']));
    packFees.forEach((fee) => {
      const lineTotal = computeAdminFeeLineTotal(fee, referenceCapital);
      const rateCell =
        fee.calculationMode === 'capital_percentage'
          ? String(referenceCapital)
          : String(fee.unitRate);
      lines.push(
        formatCsvRow([
          '',
          String(fee.quantity),
          fee.label,
          rateCell,
          String(lineTotal),
          fee.conditions || '',
        ])
      );
    });
    lines.push(formatCsvRow(['', 'Sous-total', '', '', String(subtotal), '']));

    lines.push(formatCsvRow(['Liste des documents à fournir', 'Nombre', 'Détails', '', 'Observations', 'Conditions']));
    packDocs.forEach((docItem) => {
      lines.push(
        formatCsvRow([
          '',
          String(docItem.quantity),
          docItem.label,
          '',
          docItem.observations || '',
          docItem.conditions || '',
        ])
      );
    });
  });

  return lines.join('\r\n');
}

export function findMatchingFormalityPack(
  candidate: Pick<
    FormalityPack,
    'entityId' | 'title' | 'procedureType' | 'activityType' | 'legalForm' | 'withDomiciliation'
  >,
  existingPacks: FormalityPack[]
): FormalityPack | undefined {
  const norm = (s: string) => s.trim().toLowerCase();
  return existingPacks.find(
    (p) =>
      p.entityId === candidate.entityId &&
      (norm(p.title) === norm(candidate.title) ||
        (p.procedureType === candidate.procedureType &&
          p.activityType === candidate.activityType &&
          norm(p.legalForm) === norm(candidate.legalForm) &&
          p.withDomiciliation === candidate.withDomiciliation))
  );
}

export function buildClonedItemsForPack(params: {
  sourceFees: FormalityAdminFee[];
  sourceDocuments: FormalityDocumentItem[];
  targetPackId: string;
  targetEntityId: string;
  startingFeeOrder?: number;
  startingDocOrder?: number;
  idSeed?: string;
  nowIso?: string;
}): {
  fees: FormalityAdminFee[];
  documents: FormalityDocumentItem[];
} {
  const seed = params.idSeed ?? `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const now = params.nowIso ?? new Date().toISOString();
  const feeOffset = params.startingFeeOrder ?? 0;
  const docOffset = params.startingDocOrder ?? 0;

  const fees: FormalityAdminFee[] = [...params.sourceFees]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((f, idx) => ({
      ...f,
      id: `form-fee-${seed}-${idx + 1}`,
      packId: params.targetPackId,
      entityId: params.targetEntityId,
      orderIndex: feeOffset + idx,
      updatedAt: now,
    }));

  const documents: FormalityDocumentItem[] = [...params.sourceDocuments]
    .sort((a, b) => a.orderIndex - b.orderIndex)
    .map((d, idx) => ({
      ...d,
      id: `form-doc-${seed}-${idx + 1}`,
      packId: params.targetPackId,
      entityId: params.targetEntityId,
      orderIndex: docOffset + idx,
      updatedAt: now,
    }));

  return { fees, documents };
}
