import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addManagedCatalogValue,
  applyInvoiceDeletionToState,
  applyQuoteDeletionToState,
  buildBalanceLinesFromDepositItems,
  buildCatalogOptions,
  buildDocumentLineFromProduct,
  buildInvoiceDeletionPlan,
  buildQuoteDeletionPlan,
  buildInvoiceWriteDiagnosticFingerprint,
  buildUnifiedClientHistory,
  canDeleteInvoices,
  canDeleteQuotes,
  canEditPayments,
  compareDocumentNumbersDesc,
  computeDocumentTotals,
  computeFinanceKpis,
  computeInvoiceTotals,
  computeLossReasonsBreakdown,
  computeProductMargin,
  computeRemovedLineItemIds,
  computeRevenueByEntity,
  computeSalesByProduct,
  computeSequenceMetrics,
  DEFAULT_PRODUCT_CATEGORIES,
  DEFAULT_PRODUCT_FOLDERS,
  diagnoseInvoiceWritePayloadsForRules,
  diagnoseQuoteDocForFullQuoteRule,
  EARLY_BIRD_DEFAULT_LABEL,
  findDuplicateCompanies,
  findDuplicateContacts,
  formatCatalogProductOptionLabel,
  formatCompanyRecipientName,
  formatDocumentLineDisplayLabel,
  formatInlineAddress,
  formatSignedCurrency,
  formatSignedDocumentAmount,
  getClientFiscalInfo,
  getDepositInvoicesForEntity,
  getDocumentAmountInWordsPrefix,
  getInvoiceTotalsDisplaySpec,
  INDIVIDUAL_COMPANY_SELECT_VALUE,
  isDiscountLine,
  isDiscountProduct,
  getManagedCatalogList,
  getNextSequenceNumber,
  getPaidDepositInvoicesForClient,
  isSkuUnique,
  mergeCompanyRecords,
  mergeContactRecords,
  normalizePersistedCompanyId,
  parseFormattedDescriptionLines,
  partitionContactsForCompany,
  recalculateInvoiceWithPayments,
  removeManagedCatalogValue,
  renameManagedCatalogValue,
  resolveClientSelectionOnCompanyChange,
  resolveClientSelectionOnContactChange,
  resolveInvoiceStatus,
  resolveManagedCatalogOptions,
  resolveProductUnitPrice,
  sanitizeCounterEntityCode,
  sanitizeInvoiceForWrite,
  sanitizeInvoiceItemForWrite,
  sanitizeNotificationForWrite,
  sanitizeQuoteForWrite,
  sanitizeQuoteItemForWrite,
  shouldRenderStampAndSignature,
  validatePaymentMutationInput,
  validateProductInput,
} from './billingLogic';
import type {
  Company,
  Contact,
  CrmEntity,
  CrmNotification,
  Deal,
  Invoice,
  InvoiceItem,
  Payment,
  Product,
  Quote,
  QuoteItem,
  SequenceEnrollment,
  SequenceStep,
} from '../types';

