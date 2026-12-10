import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatInvoiceAmountInWords,
  numberToFrenchWords,
} from './numberToWordsFr';
import { getEntityInvoiceTheme } from './branding';
import {
  canEditInvoiceRecord,
  canSendInvoiceToClient,
  canValidateInvoices,
  computeEuroConversion,
  extractMaxSequenceForPrefix,
  formatFiscalPairLines,
  formatNif,
  formatRcsDisplay,
  formatRcsInput,
  formatStat,
  getDocumentClientFiscalDisplayLines,
  getEffectiveInvoiceApprovalStatus,
  getInvoiceRubberStampSpec,
  getInvoiceRubberStampSubLabel,
  getLatestPaymentDateForInvoice,
  isInvoiceApproved,
  isNotificationUnreadByUser,
  isNotificationVisibleToUser,
  requiresSuperAdminValidation,
} from './billingLogic';

test('numberToFrenchWords converts standard and edge French numbers accurately', () => {
  assert.equal(numberToFrenchWords(0), 'ZÉRO');
  assert.equal(numberToFrenchWords(1), 'UN');
  assert.equal(numberToFrenchWords(71), 'SOIXANTE ET ONZE');
  assert.equal(numberToFrenchWords(80), 'QUATRE-VINGTS');
  assert.equal(numberToFrenchWords(91), 'QUATRE-VINGT-ONZE');
  assert.equal(numberToFrenchWords(1000), 'MILLE');
  assert.equal(numberToFrenchWords(1000000), 'UN MILLION');
  assert.equal(
    numberToFrenchWords(4610000),
    'QUATRE MILLIONS SIX CENT DIX MILLE'
  );
});

test('formatInvoiceAmountInWords formats MGA and EUR totals in French words', () => {
  assert.equal(
    formatInvoiceAmountInWords(4610000, 'MGA'),
    'QUATRE MILLIONS SIX CENT DIX MILLE ARIARY'
  );
  assert.equal(
    formatInvoiceAmountInWords(1007.43, 'EUR'),
    'MILLE SEPT EURO QUARANTE-TROIS'
  );
  assert.equal(
    formatInvoiceAmountInWords(705.2, 'EUR'),
    'SEPT CENT CINQ EURO VINGT'
  );
});

test('computeEuroConversion calculates bank buying rate Euro equivalent cleanly', () => {
  const res = computeEuroConversion(4610000, 4576);
  assert.ok(res !== null);
  assert.equal(res.euroAmount, 1007.43);
  assert.equal(res.exchangeRate, 4576);
  assert.ok(res.formattedEuro.includes('€'));

  assert.equal(computeEuroConversion(4610000, 0), null);
  assert.equal(computeEuroConversion(4610000, -10), null);
  assert.equal(computeEuroConversion(4610000, undefined), null);
});

test('getEntityInvoiceTheme returns distinct Charte Graphique colors for all 4 entities', () => {
  const abc = getEntityInvoiceTheme('arena-business-center');
  const imp = getEntityInvoiceTheme('improveo');
  const asc = getEntityInvoiceTheme('arena-studio-comm');
  const ma = getEntityInvoiceTheme('maison-artisanat');

  assert.equal(abc.primaryHex, '#001387');
  assert.equal(abc.secondaryHex, '#FF0E3B');
  assert.equal(abc.tableHeaderHex, '#001387');
  assert.equal(abc.softTintHex, '#E6E9F8');

  assert.equal(imp.primaryHex, '#0B4EA2');
  assert.equal(imp.tableHeaderHex, '#0B4EA2');

  assert.equal(asc.primaryHex, '#0E3370');
  assert.equal(asc.secondaryHex, '#3E8199');
  assert.equal(asc.tableHeaderHex, '#3E8199');

  assert.equal(ma.primaryHex, '#5C261D');
  assert.equal(ma.secondaryHex, '#C9A125');

  const custom = getEntityInvoiceTheme('nouvelle-entite', '#336699');
  assert.equal(custom.primaryHex, '#336699');
  assert.equal(custom.tableHeaderHex, '#336699');
});