const ENTITIES: CrmEntity[] = [
  {
    id: 'arena-business-center',
    name: 'Arena Business Center',
    slug: 'arena-business-center',
    description: '',
    color: '#1d4ed8',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'improveo',
    name: 'Improveo',
    slug: 'improveo',
    description: '',
    color: '#0f766e',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

test('Duplicate detection and merging for shared companies and contacts', () => {
  const companies: Company[] = [
    {
      id: 'comp-1',
      legalName: 'Véranda & Lumière SAS',
      tradeName: 'Véranda Lumière',
      legalStatus: 'SAS',
      nif: '12345',
      stat: '',
      rcs: 'RCS Antananarivo 2020 B 00123',
      address: '24 Av Opéra',
      city: 'Paris',
      country: 'France',
      phone: '01 42 68 55 10',
      whatsapp: '',
      email: 'contact@veranda-lumiere.fr',
      website: '',
      primaryContactId: 'ct-1',
      tags: ['PME'],
      notes: 'Note A',
      isVip: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  const dupes = findDuplicateCompanies(companies, {
    legalName: 'VERANDA LUMIERE SAS',
    phone: '0142685510',
  });
  assert.equal(dupes.length, 1);

  const mergedComp = mergeCompanyRecords(companies[0], {
    ...companies[0],
    id: 'comp-2',
    stat: 'STAT-999',
    rcs: 'RCS Antananarivo 2021 B 00999',
    isVip: true,
    tags: ['VIP'],
    notes: 'Note B',
  });
  assert.equal(mergedComp.stat, 'STAT-999');
  assert.equal(mergedComp.rcs, 'RCS Antananarivo 2020 B 00123');
  assert.equal(mergedComp.isVip, true);
  assert.deepEqual(mergedComp.tags, ['PME', 'VIP']);

  const contacts: Contact[] = [
    {
      id: 'ct-1',
      fullName: 'Marc Delacroix',
      jobTitle: 'DG',
      phone: '06 14 28 39 40',
      whatsapp: '0614283940',
      email: 'm.delacroix@veranda-lumiere.fr',
      companyId: 'comp-1',
      isVip: false,
      tags: ['Décideur'],
      consentMarketing: true,
      gdprConsentDate: '2026-10-01',
      notes: '',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  assert.equal(
    findDuplicateContacts(contacts, { email: 'M.DELACROIX@veranda-lumiere.fr' }).length,
    1
  );
  const mergedCt = mergeContactRecords(contacts[0], {
    ...contacts[0],
    id: 'ct-2',
    cin: '101 251 004 812',
    isVip: true,
    tags: ['Direction'],
  });
  assert.equal(mergedCt.isVip, true);
  assert.equal(mergedCt.cin, '101 251 004 812');
  assert.deepEqual(mergedCt.tags, ['Décideur', 'Direction']);
});

test('Quote/Invoice totals and unique entity-year numbering calculate accurately', () => {
  const { lines, subtotal, vatAmount, total } = computeDocumentTotals([
    {
      id: 'l1',
      label: 'Domiciliation',
      description: '',
      quantity: 2,
      unitPrice: 150,
      vatRate: 20,
      orderIndex: 0,
    },
    {
      id: 'l2',
      label: 'Audit',
      description: '',
      quantity: 1,
      unitPrice: 1000,
      vatRate: 20,
      orderIndex: 1,
    },
  ]);
  assert.equal(lines[0].lineTotal, 300);
  assert.equal(lines[0].vatRate, 0);
  assert.equal(subtotal, 1300);
  assert.equal(vatAmount, 0);
  assert.equal(total, 1300);

  const nextNum = getNextSequenceNumber(
    [],
    ['DEV-ABC-2026-0001', 'DEV-ABC-2026-0002'],
    'DEV',
    'arena-business-center',
    'ABC',
    2026
  );
  assert.equal(nextNum.number, 'DEV-ABC-2026-0003');
  assert.equal(nextNum.nextCounter.lastSequence, 3);

  // Stale counter (e.g. from failed attempts or deleted docs) must be ignored
  const afterStaleCounter = getNextSequenceNumber(
    [
      {
        id: 'FAC-IMP-2026',
        prefix: 'FAC',
        entityId: 'improveo',
        entityCode: 'IMP',
        year: 2026,
        lastSequence: 43,
        updatedAt: '2026-12-08T10:00:00Z',
      },
    ],
    [' FAC-IMP-2026-0001 '],
    'FAC',
    'improveo',
    'IMP',
    2026
  );
  assert.equal(afterStaleCounter.number, 'FAC-IMP-2026-0002');
  assert.equal(afterStaleCounter.nextCounter.lastSequence, 2);

  // After deleting all quotes for an entity/year, numbering restarts from 0001
  const afterDeleteAllQuotes = getNextSequenceNumber(
    [
      {
        id: 'DEV-IMP-2026',
        prefix: 'DEV',
        entityId: 'improveo',
        entityCode: 'IMP',
        year: 2026,
        lastSequence: 12,
        updatedAt: '2026-12-08T10:00:00Z',
      },
    ],
    [],
    'DEV',
    'improveo',
    'IMP',
    2026
  );
  assert.equal(afterDeleteAllQuotes.number, 'DEV-IMP-2026-0001');
  assert.equal(afterDeleteAllQuotes.nextCounter.lastSequence, 1);
});

test('Invoice status transitions automatically with payments and due dates', () => {
  const baseInvoice: Invoice = {
    id: 'inv-1',
    entityId: 'arena-business-center',
    contactId: 'ct-1',
    companyId: 'comp-1',
    invoiceNumber: 'FAC-ABC-2026-0001',
    status: 'Émise',
    issueDate: '2026-10-01',
    dueDate: '2026-11-20',
    currency: 'EUR',
    subtotal: 1000,
    vatAmount: 200,
    total: 1200,
    paidAmount: 0,
    remainingAmount: 1200,
    legalMentions: '',
    notes: '',
    createdByUid: 'u1',
    createdAt: '2026-10-01T10:00:00Z',
    updatedAt: '2026-10-01T10:00:00Z',
  };

  assert.equal(resolveInvoiceStatus(baseInvoice, '2026-11-25'), 'En retard');

  const partialPay: Payment[] = [
    {
      id: 'pay-1',
      invoiceId: 'inv-1',
      entityId: 'arena-business-center',
      amount: 500,
      paymentDate: '2026-11-10',
      paymentMethod: 'Virement',
      reference: 'VIR-1',
      recordedByUid: 'u1',
      notes: '',
      createdAt: '2026-11-10T10:00:00Z',
    },
  ];
  const afterPartial = recalculateInvoiceWithPayments(baseInvoice, partialPay, '2026-11-13');
  assert.equal(afterPartial.status, 'Payée partiellement');
  assert.equal(afterPartial.remainingAmount, 700);

  const fullPay: Payment[] = [
    ...partialPay,
    {
      id: 'pay-2',
      invoiceId: 'inv-1',
      entityId: 'arena-business-center',
      amount: 700,
      paymentDate: '2026-11-12',
      paymentMethod: 'Virement',
      reference: 'VIR-2',
      recordedByUid: 'u1',
      notes: '',
      createdAt: '2026-11-12T10:00:00Z',
    },
  ];
  const afterFull = recalculateInvoiceWithPayments(baseInvoice, fullPay, '2026-11-13');
  assert.equal(afterFull.status, 'Payée');
  assert.equal(afterFull.remainingAmount, 0);
});

test('Sequence metrics, unified history, and financial reporting aggregate accurately', () => {
  const steps: SequenceStep[] = [
    { id: 's1', sequenceId: 'seq-1', entityId: 'improveo', order: 0, channel: 'call', delayDays: 0, title: 'Appel', description: '' },
    { id: 's2', sequenceId: 'seq-1', entityId: 'improveo', order: 1, channel: 'whatsapp', delayDays: 2, title: 'WA', description: '' },
  ];
  const enrollments: SequenceEnrollment[] = [
    {
      id: 'e1',
      sequenceId: 'seq-1',
      leadId: 'l1',
      contactId: 'ct-1',
      entityId: 'improveo',
      enrolledAt: '2026-11-01',
      currentStep: 1,
      status: 'active',
      nextActionDate: '2026-11-14',
      callsMade: 1,
      meetingsBooked: 1,
      repliesReceived: 1,
      updatedAt: '2026-11-10',
    },
  ];
  const seqStats = computeSequenceMetrics(enrollments, steps);
  assert.equal(seqStats.responseRate, 100);
  assert.equal(seqStats.callsMade, 1);

  const deals: Deal[] = [
    {
      id: 'd1',
      entityId: 'improveo',
      prospectId: 'p1',
      contactId: 'ct-1',
      companyId: 'comp-1',
      name: 'Opp perdue',
      stage: 'Perdu',
      stageId: 'stage-improveo-perdu',
      pipelineId: 'pipeline-improveo',
      amount: 9000,
      currency: 'EUR',
      probability: 0,
      expectedCloseDate: '2026-11-05',
      ownerUid: 'u1',
      status: 'lost',
      lostReason: 'Prix',
      notes: '',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-05T10:00:00Z',
    },
  ];
  const losses = computeLossReasonsBreakdown(deals);
  assert.equal(losses.length, 1);
  assert.equal(losses[0].reason, 'Prix');
  assert.equal(losses[0].amount, 9000);

  const quotes: Quote[] = [
    {
      id: 'q1',
      entityId: 'improveo',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteNumber: 'DEV-IMP-2026-0001',
      status: 'Accepté',
      issueDate: '2026-11-01',
      validUntil: '2026-12-01',
      currency: 'EUR',
      subtotal: 1000,
      vatAmount: 200,
      total: 1200,
      notes: '',
      legalMentions: '',
      createdByUid: 'u1',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-02T10:00:00Z',
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 'inv-1',
      entityId: 'improveo',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteId: 'q1',
      invoiceNumber: 'FAC-IMP-2026-0001',
      status: 'Payée',
      issueDate: '2026-11-03',
      dueDate: '2026-12-03',
      currency: 'EUR',
      subtotal: 1000,
      vatAmount: 200,
      total: 1200,
      paidAmount: 1200,
      remainingAmount: 0,
      legalMentions: '',
      notes: '',
      createdByUid: 'u1',
      createdAt: '2026-11-03T10:00:00Z',
      updatedAt: '2026-11-04T10:00:00Z',
    },
  ];
  const payments: Payment[] = [
    {
      id: 'pay-1',
      invoiceId: 'inv-1',
      entityId: 'improveo',
      amount: 1200,
      paymentDate: '2026-11-04',
      paymentMethod: 'Virement',
      reference: 'VIR-9',
      recordedByUid: 'u1',
      notes: '',
      createdAt: '2026-11-04T10:00:00Z',
    },
  ];

  const kpis = computeFinanceKpis({
    quotes,
    invoices,
    payments,
    opportunities: deals,
    referenceDateIso: '2026-11-13',
  });
  assert.equal(kpis.collectedRevenue, 1200);
  assert.equal(kpis.billedRevenue, 1200);
  assert.equal(kpis.quotesAccepted, 1);
  assert.equal(kpis.invoicesPaid, 1);

  const revByEntity = computeRevenueByEntity(invoices, payments, ENTITIES);
  assert.equal(revByEntity.find((e) => e.entityId === 'improveo')?.collected, 1200);

  const hist = buildUnifiedClientHistory({
    contactId: 'ct-1',
    actions: [],
    opportunities: deals,
    quotes,
    invoices,
    payments,
    complaints: [],
    serviceRequests: [],
    enrollments,
    auditLogs: [],
  });
  assert.equal(hist.length, 5);
  const paymentHist = hist.find((h) => h.category === 'payment');
  assert.equal(paymentHist?.currency, 'EUR');
});

test('Product margin, tiered pricing, SKU uniqueness, and validation work accurately', () => {
  const margin = computeProductMargin(100000, 40000);
  assert.equal(margin.unitMargin, 60000);
  assert.equal(margin.marginRate, 60);

  const tieredProduct = {
    price: 250000,
    pricingType: 'tiered' as const,
    pricingTiers: [
      { minQty: 10, maxQty: null, unitPrice: 200000 },
      { minQty: 1, maxQty: 4, unitPrice: 250000 },
      { minQty: 5, maxQty: 9, unitPrice: 225000 },
    ],
  };
  assert.equal(resolveProductUnitPrice(tieredProduct, 2), 250000);
  assert.equal(resolveProductUnitPrice(tieredProduct, 6), 225000);
  assert.equal(resolveProductUnitPrice(tieredProduct, 15), 200000);

  const fixedProduct = {
    price: 180000,
    pricingType: 'fixed' as const,
    pricingTiers: [],
  };
  assert.equal(resolveProductUnitPrice(fixedProduct, 20), 180000);

  const existing = [{ id: 'p1', sku: 'ABC-DOM-001' }];
  assert.equal(isSkuUnique(existing, 'abc-dom-001'), false);
  assert.equal(isSkuUnique(existing, 'abc-dom-001', 'p1'), true);
  assert.equal(isSkuUnique(existing, 'ABC-DOM-002'), true);

  assert.ok(
    validateProductInput(
      {
        name: 'Bureau',
        sku: 'ABC-DOM-001',
        price: 100000,
        unitCost: 50000,
        pricingType: 'fixed',
      },
      existing
    )
  );
  assert.ok(
    validateProductInput(
      {
        name: 'Bureau',
        sku: 'ABC-NEW-002',
        price: 100000,
        unitCost: 50000,
        pricingType: 'tiered',
        pricingTiers: [{ minQty: 10, maxQty: 5, unitPrice: 90000 }],
      },
      existing
    )
  );
  assert.ok(
    validateProductInput(
      {
        name: 'Bureau',
        sku: 'ABC-NEW-002',
        price: 100000,
        unitCost: 50000,
        pricingType: 'fixed',
        productUrl: 'ftp://invalid.example',
      },
      existing
    )
  );
  assert.equal(
    validateProductInput(
      {
        name: 'Bureau',
        sku: 'ABC-NEW-002',
        price: 100000,
        unitCost: 50000,
        pricingType: 'tiered',
        pricingTiers: [{ minQty: 1, maxQty: 5, unitPrice: 100000 }],
        productUrl: 'https://arenagroup.mg/produit',
      },
      existing
    ),
    null
  );
});

test('computeInvoiceTotals handles standard, deposit percentage, and balance deduction', () => {
  const lines = [
    {
      id: 'l1',
      label: 'Pack Bureau',
      description: '',
      quantity: 2,
      unitPrice: 5000000,
      vatRate: 0,
      orderIndex: 0,
    },
  ];

  const standard = computeInvoiceTotals(lines, { invoiceType: 'standard' });
  assert.equal(standard.invoiceType, 'standard');
  assert.equal(standard.subtotal, 10000000);
  assert.equal(standard.depositPercentage, 100);
  assert.equal(standard.deductedDepositAmount, 0);
  assert.equal(standard.total, 10000000);

  const deposit70 = computeInvoiceTotals(lines, {
    invoiceType: 'deposit',
    depositPercentage: 70,
  });
  assert.equal(deposit70.invoiceType, 'deposit');
  assert.equal(deposit70.subtotal, 10000000);
  assert.equal(deposit70.depositPercentage, 70);
  assert.equal(deposit70.deductedDepositAmount, 0);
  assert.equal(deposit70.total, 7000000);

  const balance = computeInvoiceTotals(lines, {
    invoiceType: 'standard',
    deductedDepositAmount: 7000000,
  });
  assert.equal(balance.invoiceType, 'standard');
  assert.equal(balance.subtotal, 10000000);
  assert.equal(balance.deductedDepositAmount, 7000000);
  assert.equal(balance.total, 3000000);

  const flooredBalance = computeInvoiceTotals(lines, {
    invoiceType: 'standard',
    deductedDepositAmount: 15000000,
  });
  assert.equal(flooredBalance.deductedDepositAmount, 10000000);
  assert.equal(flooredBalance.total, 0);
});

test('getPaidDepositInvoicesForClient filters paid deposit invoices matching client', () => {
  const makeInv = (overrides: Partial<Invoice>): Invoice => ({
    id: 'inv-x',
    entityId: 'arena-business-center',
    contactId: 'c1',
    companyId: 'co1',
    invoiceNumber: 'FAC-ABC-2026-0001',
    invoiceType: 'deposit',
    depositPercentage: 30,
    status: 'Payée',
    issueDate: '2026-11-10',
    dueDate: '2026-11-20',
    currency: 'MGA',
    subtotal: 1000000,
    vatAmount: 0,
    total: 300000,
    paidAmount: 300000,
    remainingAmount: 0,
    legalMentions: '',
    notes: '',
    createdByUid: 'u1',
    createdAt: '2026-11-10T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
    ...overrides,
  });

  const invoices: Invoice[] = [
    makeInv({ id: 'paid-dep-c1', invoiceNumber: 'FAC-ABC-2026-0001' }),
    makeInv({ id: 'unpaid-dep-c1', status: 'Émise', paidAmount: 0, remainingAmount: 300000 }),
    makeInv({ id: 'paid-std-c1', invoiceType: 'standard', depositPercentage: 100 }),
    makeInv({ id: 'paid-dep-other', contactId: 'c2', companyId: 'co2' }),
    makeInv({ id: 'paid-dep-b2c', contactId: 'c3', companyId: '' }),
  ];

  const matchCo1 = getPaidDepositInvoicesForClient(invoices, {
    companyId: 'co1',
    contactId: 'c1',
    todayIso: '2026-11-15',
  });
  assert.deepEqual(
    matchCo1.map((i) => i.id),
    ['paid-dep-c1']
  );

  const excludedSelf = getPaidDepositInvoicesForClient(invoices, {
    companyId: 'co1',
    contactId: 'c1',
    excludeInvoiceId: 'paid-dep-c1',
    todayIso: '2026-11-15',
  });
  assert.equal(excludedSelf.length, 0);

  const matchB2C = getPaidDepositInvoicesForClient(invoices, {
    contactId: 'c3',
    todayIso: '2026-11-15',
  });
  assert.deepEqual(
    matchB2C.map((i) => i.id),
    ['paid-dep-b2c']
  );
});

test('Balance invoice: computeInvoiceTotals, entity deposit filtering, line cloning, and display labels', () => {
  const lines = [
    {
      id: 'l1',
      label: 'Domiciliation annuelle',
      description: 'Pack complet',
      quantity: 1,
      unitPrice: 51000000,
      vatRate: 0,
      orderIndex: 0,
    },
  ];

  const balanceTotals = computeInvoiceTotals(lines, {
    invoiceType: 'balance',
    depositPercentage: 30,
    deductedDepositAmount: 15300000,
  });
  assert.equal(balanceTotals.invoiceType, 'balance');
  assert.equal(balanceTotals.subtotal, 51000000);
  assert.equal(balanceTotals.depositPercentage, 30);
  assert.equal(balanceTotals.deductedDepositAmount, 15300000);
  assert.equal(balanceTotals.total, 35700000);

  const makeDep = (overrides: Partial<Invoice>): Invoice => ({
    id: 'dep-x',
    entityId: 'arena-business-center',
    contactId: 'c1',
    companyId: 'co1',
    invoiceNumber: 'FAC-ABC-2026-0001',
    invoiceType: 'deposit',
    depositPercentage: 30,
    status: 'Payée',
    issueDate: '2026-11-10',
    dueDate: '2026-11-20',
    currency: 'MGA',
    subtotal: 51000000,
    vatAmount: 0,
    total: 15300000,
    paidAmount: 15300000,
    remainingAmount: 0,
    legalMentions: '',
    notes: '',
    createdByUid: 'u1',
    createdAt: '2026-11-10T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
    ...overrides,
  });

  const allInvoices: Invoice[] = [
    makeDep({ id: 'dep-abc-paid', entityId: 'arena-business-center', status: 'Payée' }),
    makeDep({ id: 'dep-abc-issued', entityId: 'arena-business-center', status: 'Émise', paidAmount: 0, remainingAmount: 15300000 }),
    makeDep({ id: 'dep-abc-draft', entityId: 'arena-business-center', status: 'Brouillon' }),
    makeDep({ id: 'dep-abc-cancelled', entityId: 'arena-business-center', status: 'Annulée' }),
    makeDep({ id: 'std-abc', entityId: 'arena-business-center', invoiceType: 'standard', depositPercentage: 100 }),
    makeDep({ id: 'dep-imp-paid', entityId: 'improveo', invoiceNumber: 'FAC-IMP-2026-0001' }),
  ];

  const abcDeposits = getDepositInvoicesForEntity(allInvoices, {
    entityId: 'arena-business-center',
  });
  assert.deepEqual(
    abcDeposits.map((i) => i.id),
    ['dep-abc-paid', 'dep-abc-issued']
  );

  const impDeposits = getDepositInvoicesForEntity(allInvoices, {
    entityId: 'improveo',
  });
  assert.deepEqual(
    impDeposits.map((i) => i.id),
    ['dep-imp-paid']
  );

  const cloned = buildBalanceLinesFromDepositItems(
    [
      {
        invoiceId: 'dep-abc-paid',
        productId: 'prod-1',
        label: 'Domiciliation',
        description: 'Ligne B',
        quantity: 2,
        unitPrice: 1000000,
        orderIndex: 1,
      },
      {
        invoiceId: 'dep-abc-paid',
        label: 'Frais dossier',
        description: 'Ligne A',
        quantity: 1,
        unitPrice: 500000,
        orderIndex: 0,
      },
      {
        invoiceId: 'dep-imp-paid',
        label: 'Autre entité',
        quantity: 1,
        unitPrice: 900000,
        orderIndex: 0,
      },
    ],
    'dep-abc-paid'
  );
  assert.equal(cloned.length, 2);
  assert.equal(cloned[0].label, 'Frais dossier');
  assert.equal(cloned[1].label, 'Domiciliation');
  assert.equal(cloned[1].productId, 'prod-1');

  const balanceSpec = getInvoiceTotalsDisplaySpec({
    kind: 'invoice',
    invoiceType: 'balance',
    subtotal: 51000000,
    depositPercentage: 30,
    deductedDepositAmount: 15300000,
  });
  assert.equal(balanceSpec.docTitle, 'FACTURE DE SOLDE');
  assert.equal(balanceSpec.depositRowLabel, 'ACOMPTE PAYÉ (30%)');
  assert.equal(balanceSpec.netLabel, 'NET À PAYER');

  const depositSpec = getInvoiceTotalsDisplaySpec({
    kind: 'invoice',
    invoiceType: 'deposit',
    subtotal: 51000000,
    depositPercentage: 30,
  });
  assert.equal(depositSpec.docTitle, "FACTURE D'ACOMPTE");
  assert.equal(depositSpec.depositRowLabel, 'ACOMPTE FACTURÉ (30%)');
  assert.equal(depositSpec.netLabel, 'NET À PAYER');

  assert.equal(getDocumentAmountInWordsPrefix('quote'), 'Arrêté le présent devis à la somme de ');
  assert.equal(
    getDocumentAmountInWordsPrefix('invoice'),
    'Arrêtée la présente facture à la somme de '
  );
  assert.equal(shouldRenderStampAndSignature('quote'), false);
  assert.equal(shouldRenderStampAndSignature('invoice'), true);
});

test('Client fiscal info displays CIN for individuals and NIF/STAT/RCS for affiliated companies', () => {
  const individualInfo = getClientFiscalInfo(null, { cin: ' 101 251 004 812 ' });
  assert.equal(individualInfo.isIndividual, true);
  assert.deepEqual(individualInfo.lines, [{ label: 'CIN', value: '101 251 004 812' }]);

  const individualWithoutCin = getClientFiscalInfo(undefined, { cin: '' });
  assert.equal(individualWithoutCin.isIndividual, true);
  assert.deepEqual(individualWithoutCin.lines, [{ label: 'CIN', value: '' }]);

  const companyInfo = getClientFiscalInfo(
    {
      legalName: 'Véranda Lumière SAS',
      nif: '4001234567',
      stat: '46101 11 2020 0 10012',
      rcs: 'RCS Antananarivo 2020 B 00123',
    },
    { cin: '101 251 004 812' }
  );
  assert.equal(companyInfo.isIndividual, false);
  assert.deepEqual(companyInfo.lines, [
    { label: 'NIF', value: '4001234567' },
    { label: 'STAT', value: '46101 11 2020 0 10012' },
    { label: 'RCS', value: 'RCS Antananarivo 2020 B 00123' },
  ]);
});

test('formatInlineAddress formats "Adresse, Ville, Pays" on one line and omits commas for empty fields', () => {
  assert.equal(
    formatInlineAddress('Lot III V 19 A Anosizato Est I', '101 Antananarivo', 'Madagascar'),
    'Lot III V 19 A Anosizato Est I, 101 Antananarivo, Madagascar'
  );
  assert.equal(
    formatInlineAddress('', '101 Antananarivo', 'Madagascar'),
    '101 Antananarivo, Madagascar'
  );
  assert.equal(
    formatInlineAddress('Lot III V 19 A Anosizato Est I', '', 'Madagascar'),
    'Lot III V 19 A Anosizato Est I, Madagascar'
  );
  assert.equal(
    formatInlineAddress('Lot III V 19 A Anosizato Est I', '101 Antananarivo', ''),
    'Lot III V 19 A Anosizato Est I, 101 Antananarivo'
  );
  assert.equal(formatInlineAddress('   ', undefined, 'Madagascar'), 'Madagascar');
  assert.equal(formatInlineAddress('', '   ', null), '');
  assert.equal(
    formatInlineAddress('Lot III V 19 A,', ' 101 Antananarivo ', 'Madagascar'),
    'Lot III V 19 A, 101 Antananarivo, Madagascar'
  );
});

test('buildCatalogOptions deduplicates defaults, existing product values, and custom additions', () => {
  const folderOpts = buildCatalogOptions(
    ['Domiciliation Tana', 'hébergement & bureaux', '   '],
    DEFAULT_PRODUCT_FOLDERS,
    'Archive 2026'
  );
  assert.ok(folderOpts.includes('Catalogue général'));
  assert.ok(folderOpts.includes('Domiciliation Tana'));
  assert.ok(folderOpts.includes('Archive 2026'));
  assert.equal(
    folderOpts.filter((f) => f.toLowerCase() === 'hébergement & bureaux').length,
    1
  );

  const categoryOpts = buildCatalogOptions(
    ['Pack VIP', 'services'],
    DEFAULT_PRODUCT_CATEGORIES,
    'Événementiel'
  );
  assert.ok(categoryOpts.includes('Services'));
  assert.ok(categoryOpts.includes('Pack VIP'));
  assert.ok(categoryOpts.includes('Événementiel'));
  assert.equal(
    categoryOpts.filter((c) => c.toLowerCase() === 'services').length,
    1
  );
});

test('Managed catalog folders & categories support autonomous add, rename, and permanent removal of defaults', () => {
  // When unconfigured (undefined), falls back to defaults + existing product values
  const initial = getManagedCatalogList(undefined, DEFAULT_PRODUCT_FOLDERS, ['Custom A']);
  assert.ok(initial.includes('Catalogue général'));
  assert.ok(initial.includes('Artisanat & Décoration'));
  assert.ok(initial.includes('Custom A'));

  // Remove a default folder -> once configured, it does NOT reappear from defaults
  const afterRemove = removeManagedCatalogValue(initial, 'Artisanat & Décoration');
  assert.equal(afterRemove.includes('Artisanat & Décoration'), false);
  const resolvedAfterRemove = resolveManagedCatalogOptions(
    afterRemove,
    DEFAULT_PRODUCT_FOLDERS,
    ['Artisanat & Décoration']
  );
  assert.equal(resolvedAfterRemove.includes('Artisanat & Décoration'), false);

  // Add & rename cleanly with case-insensitive deduplication
  const afterAdd = addManagedCatalogValue(afterRemove, 'Coworking VIP');
  assert.ok(afterAdd.includes('Coworking VIP'));
  const afterRename = renameManagedCatalogValue(afterAdd, 'Coworking VIP', 'Espaces Coworking');
  assert.equal(afterRename.includes('Coworking VIP'), false);
  assert.ok(afterRename.includes('Espaces Coworking'));
});

test('parseFormattedDescriptionLines preserves line breaks, dashes, indentation, and internal blank lines', () => {
  assert.deepEqual(parseFormattedDescriptionLines(''), []);
  assert.deepEqual(parseFormattedDescriptionLines('   \n  '), []);

  const parsed = parseFormattedDescriptionLines(
    'Prestation complète :\n- Domiciliation commerciale\n  - Notification WhatsApp\n\n• Accès salle de réunion'
  );
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0], {
    kind: 'text',
    raw: 'Prestation complète :',
    content: 'Prestation complète :',
    indentLevel: 0,
  });
  assert.deepEqual(parsed[1], {
    kind: 'bullet',
    raw: '- Domiciliation commerciale',
    bullet: '-',
    content: 'Domiciliation commerciale',
    indentLevel: 0,
  });
  assert.deepEqual(parsed[2], {
    kind: 'bullet',
    raw: '  - Notification WhatsApp',
    bullet: '-',
    content: 'Notification WhatsApp',
    indentLevel: 1,
  });
  assert.equal(parsed[3].kind, 'blank');
  assert.deepEqual(parsed[4], {
    kind: 'bullet',
    raw: '• Accès salle de réunion',
    bullet: '•',
    content: 'Accès salle de réunion',
    indentLevel: 0,
  });
});

test('computeRemovedLineItemIds identifies deleted quote/invoice items while preserving kept and newly added lines', () => {
  const existing = [{ id: 'ii-1' }, { id: 'ii-2' }, { id: 'ii-3' }, { id: 'ii-2' }];
  const next = [{ id: 'ii-1' }, { id: 'ii-3' }, { id: 'il-new-4' }, { id: undefined }];
  assert.deepEqual(computeRemovedLineItemIds(existing, next), ['ii-2']);
  assert.deepEqual(computeRemovedLineItemIds(existing, [{ id: 'ii-1' }]), ['ii-2', 'ii-3']);
  assert.deepEqual(computeRemovedLineItemIds(existing, existing), []);
});

test('Offre early bird discount lines calculate fixed and percentage reductions, preserve cloning, and exclude from product revenue', () => {
  assert.equal(EARLY_BIRD_DEFAULT_LABEL, 'Offre early bird');
  assert.equal(isDiscountLine({ lineType: 'discount' }), true);
  assert.equal(isDiscountLine({ lineType: 'item' }), false);
  assert.equal(
    formatDocumentLineDisplayLabel({
      label: 'Offre early bird',
      lineType: 'discount',
      discountPercentage: 10,
    }),
    'Offre early bird (-10 %)'
  );
  assert.equal(
    formatDocumentLineDisplayLabel({
      label: 'Offre early bird -15%',
      lineType: 'discount',
      discountPercentage: 15,
    }),
    'Offre early bird -15%'
  );

  // Fixed discount amount
  const fixedRes = computeDocumentTotals([
    {
      id: 'l1',
      label: 'Domiciliation',
      description: '',
      quantity: 2,
      unitPrice: 500000,
      vatRate: 0,
      orderIndex: 0,
    },
    {
      id: 'd1',
      lineType: 'discount',
      label: 'Offre early bird',
      description: 'Souscription anticipée',
      quantity: 1,
      unitPrice: 150000,
      vatRate: 0,
      orderIndex: 1,
    },
  ]);
  assert.equal(fixedRes.grossSubtotal, 1000000);
  assert.equal(fixedRes.discountTotal, 150000);
  assert.equal(fixedRes.subtotal, 850000);
  assert.equal(fixedRes.total, 850000);
  assert.equal(fixedRes.lines[1].lineTotal, 150000);

  // Percentage discount on gross subtotal
  const pctRes = computeDocumentTotals([
    {
      id: 'l1',
      label: 'Audit',
      description: '',
      quantity: 1,
      unitPrice: 2000000,
      vatRate: 0,
      orderIndex: 0,
    },
    {
      id: 'd1',
      lineType: 'discount',
      discountPercentage: 10,
      label: 'Offre early bird',
      description: '',
      quantity: 1,
      unitPrice: 0,
      vatRate: 0,
      orderIndex: 1,
    },
  ]);
  assert.equal(pctRes.grossSubtotal, 2000000);
  assert.equal(pctRes.discountTotal, 200000);
  assert.equal(pctRes.subtotal, 1800000);
  assert.equal(pctRes.lines[1].unitPrice, 200000);
  assert.equal(pctRes.lines[1].lineTotal, 200000);

  // Floors at 0 when discount exceeds gross subtotal
  const floored = computeDocumentTotals([
    {
      id: 'l1',
      label: 'Prestation',
      description: '',
      quantity: 1,
      unitPrice: 100000,
      vatRate: 0,
      orderIndex: 0,
    },
    {
      id: 'd1',
      lineType: 'discount',
      label: 'Offre early bird',
      description: '',
      quantity: 1,
      unitPrice: 250000,
      vatRate: 0,
      orderIndex: 1,
    },
  ]);
  assert.equal(floored.subtotal, 0);
  assert.equal(floored.total, 0);

  // Deposit & Balance apply AFTER discount
  const depWithDiscount = computeInvoiceTotals(
    [
      {
        id: 'l1',
        label: 'Pack annuel',
        description: '',
        quantity: 1,
        unitPrice: 10000000,
        vatRate: 0,
        orderIndex: 0,
      },
      {
        id: 'd1',
        lineType: 'discount',
        discountPercentage: 10,
        label: 'Offre early bird',
        description: '',
        quantity: 1,
        unitPrice: 0,
        vatRate: 0,
        orderIndex: 1,
      },
    ],
    { invoiceType: 'deposit', depositPercentage: 30 }
  );
  assert.equal(depWithDiscount.grossSubtotal, 10000000);
  assert.equal(depWithDiscount.discountTotal, 1000000);
  assert.equal(depWithDiscount.subtotal, 9000000);
  assert.equal(depWithDiscount.total, 2700000);

  const balWithDiscount = computeInvoiceTotals(
    [
      {
        id: 'l1',
        label: 'Pack annuel',
        description: '',
        quantity: 1,
        unitPrice: 10000000,
        vatRate: 0,
        orderIndex: 0,
      },
      {
        id: 'd1',
        lineType: 'discount',
        discountPercentage: 10,
        label: 'Offre early bird',
        description: '',
        quantity: 1,
        unitPrice: 0,
        vatRate: 0,
        orderIndex: 1,
      },
    ],
    { invoiceType: 'balance', depositPercentage: 30, deductedDepositAmount: 2700000 }
  );
  assert.equal(balWithDiscount.subtotal, 9000000);
  assert.equal(balWithDiscount.total, 6300000);

  // buildBalanceLinesFromDepositItems preserves discount metadata
  const cloned = buildBalanceLinesFromDepositItems(
    [
      {
        invoiceId: 'dep-1',
        label: 'Pack annuel',
        quantity: 1,
        unitPrice: 10000000,
        orderIndex: 0,
      },
      {
        invoiceId: 'dep-1',
        lineType: 'discount',
        discountPercentage: 10,
        label: 'Offre early bird',
        description: 'Réduction anticipée',
        quantity: 1,
        unitPrice: 1000000,
        orderIndex: 1,
      },
    ],
    'dep-1'
  );
  assert.equal(cloned.length, 2);
  assert.equal(cloned[1].lineType, 'discount');
  assert.equal(cloned[1].discountPercentage, 10);

  // computeSalesByProduct excludes discount lines
  const sales = computeSalesByProduct(
    [
      {
        id: 'inv-sales-1',
        entityId: 'arena-business-center',
        contactId: 'c1',
        companyId: 'co1',
        invoiceNumber: 'FAC-ABC-2026-0090',
        status: 'Émise',
        issueDate: '2026-12-01',
        dueDate: '2026-12-15',
        currency: 'MGA',
        subtotal: 900000,
        vatAmount: 0,
        total: 900000,
        paidAmount: 0,
        remainingAmount: 900000,
        legalMentions: '',
        notes: '',
        createdByUid: 'u1',
        createdAt: '2026-12-01',
        updatedAt: '2026-12-01',
      },
    ],
    [
      {
        id: 'ii-1',
        invoiceId: 'inv-sales-1',
        entityId: 'arena-business-center',
        label: 'Domiciliation',
        description: '',
        quantity: 1,
        unitPrice: 1000000,
        vatRate: 0,
        lineTotal: 1000000,
        orderIndex: 0,
      },
      {
        id: 'ii-2',
        invoiceId: 'inv-sales-1',
        entityId: 'arena-business-center',
        lineType: 'discount',
        label: 'Offre early bird',
        description: '',
        quantity: 1,
        unitPrice: 100000,
        vatRate: 0,
        lineTotal: 100000,
        orderIndex: 1,
      },
    ],
    []
  );
  assert.equal(sales.length, 1);
  assert.equal(sales[0].name, 'Domiciliation');
  assert.equal(sales[0].revenue, 1000000);
});

test('Catalog discount products build discount lines, format labels, and validate bounds', () => {
  const pctDiscountProduct: Product = {
    id: 'prod-disc-pct',
    lineType: 'discount',
    discountPercentage: 15,
    name: 'Remise fidélité',
    sku: 'REM-FID-15',
    description: 'Accordée aux clients annuels',
    folder: 'Offres & Remises',
    category: 'Remises & Offres',
    customProperties: [],
    price: 0,
    unitCost: 0,
    pricingType: 'fixed',
    pricingTiers: [],
    billingFrequency: 'one_time',
    billingDurationUnit: 'unlimited',
    currency: 'MGA',
    unit: 'remise',
    vatRate: 0,
    active: true,
    entityIds: [],
    createdAt: '2026-12-01',
    updatedAt: '2026-12-01',
  };

  const fixedDiscountProduct: Product = {
    ...pctDiscountProduct,
    id: 'prod-disc-fixed',
    discountPercentage: undefined,
    name: 'Remise lancement',
    sku: 'REM-LANC-50K',
    price: 50000,
  };

  assert.equal(isDiscountProduct(pctDiscountProduct), true);
  assert.equal(isDiscountProduct({ lineType: 'item' }), false);

  assert.equal(
    formatCatalogProductOptionLabel(pctDiscountProduct, (v) => `${v} Ar`),
    'Remise fidélité — Remise -15 %'
  );
  assert.equal(
    formatCatalogProductOptionLabel(fixedDiscountProduct, (v) => `${v} Ar`),
    'Remise lancement — Remise -50000 Ar'
  );

  const builtPctLine = buildDocumentLineFromProduct(pctDiscountProduct, 1, 'ql');
  assert.equal(builtPctLine.lineType, 'discount');
  assert.equal(builtPctLine.discountPercentage, 15);
  assert.equal(builtPctLine.productId, 'prod-disc-pct');
  assert.equal(builtPctLine.description, 'Accordée aux clients annuels');

  const builtFixedLine = buildDocumentLineFromProduct(fixedDiscountProduct, 1, 'il');
  assert.equal(builtFixedLine.lineType, 'discount');
  assert.equal(builtFixedLine.discountPercentage, undefined);
  assert.equal(builtFixedLine.unitPrice, 50000);

  // Compute totals using catalog discount line
  const totalsWithCatalogDiscount = computeDocumentTotals([
    {
      id: 'l-svc',
      label: 'Domiciliation',
      description: '',
      quantity: 1,
      unitPrice: 1000000,
      vatRate: 0,
      orderIndex: 0,
    },
    builtPctLine,
  ]);
  assert.equal(totalsWithCatalogDiscount.discountTotal, 150000);
  assert.equal(totalsWithCatalogDiscount.total, 850000);

  // Validation rejects out-of-range percentages
  assert.ok(
    validateProductInput(
      {
        lineType: 'discount',
        name: 'Remise invalide',
        sku: 'REM-BAD-1',
        folder: 'Offres & Remises',
        price: 0,
        unitCost: 0,
        discountPercentage: -5,
        pricingType: 'fixed',
      },
      []
    )
  );
  assert.ok(
    validateProductInput(
      {
        lineType: 'discount',
        name: 'Remise excessive',
        sku: 'REM-BAD-2',
        folder: 'Offres & Remises',
        price: 0,
        unitCost: 0,
        discountPercentage: 110,
        pricingType: 'fixed',
      },
      []
    )
  );
  assert.equal(
    validateProductInput(
      {
        lineType: 'discount',
        name: 'Remise valide',
        sku: 'REM-OK-1',
        folder: 'Offres & Remises',
        price: 0,
        unitCost: 0,
        discountPercentage: 15,
        pricingType: 'fixed',
      },
      []
    ),
    null
  );
});

test('formatSignedDocumentAmount and formatSignedCurrency attach minus sign directly before digits', () => {
  assert.equal(formatSignedDocumentAmount(150000), '150 000');
  assert.equal(
    formatSignedDocumentAmount(150000, { negative: true, includeZeroSign: true }),
    '-150 000'
  );
  assert.equal(
    formatSignedDocumentAmount(-150000, { negative: true, includeZeroSign: true }),
    '-150 000'
  );
  assert.equal(
    formatSignedDocumentAmount(0, { negative: true, includeZeroSign: true }),
    '-0'
  );
  assert.equal(formatSignedDocumentAmount(0, { negative: true }), '0');

  const mockFormatCurrency = (val: number, curr = 'MGA') =>
    `${Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${curr === 'MGA' ? 'Ar' : curr}`;

  assert.equal(
    formatSignedCurrency(100000, 'MGA', mockFormatCurrency, {
      negative: true,
      includeZeroSign: true,
    }),
    '-100 000 Ar'
  );
  assert.equal(
    formatSignedCurrency(-25000, 'MGA', mockFormatCurrency, {
      negative: true,
      includeZeroSign: true,
    }),
    '-25 000 Ar'
  );
  assert.equal(
    formatSignedCurrency(0, 'MGA', mockFormatCurrency, {
      negative: true,
      includeZeroSign: true,
    }),
    '-0 Ar'
  );
  assert.equal(
    formatSignedCurrency(100000, 'MGA', mockFormatCurrency),
    '100 000 Ar'
  );
});

test('formatCompanyRecipientName appends legalStatus unless already present at end or Autre', () => {
  assert.equal(
    formatCompanyRecipientName({ legalName: 'CURLY AHO', legalStatus: 'SA' }),
    'CURLY AHO SA'
  );
  assert.equal(
    formatCompanyRecipientName({ legalName: 'Hôtel Particulier Bellecour SA', legalStatus: 'SA' }),
    'Hôtel Particulier Bellecour SA'
  );
  assert.equal(
    formatCompanyRecipientName({ legalName: 'Institut Horizon Formation SARL', legalStatus: 'sarl' }),
    'Institut Horizon Formation SARL'
  );
  assert.equal(
    formatCompanyRecipientName({ legalName: 'Studio Libre', legalStatus: 'Autre' }),
    'Studio Libre'
  );
  assert.equal(
    formatCompanyRecipientName({ legalName: 'Studio Sans Statut', legalStatus: '' }),
    'Studio Sans Statut'
  );
  assert.equal(
    formatCompanyRecipientName({ legalName: '', tradeName: 'CURLY AHO', legalStatus: 'SA' }),
    'CURLY AHO SA'
  );
  assert.equal(formatCompanyRecipientName(null), '');
});

test('Bidirectional contact/company client selection auto-fills cleanly without conflicting with Particuliers', () => {
  const companies = [
    { id: 'comp-a', primaryContactId: 'ct-a2' },
    { id: 'comp-b', primaryContactId: '' },
    { id: 'comp-empty', primaryContactId: '' },
  ];
  const contacts = [
    { id: 'ct-a1', companyId: 'comp-a' },
    { id: 'ct-a2', companyId: 'comp-a' },
    { id: 'ct-b1', companyId: 'comp-b' },
    { id: 'ct-part-1', companyId: '' },
    { id: 'ct-part-2', companyId: '' },
  ];

  // Selecting company prefers primaryContactId, else falls back to first linked contact, else empty
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange('comp-a', '', companies, contacts),
    { companySelectValue: 'comp-a', contactId: 'ct-a2' }
  );
  // If user already picked another contact of the same company, keep that contact
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange('comp-a', 'ct-a1', companies, contacts),
    { companySelectValue: 'comp-a', contactId: 'ct-a1' }
  );
  // Fallback when primaryContactId is empty
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange('comp-b', '', companies, contacts),
    { companySelectValue: 'comp-b', contactId: 'ct-b1' }
  );
  // Company with no contacts clears any mismatched Particulier/other contact
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange('comp-empty', 'ct-part-1', companies, contacts),
    { companySelectValue: 'comp-empty', contactId: '' }
  );

  // Selecting Particulier preserves an already-selected Particulier contact, and clears B2B contacts
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange(
      INDIVIDUAL_COMPANY_SELECT_VALUE,
      'ct-part-2',
      companies,
      contacts
    ),
    { companySelectValue: INDIVIDUAL_COMPANY_SELECT_VALUE, contactId: 'ct-part-2' }
  );
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange(
      INDIVIDUAL_COMPANY_SELECT_VALUE,
      'ct-a2',
      companies,
      contacts
    ),
    { companySelectValue: INDIVIDUAL_COMPANY_SELECT_VALUE, contactId: '' }
  );
  // Resetting company to empty clears contact
  assert.deepEqual(
    resolveClientSelectionOnCompanyChange('', 'ct-a2', companies, contacts),
    { companySelectValue: '', contactId: '' }
  );

  // Selecting contact sets company or Particulier accordingly
  assert.deepEqual(resolveClientSelectionOnContactChange('ct-b1', contacts), {
    contactId: 'ct-b1',
    companySelectValue: 'comp-b',
  });
  assert.deepEqual(resolveClientSelectionOnContactChange('ct-part-1', contacts), {
    contactId: 'ct-part-1',
    companySelectValue: INDIVIDUAL_COMPANY_SELECT_VALUE,
  });
  assert.deepEqual(resolveClientSelectionOnContactChange('', contacts), {
    contactId: '',
    companySelectValue: '',
  });

  // Persisted companyId normalizes __individual__ back to ''
  assert.equal(normalizePersistedCompanyId(INDIVIDUAL_COMPANY_SELECT_VALUE), '');
  assert.equal(normalizePersistedCompanyId(''), '');
  assert.equal(normalizePersistedCompanyId('comp-a'), 'comp-a');

  // Partitioning contacts puts affiliated company contacts or individual contacts first cleanly
  const partCompany = partitionContactsForCompany(contacts, 'comp-a', companies);
  assert.equal(partCompany.mode, 'company');
  assert.deepEqual(partCompany.primaryGroup.map((c) => c.id), ['ct-a1', 'ct-a2']);
  assert.deepEqual(partCompany.secondaryGroup.map((c) => c.id), ['ct-b1', 'ct-part-1', 'ct-part-2']);

  const partIndiv = partitionContactsForCompany(contacts, INDIVIDUAL_COMPANY_SELECT_VALUE, companies);
  assert.equal(partIndiv.mode, 'individual');
  assert.deepEqual(partIndiv.primaryGroup.map((c) => c.id), ['ct-part-1', 'ct-part-2']);
  assert.deepEqual(partIndiv.secondaryGroup.map((c) => c.id), ['ct-a1', 'ct-a2', 'ct-b1']);

  const partAll = partitionContactsForCompany(contacts, '', companies);
  assert.equal(partAll.mode, 'all');
  assert.equal(partAll.primaryGroup.length, contacts.length);
});