test('Commercial -> Super Admin invoice validation permissions and send gating', () => {
  assert.equal(requiresSuperAdminValidation({ role: 'sales' }), true);
  assert.equal(requiresSuperAdminValidation({ role: 'super_admin' }), false);
  assert.equal(requiresSuperAdminValidation({ role: 'manager' }), false);

  assert.equal(canValidateInvoices({ role: 'super_admin', active: true }), true);
  assert.equal(canValidateInvoices({ role: 'super_admin', active: false }), false);
  assert.equal(canValidateInvoices({ role: 'sales', active: true }), false);
  assert.equal(canValidateInvoices({ role: 'entity_admin', active: true }), false);

  assert.equal(
    getEffectiveInvoiceApprovalStatus({ approvalStatus: undefined }),
    'approved'
  );
  assert.equal(
    isInvoiceApproved({ approvalStatus: 'pending_approval' }),
    false
  );
  assert.equal(
    canSendInvoiceToClient({ approvalStatus: 'pending_approval', status: 'Brouillon' }),
    false
  );
  assert.equal(
    canSendInvoiceToClient({ approvalStatus: 'rejected', status: 'Brouillon' }),
    false
  );
  assert.equal(
    canSendInvoiceToClient({ approvalStatus: 'approved', status: 'Émise' }),
    true
  );
  assert.equal(
    canSendInvoiceToClient({ approvalStatus: 'approved', status: 'Annulée' }),
    false
  );

  const salesStudio = {
    uid: 'u-sales-1',
    role: 'sales' as const,
    active: true,
    entityIds: ['arena-studio-comm'],
  };
  const superAdmin = {
    uid: 'u-admin',
    role: 'super_admin' as const,
    active: true,
    entityIds: [],
  };
  assert.equal(
    canEditInvoiceRecord(salesStudio, {
      entityId: 'arena-studio-comm',
      createdByUid: 'u-sales-1',
      approvalStatus: 'pending_approval',
    }),
    true
  );
  assert.equal(
    canEditInvoiceRecord(salesStudio, {
      entityId: 'arena-business-center',
      createdByUid: 'u-sales-1',
      approvalStatus: 'pending_approval',
    }),
    false
  );
  assert.equal(
    canEditInvoiceRecord(superAdmin, {
      entityId: 'arena-studio-comm',
      createdByUid: 'u-sales-1',
      approvalStatus: 'pending_approval',
    }),
    true
  );
});

test('Notification visibility and unread tracking across roles and entities', () => {
  const superAdmin = {
    uid: 'sa-1',
    role: 'super_admin' as const,
    active: true,
    entityIds: [],
  };
  const salesStudio = {
    uid: 'sales-studio',
    role: 'sales' as const,
    active: true,
    entityIds: ['arena-studio-comm'],
  };
  const salesAbc = {
    uid: 'sales-abc',
    role: 'sales' as const,
    active: true,
    entityIds: ['arena-business-center'],
  };

  const validationReq = {
    entityId: 'arena-studio-comm',
    recipientRoles: ['super_admin' as const],
    targetUserUid: undefined,
    readByUids: [],
  };
  assert.equal(isNotificationVisibleToUser(validationReq, superAdmin), true);
  assert.equal(isNotificationVisibleToUser(validationReq, salesStudio), false);
  assert.equal(isNotificationUnreadByUser(validationReq, 'sa-1'), true);
  assert.equal(
    isNotificationUnreadByUser({ readByUids: ['sa-1'] }, 'sa-1'),
    false
  );

  const validatedNotif = {
    entityId: 'arena-studio-comm',
    recipientRoles: ['sales' as const, 'entity_admin' as const, 'manager' as const, 'super_admin' as const],
    targetUserUid: 'sales-studio',
    readByUids: ['sa-1'],
  };
  assert.equal(isNotificationVisibleToUser(validatedNotif, salesStudio), true);
  assert.equal(isNotificationVisibleToUser(validatedNotif, superAdmin), true);
  assert.equal(isNotificationVisibleToUser(validatedNotif, salesAbc), false);
});

test('buildArenaA4Pdf embeds Poppins & Montserrat TrueType fonts on A4 for both Invoices and Quotes', async () => {
  const { buildArenaA4Pdf } = await import('./pdfExport');

  const commonCtx = {
    entity: {
      id: 'improveo',
      name: 'Improvéo',
      slug: 'improveo',
      description: 'Conseil & Formation',
      color: '#0B4EA2',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    legal: {
      id: 'leg-imp',
      entityId: 'improveo',
      entityCode: 'IMP',
      legalName: 'IMPROVEO SARL',
      nif: '1234567890',
      stat: '9876543210',
      rcs: '2026B001',
      address: 'Antananarivo 101',
      phone: '+261 00 00 000 00',
      email: 'contact@example.test',
      paymentTerms: 'Paiement par virement sous 15 jours.',
      defaultLegalMentions: 'TVA non applicable',
      bankAccountHolder: 'IMPROVEO SARL',
      bankName: 'BNI Madagascar',
      iban: 'MG460000500001',
      bic: 'BNIMGXXX',
      chequePayableTo: 'IMPROVEO SARL',
      mvolaNumber: '034 11 222 33 (IMPROVEO)',
      orangeMoneyNumber: '032 44 555 66 (IMPROVEO)',
      updatedAt: '2026-01-01',
    },
    company: {
      id: 'comp-1',
      legalName: 'CLIENT TEST SARL',
      tradeName: 'Client Test',
      legalStatus: 'SARL',
      nif: '111222333',
      stat: '444555666',
      rcs: '2025B999',
      address: 'Analakely',
      city: 'Antananarivo',
      country: 'Madagascar',
      phone: '+261 34 00 000 00',
      whatsapp: '',
      email: 'client@example.mg',
      website: '',
      primaryContactId: 'ct-1',
      tags: [],
      notes: '',
      isVip: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  };

  const quotePdf = await buildArenaA4Pdf(
    {
      kind: 'quote',
      documentNumber: 'DEV-IMP-2026-0001',
      entityId: 'improveo',
      issueDate: '2026-11-19',
      secondaryDate: '2026-12-19',
      currency: 'MGA',
      subtotal: 4610000,
      total: 4610000,
      showEuroConversion: true,
      euroExchangeRate: 4576,
      euroBankName: 'BNI Madagascar',
      euroRateDate: '2026-11-19',
      items: [
        {
          label: 'Audit & Conseil Stratégique',
          description: 'Accompagnement complet',
          quantity: 1,
          unitPrice: 4610000,
          lineTotal: 4610000,
        },
      ],
    },
    commonCtx
  );

  assert.equal(quotePdf.fontsEmbedded, true);
  assert.equal(Math.round(quotePdf.doc.internal.pageSize.getWidth()), 210);
  assert.equal(Math.round(quotePdf.doc.internal.pageSize.getHeight()), 297);
  const quotePdfText = Buffer.from(quotePdf.doc.output('arraybuffer')).toString('latin1');
  assert.match(quotePdfText, /\/BaseFont\s+\/Poppins/);
  assert.match(quotePdfText, /\/BaseFont\s+\/Montserrat/);

  const invoicePdf = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: 'FAC-IMP-2026-0001',
      entityId: 'improveo',
      issueDate: '2026-11-19',
      secondaryDate: '2026-12-19',
      currency: 'MGA',
      subtotal: 4610000,
      total: 4610000,
      items: [
        {
          label: 'Audit & Conseil Stratégique',
          quantity: 1,
          unitPrice: 4610000,
          lineTotal: 4610000,
        },
      ],
    },
    commonCtx
  );

  assert.equal(invoicePdf.fontsEmbedded, true);
  assert.equal(Math.round(invoicePdf.doc.internal.pageSize.getWidth()), 210);
  assert.equal(Math.round(invoicePdf.doc.internal.pageSize.getHeight()), 297);
  const invoicePdfText = Buffer.from(invoicePdf.doc.output('arraybuffer')).toString('latin1');
  assert.match(invoicePdfText, /\/BaseFont\s+\/Poppins/);
  assert.match(invoicePdfText, /\/BaseFont\s+\/Montserrat/);

  const depositPdf = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: 'FAC-IMP-2026-0002',
      entityId: 'improveo',
      issueDate: '2026-11-19',
      secondaryDate: '2026-12-19',
      currency: 'MGA',
      subtotal: 10000000,
      total: 3000000,
      invoiceType: 'deposit',
      depositPercentage: 30,
      items: [
        {
          label: 'Audit & Conseil Stratégique',
          quantity: 1,
          unitPrice: 10000000,
          lineTotal: 10000000,
        },
      ],
    },
    commonCtx
  );
  assert.equal(depositPdf.fontsEmbedded, true);

  const balancePdf = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: 'FAC-IMP-2026-0003',
      entityId: 'improveo',
      issueDate: '2026-11-25',
      secondaryDate: '2026-12-25',
      currency: 'MGA',
      subtotal: 10000000,
      total: 7000000,
      invoiceType: 'balance',
      depositPercentage: 30,
      deductedDepositAmount: 3000000,
      items: [
        {
          label: 'Audit & Conseil Stratégique',
          quantity: 1,
          unitPrice: 10000000,
          lineTotal: 10000000,
        },
      ],
    },
    commonCtx
  );
  assert.equal(balancePdf.fontsEmbedded, true);

  const partialAddressPdf = await buildArenaA4Pdf(
    {
      kind: 'quote',
      documentNumber: 'DEV-IMP-2026-0099',
      entityId: 'improveo',
      issueDate: '2026-11-25',
      secondaryDate: '2026-12-25',
      currency: 'MGA',
      subtotal: 1200000,
      total: 1200000,
      items: [
        {
          label: 'Diagnostic RH',
          quantity: 1,
          unitPrice: 1200000,
          lineTotal: 1200000,
        },
      ],
    },
    {
      ...commonCtx,
      company: {
        ...commonCtx.company,
        address: 'Lot III V 19 A Anosizato Est I',
        city: '',
        country: 'Madagascar',
      },
    }
  );
  assert.equal(partialAddressPdf.fontsEmbedded, true);
  assert.equal(partialAddressPdf.doc.getNumberOfPages(), 1);
});