test('Only active super_admin users are authorized to delete quotes and invoices', () => {
  assert.equal(canDeleteQuotes({ role: 'super_admin', active: true }), true);
  assert.equal(canDeleteInvoices({ role: 'super_admin', active: true }), true);

  // Inactive super admin is denied
  assert.equal(canDeleteQuotes({ role: 'super_admin', active: false }), false);
  assert.equal(canDeleteInvoices({ role: 'super_admin', active: false }), false);

  // All non-super-admin roles are denied
  for (const role of ['entity_admin', 'manager', 'sales', 'reader'] as const) {
    assert.equal(canDeleteQuotes({ role, active: true }), false);
    assert.equal(canDeleteInvoices({ role, active: true }), false);
  }
  assert.equal(canDeleteQuotes(null), false);
  assert.equal(canDeleteInvoices(undefined), false);
});

test('Quote deletion removes quote and its items while unlinking converted invoices', () => {
  const quotes: Quote[] = [
    {
      id: 'q-1',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteNumber: 'DEV-ABC-2026-0001',
      status: 'Converti en facture',
      issueDate: '2026-10-01',
      validUntil: '2026-10-31',
      currency: 'MGA',
      subtotal: 500000,
      vatAmount: 0,
      total: 500000,
      notes: '',
      legalMentions: '',
      createdByUid: 'u1',
      convertedInvoiceId: 'inv-1',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
    {
      id: 'q-2',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteNumber: 'DEV-ABC-2026-0002',
      status: 'Envoyé',
      issueDate: '2026-10-02',
      validUntil: '2026-11-01',
      currency: 'MGA',
      subtotal: 200000,
      vatAmount: 0,
      total: 200000,
      notes: '',
      legalMentions: '',
      createdByUid: 'u1',
      createdAt: '2026-10-02T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
    },
  ];
  const quoteItems: QuoteItem[] = [
    {
      id: 'qi-1',
      quoteId: 'q-1',
      entityId: 'arena-business-center',
      label: 'Prestation 1',
      description: '',
      quantity: 1,
      unitPrice: 500000,
      vatRate: 0,
      lineTotal: 500000,
      orderIndex: 0,
    },
    {
      id: 'qi-2',
      quoteId: 'q-2',
      entityId: 'arena-business-center',
      label: 'Prestation 2',
      description: '',
      quantity: 1,
      unitPrice: 200000,
      vatRate: 0,
      lineTotal: 200000,
      orderIndex: 0,
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 'inv-1',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteId: 'q-1',
      invoiceNumber: 'FAC-ABC-2026-0001',
      status: 'Émise',
      issueDate: '2026-10-05',
      dueDate: '2026-11-05',
      currency: 'MGA',
      subtotal: 500000,
      vatAmount: 0,
      total: 500000,
      paidAmount: 0,
      remainingAmount: 500000,
      legalMentions: '',
      notes: '',
      createdByUid: 'u1',
      createdAt: '2026-10-05T00:00:00Z',
      updatedAt: '2026-10-05T00:00:00Z',
    },
  ];

  const plan = buildQuoteDeletionPlan({ quoteId: 'q-1', quoteItems, invoices });
  assert.deepEqual(plan.removedQuoteItemIds, ['qi-1']);
  assert.deepEqual(plan.unlinkedInvoiceIds, ['inv-1']);

  const next = applyQuoteDeletionToState({
    quoteId: 'q-1',
    quotes,
    quoteItems,
    invoices,
    updatedAtIso: '2026-12-04T12:00:00Z',
  });
  assert.deepEqual(next.quotes.map((q) => q.id), ['q-2']);
  assert.deepEqual(next.quoteItems.map((qi) => qi.id), ['qi-2']);
  assert.equal(next.invoices.length, 1);
  assert.equal(next.invoices[0].quoteId, undefined);
  assert.equal('quoteId' in next.invoices[0], false);
  assert.equal(next.invoices[0].updatedAt, '2026-12-04T12:00:00Z');
});

test('Invoice deletion cascades items, payments, notifications, and unlinks source quote and deposit consumers', () => {
  const quotes: Quote[] = [
    {
      id: 'q-src',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteNumber: 'DEV-ABC-2026-0010',
      status: 'Converti en facture',
      issueDate: '2026-10-01',
      validUntil: '2026-10-31',
      currency: 'MGA',
      subtotal: 1000000,
      vatAmount: 0,
      total: 1000000,
      notes: '',
      legalMentions: '',
      createdByUid: 'u1',
      convertedInvoiceId: 'inv-dep',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    },
  ];
  const invoices: Invoice[] = [
    {
      id: 'inv-dep',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      quoteId: 'q-src',
      invoiceNumber: 'FAC-ABC-2026-0010',
      invoiceType: 'deposit',
      depositPercentage: 30,
      status: 'Payée',
      issueDate: '2026-10-02',
      dueDate: '2026-10-15',
      currency: 'MGA',
      subtotal: 1000000,
      vatAmount: 0,
      total: 300000,
      paidAmount: 300000,
      remainingAmount: 0,
      legalMentions: '',
      notes: '',
      createdByUid: 'u1',
      createdAt: '2026-10-02T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
    },
    {
      id: 'inv-bal',
      entityId: 'arena-business-center',
      contactId: 'ct-1',
      companyId: 'comp-1',
      invoiceNumber: 'FAC-ABC-2026-0011',
      invoiceType: 'balance',
      depositPercentage: 30,
      deductedDepositInvoiceId: 'inv-dep',
      deductedDepositAmount: 300000,
      status: 'Émise',
      issueDate: '2026-10-20',
      dueDate: '2026-11-20',
      currency: 'MGA',
      subtotal: 1000000,
      vatAmount: 0,
      total: 700000,
      paidAmount: 0,
      remainingAmount: 700000,
      legalMentions: '',
      notes: '',
      createdByUid: 'u1',
      createdAt: '2026-10-20T00:00:00Z',
      updatedAt: '2026-10-20T00:00:00Z',
    },
  ];
  const invoiceItems: InvoiceItem[] = [
    {
      id: 'ii-dep',
      invoiceId: 'inv-dep',
      entityId: 'arena-business-center',
      label: 'Service A',
      description: '',
      quantity: 1,
      unitPrice: 1000000,
      vatRate: 0,
      lineTotal: 1000000,
      orderIndex: 0,
    },
    {
      id: 'ii-bal',
      invoiceId: 'inv-bal',
      entityId: 'arena-business-center',
      label: 'Service A',
      description: '',
      quantity: 1,
      unitPrice: 1000000,
      vatRate: 0,
      lineTotal: 1000000,
      orderIndex: 0,
    },
  ];
  const payments: Payment[] = [
    {
      id: 'pay-dep',
      invoiceId: 'inv-dep',
      entityId: 'arena-business-center',
      amount: 300000,
      paymentDate: '2026-10-03',
      paymentMethod: 'Virement',
      reference: 'VIR-10',
      recordedByUid: 'u1',
      notes: '',
      createdAt: '2026-10-03T00:00:00Z',
    },
  ];
  const notifications: CrmNotification[] = [
    {
      id: 'notif-dep',
      type: 'invoice_validation_requested',
      entityId: 'arena-business-center',
      invoiceId: 'inv-dep',
      invoiceNumber: 'FAC-ABC-2026-0010',
      title: 'Validation requise',
      message: 'Message',
      actorUid: 'u1',
      actorName: 'User',
      recipientRoles: ['super_admin'],
      readByUids: [],
      createdAt: '2026-10-02T00:00:00Z',
    },
    {
      id: 'notif-other',
      type: 'invoice_validated',
      entityId: 'arena-business-center',
      invoiceId: 'inv-bal',
      invoiceNumber: 'FAC-ABC-2026-0011',
      title: 'Validée',
      message: 'Message',
      actorUid: 'u1',
      actorName: 'User',
      recipientRoles: ['super_admin'],
      readByUids: [],
      createdAt: '2026-10-20T00:00:00Z',
    },
  ];

  const plan = buildInvoiceDeletionPlan({
    invoiceId: 'inv-dep',
    invoiceItems,
    payments,
    notifications,
    quotes,
    invoices,
  });
  assert.deepEqual(plan.removedInvoiceItemIds, ['ii-dep']);
  assert.deepEqual(plan.removedPaymentIds, ['pay-dep']);
  assert.deepEqual(plan.removedNotificationIds, ['notif-dep']);
  assert.deepEqual(plan.revertedQuoteUpdates, [{ quoteId: 'q-src', nextStatus: 'Accepté' }]);
  assert.deepEqual(plan.unlinkedDepositConsumerInvoiceIds, ['inv-bal']);

  const next = applyInvoiceDeletionToState({
    invoiceId: 'inv-dep',
    invoices,
    invoiceItems,
    payments,
    notifications,
    quotes,
    updatedAtIso: '2026-12-04T12:05:00Z',
  });
  assert.deepEqual(next.invoices.map((i) => i.id), ['inv-bal']);
  assert.equal('deductedDepositInvoiceId' in next.invoices[0], false);
  assert.equal(next.invoices[0].deductedDepositAmount, 300000);
  assert.deepEqual(next.invoiceItems.map((ii) => ii.id), ['ii-bal']);
  assert.deepEqual(next.payments, []);
  assert.deepEqual(next.notifications.map((n) => n.id), ['notif-other']);
  assert.equal(next.quotes[0].status, 'Accepté');
  assert.equal('convertedInvoiceId' in next.quotes[0], false);
  assert.equal(next.quotes[0].updatedAt, '2026-12-04T12:05:00Z');
});

test('Firestore sanitizers strip null/undefined fields, clamp strings, and enforce valid counter codes', () => {
  assert.equal(sanitizeCounterEntityCode('ABC-CUSTOM-1234567890'), 'ABC-CUSTOM-12345');
  assert.equal(sanitizeCounterEntityCode('@@@'), 'GRP');

  const dirtyInvoice = {
    id: 'inv-1',
    entityId: 'arena-business-center',
    contactId: 'ct-1',
    companyId: null as unknown as string,
    quoteId: 'quote-1',
    invoiceNumber: 'FAC-ABC-2026-0002',
    invoiceType: 'standard' as const,
    depositPercentage: 0,
    status: 'Émise' as const,
    approvalStatus: 'approved' as const,
    approvedByUid: 'uid-1',
    approvedByName: 'A'.repeat(180),
    approvedAt: '2026-12-08T01:00:00Z',
    showEuroConversion: false,
    euroExchangeRate: 0,
    euroBankName: null as unknown as string,
    issueDate: '2026-12-08',
    dueDate: '2027-01-07',
    currency: 'MGA',
    subtotal: 100000,
    vatAmount: 0,
    total: 100000,
    paidAmount: 0,
    remainingAmount: 100000,
    legalMentions: null as unknown as string,
    notes: 'B'.repeat(3500),
    createdByUid: 'uid-1',
    createdAt: '2026-12-08T01:00:00Z',
    updatedAt: '2026-12-08T01:00:00Z',
  };
  const cleanInv = sanitizeInvoiceForWrite(dirtyInvoice);
  assert.equal('companyId' in cleanInv, false);
  assert.equal('depositPercentage' in cleanInv, false);
  assert.equal('euroExchangeRate' in cleanInv, false);
  assert.equal('euroBankName' in cleanInv, false);
  assert.equal('legalMentions' in cleanInv, false);
  assert.equal((cleanInv.approvedByName as string).length, 120);
  assert.equal((cleanInv.notes as string).length, 3000);

  const cleanItem = sanitizeInvoiceItemForWrite({
    id: 'ii-1',
    invoiceId: 'inv-1',
    entityId: 'arena-business-center',
    productId: null as unknown as string,
    lineType: null as unknown as 'item',
    discountPercentage: null as unknown as number,
    label: '  ',
    description: null as unknown as string,
    quantity: 1,
    unitPrice: 100000,
    vatRate: 0,
    lineTotal: 100000,
    orderIndex: 0,
  });
  assert.equal('productId' in cleanItem, false);
  assert.equal('lineType' in cleanItem, false);
  assert.equal('discountPercentage' in cleanItem, false);
  assert.equal('description' in cleanItem, false);
  assert.equal(cleanItem.label, 'Prestation');

  const cleanQuote = sanitizeQuoteForWrite({
    id: 'q-1',
    entityId: 'arena-business-center',
    contactId: 'ct-1',
    companyId: null as unknown as string,
    quoteNumber: 'DEV-ABC-2026-0001',
    status: 'Envoyé',
    issueDate: '2026-12-08',
    validUntil: '2027-01-07',
    currency: 'MGA',
    subtotal: 100000,
    vatAmount: 0,
    total: 100000,
    notes: 'Test',
    legalMentions: 'Mentions',
    showEuroConversion: false,
    euroExchangeRate: 0,
    createdByUid: 'uid-1',
    createdAt: '2026-12-08T01:00:00Z',
    updatedAt: '2026-12-08T01:00:00Z',
  });
  assert.equal('companyId' in cleanQuote, false);
  assert.equal('euroExchangeRate' in cleanQuote, false);

  const cleanQuoteItem = sanitizeQuoteItemForWrite({
    id: 'qi-1',
    quoteId: 'q-1',
    entityId: 'arena-business-center',
    productId: '',
    label: 'Pack',
    description: 'D'.repeat(2500),
    quantity: 1,
    unitPrice: 50000,
    vatRate: 0,
    lineTotal: 50000,
    orderIndex: 0,
  });
  assert.equal('productId' in cleanQuoteItem, false);
  assert.equal((cleanQuoteItem.description as string).length, 2000);

  const cleanNotif = sanitizeNotificationForWrite({
    id: 'notif-1',
    type: 'invoice_validation_requested',
    entityId: 'arena-business-center',
    invoiceId: 'inv-1',
    invoiceNumber: 'FAC-ABC-2026-0002',
    title: 'T'.repeat(250),
    message: 'M'.repeat(700),
    actorUid: 'uid-1',
    actorName: 'N'.repeat(150),
    recipientRoles: ['super_admin'],
    readByUids: ['uid-1'],
    createdAt: '2026-12-08T01:00:00Z',
  });
  assert.equal((cleanNotif.title as string).length, 200);
  assert.equal((cleanNotif.message as string).length, 600);
  assert.equal((cleanNotif.actorName as string).length, 120);
});

test('diagnoseInvoiceWritePayloadsForRules identifies legacy quote field gaps, sales approval mismatches, and auth/read errors', () => {
  const cleanInv = {
    id: 'inv-1',
    entityId: 'arena-business-center',
    contactId: 'ct-1',
    invoiceNumber: 'FAC-ABC-2026-0001',
    status: 'Émise',
    approvalStatus: 'approved',
    issueDate: '2026-12-08',
    dueDate: '2027-01-07',
    currency: 'MGA',
    subtotal: 100000,
    vatAmount: 0,
    total: 100000,
    paidAmount: 0,
    remainingAmount: 100000,
    createdByUid: 'uid-admin',
  };
  const cleanItems = [
    {
      id: 'ii-1',
      invoiceId: 'inv-1',
      entityId: 'arena-business-center',
      label: 'Domiciliation',
      quantity: 1,
      unitPrice: 100000,
      vatRate: 0,
      lineTotal: 100000,
      orderIndex: 0,
    },
  ];

  const legacyQuoteDiag = diagnoseInvoiceWritePayloadsForRules({
    invoice: cleanInv,
    items: cleanItems,
    isNew: true,
    authUid: 'uid-admin',
    emailVerified: true,
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
    convertQuoteId: 'quote-legacy',
    quoteDoc: { entityId: 'arena-business-center', status: 'Accepté' },
  });
  assert.equal(legacyQuoteDiag.failingPath, 'quotes/quote-legacy');
  assert.equal(legacyQuoteDiag.failingOperation, 'update');
  assert.match(legacyQuoteDiag.reasons[0] ?? '', /sans champ id interne/i);

  const salesApprovalDiag = diagnoseInvoiceWritePayloadsForRules({
    invoice: { ...cleanInv, createdByUid: 'uid-sales', approvalStatus: 'approved' },
    items: cleanItems,
    isNew: true,
    authUid: 'uid-sales',
    emailVerified: true,
    userDoc: { role: 'sales', active: true, entityIds: ['arena-business-center'] },
  });
  assert.equal(salesApprovalDiag.failingPath, 'invoices/inv-1');
  assert.match(salesApprovalDiag.reasons[0] ?? '', /pending_approval/i);

  const quoteReadDiag = diagnoseInvoiceWritePayloadsForRules({
    invoice: cleanInv,
    items: cleanItems,
    isNew: true,
    authUid: 'uid-admin',
    emailVerified: true,
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
    convertQuoteId: 'quote-err',
    quoteReadError: 'Missing or insufficient permissions.',
  });
  assert.equal(quoteReadDiag.failingPath, 'quotes/quote-err');
  assert.equal(quoteReadDiag.failingOperation, 'update');
  assert.match(quoteReadDiag.reasons[0] ?? '', /refusée/i);

  const okDiag = diagnoseInvoiceWritePayloadsForRules({
    invoice: cleanInv,
    items: cleanItems,
    isNew: true,
    authUid: 'uid-admin',
    emailVerified: true,
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
    convertQuoteId: 'quote-ok',
    quoteDoc: { id: 'quote-ok', entityId: 'arena-business-center', status: 'Accepté' },
  });
  assert.equal(okDiag.reasons.length, 0);

  const extraKeyDiag = diagnoseInvoiceWritePayloadsForRules({
    invoice: { ...cleanInv, unexpectedKey: true },
    items: cleanItems,
    isNew: true,
    authUid: 'uid-admin',
    emailVerified: true,
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
  });
  assert.equal(extraKeyDiag.failingPath, 'invoices/inv-1');
  assert.match(extraKeyDiag.reasons[0] ?? '', /non autorisé/i);

  const fullQuoteIssues = diagnoseQuoteDocForFullQuoteRule({
    id: 'quote-legacy',
    entityId: 'arena-business-center',
    status: 'Accepté',
    quoteNumber: 'x',
    subtotal: -5,
  });
  assert.ok(fullQuoteIssues.some((msg) => msg.includes('createdByUid')));
  assert.ok(fullQuoteIssues.some((msg) => msg.includes('quoteNumber')));
  assert.ok(fullQuoteIssues.some((msg) => msg.includes('subtotal')));

  const fp = buildInvoiceWriteDiagnosticFingerprint({
    invoice: cleanInv,
    items: cleanItems,
    authUid: 'uid-admin',
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
    quoteDoc: { id: 'quote-ok', entityId: 'arena-business-center', status: 'Accepté' },
    quoteProbeResult: 'ok',
    stepTrace: 'invCreate=ok,item[0]Create=refusé(permission-denied)',
  });
  assert.match(fp, /rôle=super_admin/);
  assert.match(fp, /uidMatch=true/);
  assert.match(fp, /clésLigne0=\[/);
  assert.match(fp, /testDevisUpdate=ok/);
  assert.match(fp, /trace=invCreate=ok/);
});

test('Only active super_admin users are authorized to edit payments', () => {
  assert.equal(canEditPayments({ role: 'super_admin', active: true }), true);
  assert.equal(canEditPayments({ role: 'super_admin', active: false }), false);
  for (const role of ['entity_admin', 'manager', 'sales', 'reader'] as const) {
    assert.equal(canEditPayments({ role, active: true }), false);
  }
  assert.equal(canEditPayments(null), false);
  assert.equal(canEditPayments(undefined), false);
});

test('validatePaymentMutationInput enforces amount, date, method, and blueprint length limits', () => {
  assert.equal(
    validatePaymentMutationInput({
      amount: 250000,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
      reference: 'VIR-2026-001',
      notes: 'Règlement vérifié',
    }),
    null
  );

  assert.ok(
    validatePaymentMutationInput({
      amount: 0,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: -500,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: Number.NaN,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: 1000,
      paymentDate: '   ',
      paymentMethod: 'Virement',
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: 1000,
      paymentDate: '2026-12-20',
      paymentMethod: 'Crypto',
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: 1000,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
      reference: 'R'.repeat(121),
    })
  );
  assert.ok(
    validatePaymentMutationInput({
      amount: 1000,
      paymentDate: '2026-12-20',
      paymentMethod: 'Virement',
      notes: 'N'.repeat(1001),
    })
  );
});

test('Editing a payment recalculates invoice paidAmount, remainingAmount, and status', () => {
  const paidInvoice: Invoice = {
    id: 'inv-edit-pay',
    entityId: 'arena-business-center',
    contactId: 'ct-1',
    companyId: 'comp-1',
    invoiceNumber: 'FAC-ABC-2026-0099',
    status: 'Payée',
    issueDate: '2026-11-01',
    dueDate: '2026-12-30',
    currency: 'MGA',
    subtotal: 1000000,
    vatAmount: 0,
    total: 1000000,
    paidAmount: 1000000,
    remainingAmount: 0,
    legalMentions: '',
    notes: '',
    createdByUid: 'u1',
    createdAt: '2026-11-01T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  };

  const editedToPartial: Payment[] = [
    {
      id: 'pay-edit-1',
      invoiceId: 'inv-edit-pay',
      entityId: 'arena-business-center',
      amount: 600000,
      paymentDate: '2026-11-10',
      paymentMethod: 'Mobile Money',
      reference: 'MM-123',
      recordedByUid: 'u1',
      notes: 'Montant corrigé',
      createdAt: '2026-11-10T10:00:00Z',
    },
  ];
  const partialInv = recalculateInvoiceWithPayments(paidInvoice, editedToPartial, '2026-12-20');
  assert.equal(partialInv.paidAmount, 600000);
  assert.equal(partialInv.remainingAmount, 400000);
  assert.equal(partialInv.status, 'Payée partiellement');

  const editedBackToFull: Payment[] = [
    {
      ...editedToPartial[0],
      amount: 1000000,
    },
  ];
  const fullInv = recalculateInvoiceWithPayments(partialInv, editedBackToFull, '2026-12-20');
  assert.equal(fullInv.paidAmount, 1000000);
  assert.equal(fullInv.remainingAmount, 0);
  assert.equal(fullInv.status, 'Payée');
});

test('compareDocumentNumbersDesc sorts invoices and quotes strictly descending by number', () => {
  const sample = [
    'FAC-ABC-2026-0012',
    'FAC-ABC-2026-0005',
    'FAC-ABC-2026-0006',
    'FAC-ABC-2026-0008',
    'FAC-ABC-2026-0009',
    'FAC-ABC-2026-0010',
    'FAC-ABC-2026-0011',
  ];
  assert.deepEqual([...sample].sort(compareDocumentNumbersDesc), [
    'FAC-ABC-2026-0012',
    'FAC-ABC-2026-0011',
    'FAC-ABC-2026-0010',
    'FAC-ABC-2026-0009',
    'FAC-ABC-2026-0008',
    'FAC-ABC-2026-0006',
    'FAC-ABC-2026-0005',
  ]);

  const mixed = [
    'DEV-ABC-2026-999',
    'DEV-ABC-2026-1000',
    'DEV-ABC-2027-0001',
    'DEV-ABC-2026-0002',
  ];
  assert.deepEqual([...mixed].sort(compareDocumentNumbersDesc), [
    'DEV-ABC-2027-0001',
    'DEV-ABC-2026-1000',
    'DEV-ABC-2026-999',
    'DEV-ABC-2026-0002',
  ]);

  assert.ok(
    compareDocumentNumbersDesc(
      'FAC-ABC-2026-0001',
      'FAC-ABC-2026-0001',
      '2026-12-01',
      '2026-12-10'
    ) > 0
  );
});