test('buildArenaA4Pdf supports multi-page quotes and invoices when items or notes exceed one page', async () => {
  const { buildArenaA4Pdf } = await import('./pdfExport');

  const multiItems = Array.from({ length: 18 }, (_, i) => ({
    label: `Prestation stratégique lot ${i + 1}`,
    description: `- Livrable détaillé étape ${i + 1}.1\n- Validation comité client ${i + 1}.2`,
    quantity: i + 1,
    unitPrice: 250000,
    lineTotal: (i + 1) * 250000,
  }));
  const multiTotal = multiItems.reduce((sum, it) => sum + it.lineTotal, 0);

  const ctx = {
    entity: {
      id: 'arena-business-center',
      name: 'Arena Business Center',
      slug: 'arena-business-center',
      description: 'Domiciliation & Bureaux',
      color: '#19283E',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    legal: {
      id: 'leg-abc',
      entityId: 'arena-business-center',
      entityCode: 'ABC',
      legalName: 'ARENA BUSINESS CENTER SARL',
      nif: '1234567890',
      stat: '9876543210',
      rcs: '2026B001',
      address: 'Antananarivo 101',
      phone: '+261 34 00 000 00',
      email: 'contact@abc.test',
      paymentTerms: 'Paiement à réception.\nPénalités de retard applicables.',
      defaultLegalMentions: 'TVA non applicable',
      bankAccountHolder: 'ARENA BUSINESS CENTER SARL',
      bankName: 'BNI Madagascar',
      iban: 'MG460000500001',
      bic: 'BNIMGXXX',
      updatedAt: '2026-01-01',
    },
  };

  const multiQuote = await buildArenaA4Pdf(
    {
      kind: 'quote',
      documentNumber: 'DEV-ABC-2026-0088',
      entityId: 'arena-business-center',
      issueDate: '2026-12-01',
      secondaryDate: '2026-12-31',
      currency: 'MGA',
      subtotal: multiTotal,
      total: multiTotal,
      items: multiItems,
    },
    ctx
  );

  assert.ok(multiQuote.doc.getNumberOfPages() >= 2, 'Multi-item quote should span >= 2 pages');

  const multiInvoice = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: 'FAC-ABC-2026-0088',
      entityId: 'arena-business-center',
      issueDate: '2026-12-01',
      secondaryDate: '2026-12-31',
      currency: 'MGA',
      subtotal: multiTotal,
      total: multiTotal,
      items: multiItems,
    },
    ctx
  );

  assert.ok(multiInvoice.doc.getNumberOfPages() >= 2, 'Multi-item invoice should span >= 2 pages');

  const longSingleItemInvoice = await buildArenaA4Pdf(
    {
      kind: 'invoice',
      documentNumber: 'FAC-ABC-2026-0089',
      entityId: 'arena-business-center',
      issueDate: '2026-12-01',
      secondaryDate: '2026-12-31',
      currency: 'MGA',
      subtotal: 5000000,
      total: 5000000,
      items: [
        {
          label: 'Programme annuel complet de transformation',
          description: Array.from(
            { length: 75 },
            (_, idx) => `- Module de formation & coaching n°${idx + 1}`
          ).join('\n'),
          quantity: 1,
          unitPrice: 5000000,
          lineTotal: 5000000,
        },
      ],
    },
    ctx
  );

  assert.ok(
    longSingleItemInvoice.doc.getNumberOfPages() >= 2,
    'Extra-long single item invoice should span >= 2 pages'
  );
});

test('buildArenaA4Pdf renders quotes and invoices containing Offre early bird discount lines cleanly', async () => {
  const { buildArenaA4Pdf } = await import('./pdfExport');

  const ctx = {
    entity: {
      id: 'arena-business-center',
      name: 'Arena Business Center',
      slug: 'arena-business-center',
      description: 'Domiciliation & Bureaux',
      color: '#19283E',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    legal: {
      id: 'leg-abc',
      entityId: 'arena-business-center',
      entityCode: 'ABC',
      legalName: 'ARENA BUSINESS CENTER SARL',
      nif: '1234567890',
      stat: '9876543210',
      rcs: '2026B001',
      address: 'Antananarivo 101',
      phone: '+261 34 00 000 00',
      email: 'contact@abc.test',
      paymentTerms: 'Paiement à réception.',
      defaultLegalMentions: 'TVA non applicable',
      bankAccountHolder: 'ARENA BUSINESS CENTER SARL',
      bankName: 'BNI Madagascar',
      iban: 'MG460000500001',
      bic: 'BNIMGXXX',
      updatedAt: '2026-01-01',
    },
  };

  const discountQuotePdf = await buildArenaA4Pdf(
    {
      kind: 'quote',
      documentNumber: 'DEV-ABC-2026-0095',
      entityId: 'arena-business-center',
      issueDate: '2026-12-04',
      secondaryDate: '2027-01-04',
      currency: 'MGA',
      subtotal: 900000,
      total: 900000,
      items: [
        {
          label: 'Domiciliation commerciale annuelle',
          quantity: 1,
          unitPrice: 1000000,
          lineTotal: 1000000,
        },
        {
          label: 'Offre early bird',
          description: 'Souscription avant le 31/12',
          lineType: 'discount',
          discountPercentage: 10,
          quantity: 1,
          unitPrice: 100000,
          lineTotal: 100000,
        },
      ],
    },
    ctx
  );

  assert.equal(discountQuotePdf.fontsEmbedded, true);
  assert.equal(discountQuotePdf.doc.getNumberOfPages(), 1);
  const outBuf = Buffer.from(discountQuotePdf.doc.output('arraybuffer'));
  assert.ok(outBuf.byteLength > 5000);
  assert.ok(outBuf.byteLength < 250_000, `Expected compact PDF < 250KB, got ${outBuf.byteLength}`);
  assert.match(outBuf.toString('latin1'), /\/Filter\s*\/FlateDecode/);
});

test('getInvoiceRubberStampSpec maps Payée to blue PAYÉ and En retard to red EN RETARD on invoices only', () => {
  const paid = getInvoiceRubberStampSpec('invoice', 'Payée');
  assert.deepEqual(paid, {
    variant: 'paid',
    label: 'PAYÉ',
    hex: '#1D4ED8',
    rgb: [29, 78, 216],
  });

  const overdue = getInvoiceRubberStampSpec('invoice', 'En retard');
  assert.deepEqual(overdue, {
    variant: 'overdue',
    label: 'EN RETARD',
    hex: '#DC2626',
    rgb: [220, 38, 38],
  });

  assert.equal(getInvoiceRubberStampSpec('invoice', 'Émise'), null);
  assert.equal(getInvoiceRubberStampSpec('invoice', 'Payée partiellement'), null);
  assert.equal(getInvoiceRubberStampSpec('invoice', 'Brouillon'), null);
  assert.equal(getInvoiceRubberStampSpec('invoice', 'Annulée'), null);
  assert.equal(getInvoiceRubberStampSpec('quote', 'Payée'), null);
  assert.equal(getInvoiceRubberStampSpec('quote', 'En retard'), null);
});

test('extractMaxSequenceForPrefix finds highest existing sequence for Firebase counter safety', () => {
  const seq = extractMaxSequenceForPrefix(
    ['FAC-MA-2026-0001', 'FAC-MA-2026-0004', 'FAC-ABC-2026-0012', 'FAC-MA-2025-0099'],
    'FAC',
    'MA',
    2026
  );
  assert.equal(seq, 4);
  assert.equal(extractMaxSequenceForPrefix([], 'FAC', 'MA', 2026), 0);
});

test('buildArenaA4Pdf draws PAYÉ and EN RETARD rubber stamps cleanly without inflating PDF size', async () => {
  const { buildArenaA4Pdf } = await import('./pdfExport');
  const ctx = {
    entity: {
      id: 'arena-business-center',
      name: 'Arena Business Center',
      slug: 'arena-business-center',
      description: 'Domiciliation & Bureaux',
      color: '#19283E',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    legal: {
      id: 'leg-abc',
      entityId: 'arena-business-center',
      entityCode: 'ABC',
      legalName: 'ARENA BUSINESS CENTER SARL',
      nif: '1234567890',
      stat: '9876543210',
      rcs: '2026B001',
      address: 'Antananarivo 101',
      phone: '+261 34 00 000 00',
      email: 'contact@abc.test',
      paymentTerms: 'Paiement à réception.',
      defaultLegalMentions: 'TVA non applicable',
      bankAccountHolder: 'ARENA BUSINESS CENTER SARL',
      bankName: 'BNI Madagascar',
      iban: 'MG460000500001',
      bic: 'BNIMGXXX',
      updatedAt: '2026-01-01',
    },
  };

  for (const status of ['Payée', 'En retard'] as const) {
    const pdfRes = await buildArenaA4Pdf(
      {
        kind: 'invoice',
        documentNumber: status === 'Payée' ? 'FAC-ABC-2026-0101' : 'FAC-ABC-2026-0102',
        entityId: 'arena-business-center',
        issueDate: '2026-11-01',
        secondaryDate: '2026-11-15',
        currency: 'MGA',
        subtotal: 1500000,
        total: 1500000,
        invoiceStatus: status,
        items: [
          {
            label: 'Domiciliation annuelle',
            quantity: 1,
            unitPrice: 1500000,
            lineTotal: 1500000,
          },
        ],
      },
      ctx
    );
    const outBuf = Buffer.from(pdfRes.doc.output('arraybuffer'));
    assert.ok(outBuf.byteLength > 5000);
    assert.ok(outBuf.byteLength < 250_000, `Expected compact PDF < 250KB, got ${outBuf.byteLength}`);
  }
});

test('PDF rubber stamp centers PAYÉ and EN RETARD along the 11-degree stamp axis with Poppins ExtraBold and tracking', async () => {
  const { buildArenaA4Pdf } = await import('./pdfExport');
  const ctx = {
    entity: {
      id: 'arena-business-center',
      name: 'Arena Business Center',
      slug: 'arena-business-center',
      description: 'Domiciliation & Bureaux',
      color: '#001387',
      active: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    legal: {
      id: 'leg-abc',
      entityId: 'arena-business-center',
      entityCode: 'ABC',
      legalName: 'ARENA BUSINESS CENTER SARL',
      nif: '1234567890',
      stat: '9876543210',
      rcs: '2026B001',
      address: 'Antananarivo 101',
      phone: '+261 34 00 000 00',
      email: 'contact@abc.test',
      paymentTerms: 'Paiement à réception.',
      defaultLegalMentions: 'TVA non applicable',
      bankAccountHolder: 'ARENA BUSINESS CENTER SARL',
      bankName: 'BNI Madagascar',
      iban: 'MG460000500001',
      bic: 'BNIMGXXX',
      updatedAt: '2026-01-01',
    },
  };

  for (const [status, expectedFs] of [
    ['Payée', 20],
    ['En retard', 15],
  ] as const) {
    const res = await buildArenaA4Pdf(
      {
        kind: 'invoice',
        documentNumber: status === 'Payée' ? 'FAC-ABC-2026-0201' : 'FAC-ABC-2026-0202',
        entityId: 'arena-business-center',
        issueDate: '2026-11-01',
        secondaryDate: '2026-11-15',
        currency: 'MGA',
        subtotal: 1000000,
        total: 1000000,
        invoiceStatus: status,
        items: [{ label: 'Prestation', quantity: 1, unitPrice: 1000000, lineTotal: 1000000 }],
      },
      ctx
    );
    // Inspect uncompressed PDF page stream via jsPDF internal pages array
    const internalPages = res.doc.internal.pages as unknown as Record<number, string[]>;
    const pageContent = internalPages[1].join('\n');
    const regex = new RegExp(
      `(${expectedFs}) Tf[\\s\\S]*?([0-9.]+) Tc\\s*0\\.9816[0-9]* 0\\.1908[0-9]* -0\\.1908[0-9]* 0\\.9816[0-9]* ([0-9.]+) ([0-9.]+) Tm`
    );
    const match = pageContent.match(regex);
    assert.ok(match, `Expected rotated stamp Tm block for ${status}`);
    const tcPt = Number(match[2]);
    const txPt = Number(match[3]);
    const tyPt = Number(match[4]);
    assert.ok(tcPt > 1.0, `Expected positive tracking Tc for ${status}, got ${tcPt}`);

    // Stamp frame center is (166mm, 49.5mm) => PDF (470.55pt, 701.57pt).
    // Because the text origin starts at lx = -totalW/2 and ly = +capH/2 along the 11-deg frame,
    // tyPt MUST be strictly BELOW 701.57pt (lower in PDF Y, so the rotated baseline rises symmetrically through cy).
    const cyPt = (297 - 49.5) * (72 / 25.4);
    assert.ok(
      tyPt < cyPt - 2.0,
      `Expected stamp baseline origin ty (${tyPt.toFixed(2)}) symmetrically below center (${cyPt.toFixed(2)}) for ${status}`
    );
    assert.ok(txPt < 450, `Expected rotated left baseline tx (${txPt.toFixed(2)})`);
  }
});

test('formatNif, formatStat, formatRcsInput, and formatRcsDisplay normalize glued pasted fiscal numbers', () => {
  assert.equal(formatNif('4001829301'), '4001 829 301');
  assert.equal(formatNif('  4001-829-301 '), '4001 829 301');
  assert.equal(formatNif(''), '');

  // 16-digit STAT: XXXXX XX XXX X XXXXX
  assert.equal(formatStat('4521011202010452'), '45210 11 202 0 10452');
  // 17-digit STAT: XXXXX XX XXXX X XXXXX
  assert.equal(formatStat('45210112020010452'), '45210 11 2020 0 10452');
  assert.equal(formatStat('45210 11 2020 0 10452'), '45210 11 2020 0 10452');

  // RCS glued input & pasted prefixes
  assert.equal(formatRcsInput('2020b01045'), '2020 B 01045');
  assert.equal(formatRcsInput('RCS: 2020B01045'), '2020 B 01045');
  assert.equal(formatRcsInput('2020 ', { preserveTrailingSpace: true }), '2020 ');
  assert.equal(formatRcsDisplay('RCS Antananarivo 2020B01045'), 'Antananarivo 2020 B 01045');
  assert.equal(formatRcsDisplay('2020b01045'), '2020 B 01045');

  assert.deepEqual(
    formatFiscalPairLines({
      nif: '4001829301',
      stat: '4521011202010452',
      rcs: '2020b01045',
    }),
    ['NIF: 4001 829 301 | STAT: 45210 11 202 0 10452', 'RCS: 2020 B 01045']
  );

  assert.deepEqual(
    getDocumentClientFiscalDisplayLines(
      {
        legalName: 'Client SARL',
        nif: '5002938471',
        stat: '8559022201920194',
        rcs: '2019B02019',
      },
      null
    ),
    ['NIF: 5002 938 471 | STAT: 85590 22 201 9 20194', 'RCS: 2019 B 02019']
  );

  assert.deepEqual(
    getDocumentClientFiscalDisplayLines(null, { cin: '101 251 004 812' }),
    ['CIN: 101 251 004 812']
  );
});

test('getInvoiceRubberStampSubLabel formats payment date and overdue duration accurately', () => {
  const latest = getLatestPaymentDateForInvoice('inv-1', [
    { invoiceId: 'inv-1', paymentDate: '2026-11-02', createdAt: '2026-11-02T09:00:00Z' },
    { invoiceId: 'inv-1', paymentDate: '2026-11-05', createdAt: '2026-11-05T14:00:00Z' },
    { invoiceId: 'inv-2', paymentDate: '2026-12-01', createdAt: '2026-12-01T10:00:00Z' },
  ]);
  assert.equal(latest, '2026-11-05');

  assert.equal(
    getInvoiceRubberStampSubLabel({
      kind: 'invoice',
      invoiceStatus: 'Payée',
      paymentDate: latest,
      dueDate: '2026-11-15',
    }),
    'LE 05/11/2026'
  );
  assert.equal(
    getInvoiceRubberStampSubLabel({
      kind: 'invoice',
      invoiceStatus: 'Payée',
      paymentDate: undefined,
      dueDate: '2026-11-15',
    }),
    null
  );
  assert.equal(
    getInvoiceRubberStampSubLabel({
      kind: 'invoice',
      invoiceStatus: 'En retard',
      dueDate: '2026-11-15',
      referenceDateIso: '2026-11-16T08:00:00Z',
    }),
    'RETARD : 1 JOUR'
  );
  assert.equal(
    getInvoiceRubberStampSubLabel({
      kind: 'invoice',
      invoiceStatus: 'En retard',
      dueDate: '2026-11-15',
      referenceDateIso: '2026-11-20T08:00:00Z',
    }),
    'RETARD : 5 JOURS'
  );
  assert.equal(
    getInvoiceRubberStampSubLabel({
      kind: 'quote',
      invoiceStatus: 'Payée',
      paymentDate: '2026-11-05',
    }),
    null
  );
});

test('buildArenaA4Pdf renders 2-line formatted fiscal lines and Courier tampon dateur sub-label under rubber stamps', async () => {
  const { jsPDF } = await import('jspdf');
  const { buildArenaA4Pdf } = await import('./pdfExport');
  const drawnTexts: string[] = [];
  const apiEvents = (jsPDF as unknown as {
    API: { events: Array<[string, (...args: unknown[]) => void]> };
  }).API.events;
  const hook: [string, (...args: unknown[]) => void] = [
    'initialized',
    function onInit(this: InstanceType<typeof jsPDF>) {
      const origText = this.text.bind(this);
      this.text = function patchedText(
        text: string | string[],
        x: number,
        y: number,
        options?: Parameters<typeof origText>[3],
        transform?: Parameters<typeof origText>[4]
      ) {
        if (Array.isArray(text)) {
          drawnTexts.push(...text.map(String));
        } else if (typeof text === 'string') {
          drawnTexts.push(text);
        }
        return origText(text, x, y, options, transform);
      } as typeof origText;
    },
  ];
  apiEvents.push(hook);

  try {
    const ctx = {
      entity: {
        id: 'arena-business-center',
        name: 'Arena Business Center',
        slug: 'arena-business-center',
        description: 'Domiciliation & Bureaux',
        color: '#001387',
        active: true,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      legal: {
        id: 'leg-abc',
        entityId: 'arena-business-center',
        entityCode: 'ABC',
        legalName: 'ARENA BUSINESS CENTER SARL',
        nif: '4001829301',
        stat: '4521011202010452',
        rcs: '2020B01045',
        address: 'Antananarivo 101',
        phone: '+261 34 00 000 00',
        email: 'contact@abc.test',
        paymentTerms: 'Paiement à réception.',
        defaultLegalMentions: 'TVA non applicable',
        bankAccountHolder: 'ARENA BUSINESS CENTER SARL',
        bankName: 'BNI Madagascar',
        iban: 'MG460000500001',
        bic: 'BNIMGXXX',
        updatedAt: '2026-01-01',
      },
      company: {
        id: 'comp-client',
        legalName: 'Client Test',
        tradeName: 'Client Test',
        legalStatus: 'SARL',
        nif: '5002938471',
        stat: '8559022201920194',
        rcs: '2019B02019',
        address: 'Rue Test',
        city: 'Antananarivo',
        country: 'Madagascar',
        phone: '0340000000',
        whatsapp: '',
        email: 'client@test.mg',
        website: '',
        primaryContactId: '',
        tags: [],
        notes: '',
        isVip: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    };

    const paidRes = await buildArenaA4Pdf(
      {
        kind: 'invoice',
        documentNumber: 'FAC-ABC-2026-0301',
        entityId: 'arena-business-center',
        issueDate: '2026-11-01',
        secondaryDate: '2026-11-15',
        currency: 'MGA',
        subtotal: 1000000,
        total: 1000000,
        invoiceStatus: 'Payée',
        paymentDate: '2026-11-05',
        items: [{ label: 'Prestation', quantity: 1, unitPrice: 1000000, lineTotal: 1000000 }],
      },
      ctx
    );
    const paidContent = (paidRes.doc.internal.pages as unknown as Record<number, string[]>)[1].join('\n');
    assert.ok(paidContent.includes('LE 05/11/2026'), 'Expected payment date sub-label in PDF stream');
    assert.ok(
      drawnTexts.includes('NIF: 4001 829 301 | STAT: 45210 11 202 0 10452'),
      'Expected formatted 2-line sender NIF|STAT in PDF'
    );
    assert.ok(drawnTexts.includes('RCS: 2020 B 01045'), 'Expected formatted sender RCS in PDF');
    assert.ok(
      drawnTexts.includes('NIF: 5002 938 471 | STAT: 85590 22 201 9 20194'),
      'Expected formatted 2-line recipient NIF|STAT in PDF'
    );
    assert.ok(drawnTexts.includes('RCS: 2019 B 02019'), 'Expected formatted recipient RCS in PDF');

    const overdueRes = await buildArenaA4Pdf(
      {
        kind: 'invoice',
        documentNumber: 'FAC-ABC-2026-0302',
        entityId: 'arena-business-center',
        issueDate: '2026-11-01',
        secondaryDate: '2026-11-15',
        currency: 'MGA',
        subtotal: 1000000,
        total: 1000000,
        invoiceStatus: 'En retard',
        referenceDateIso: '2026-11-22T10:00:00Z',
        items: [{ label: 'Prestation', quantity: 1, unitPrice: 1000000, lineTotal: 1000000 }],
      },
      ctx
    );
    const overdueContent = (overdueRes.doc.internal.pages as unknown as Record<number, string[]>)[1].join('\n');
    assert.ok(overdueContent.includes('RETARD : 7 JOURS'), 'Expected overdue duration sub-label in PDF stream');
  } finally {
    const idx = apiEvents.indexOf(hook);
    if (idx !== -1) apiEvents.splice(idx, 1);
  }
});

