import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_FORMALITY_ADMIN_FEES,
  DEFAULT_FORMALITY_DOCUMENTS,
  DEFAULT_FORMALITY_PACKS,
} from '../services/seedData';
import {
  buildClonedItemsForPack,
  computeAdminFeeLineTotal,
  computePackAdminFeesTotal,
  exportFormalitiesToCsv,
  filterDocumentsForClientConditions,
  findMatchingFormalityPack,
  formatPackSummaryForClient,
  parseFormalitiesCsv,
} from './formalitiesLogic';

test('default seed packs compute exact CSV subtotals at 1 000 000 Ar capital', () => {
  const totalsByPack = new Map(
    DEFAULT_FORMALITY_PACKS.map((pack) => {
      const packFees = DEFAULT_FORMALITY_ADMIN_FEES.filter((f) => f.packId === pack.id);
      return [pack.id, computePackAdminFeesTotal(packFees, pack.defaultCapital)];
    })
  );

  assert.equal(totalsByPack.get('form-pack-creation-ei-sans'), 198000);
  assert.equal(totalsByPack.get('form-pack-creation-sarl-sans'), 280000);
  assert.equal(totalsByPack.get('form-pack-creation-ei-avec'), 203000);
  assert.equal(totalsByPack.get('form-pack-creation-sarl-avec'), 285000);
  assert.equal(DEFAULT_FORMALITY_DOCUMENTS.length, 45);
});

test('capital_percentage fees apply percentage and enforce minimum threshold', () => {
  const sarlFees = DEFAULT_FORMALITY_ADMIN_FEES.filter(
    (f) => f.packId === 'form-pack-creation-sarl-avec'
  );
  // At low capital (100 000 Ar): 5% = 5 000 -> min 20 000; 2% = 2 000 -> min 20 000
  const statutFee = sarlFees[0];
  assert.equal(computeAdminFeeLineTotal(statutFee, 100000), 20000);
  // At 10 000 000 Ar capital: 5% = 500 000; 2% = 200 000
  assert.equal(computeAdminFeeLineTotal(statutFee, 10000000), 500000);
  assert.equal(computePackAdminFeesTotal(sarlFees, 10000000), 500000 + 200000 + 150000 + 18000 + 40000 + 5000 + 2000);
});

test('parseFormalitiesCsv parses all 4 packs from attached CSV accurately', () => {
  const csvPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/Base_de_calcul_-_Cr_ation_d_Entreprise_216e649b.csv'
  );
  const csvContent = fs.readFileSync(csvPath, 'utf8');
  const parsed = parseFormalitiesCsv(csvContent);

  assert.equal(parsed.length, 4);

  assert.equal(parsed[0].pack.legalForm, 'EI');
  assert.equal(parsed[0].pack.withDomiciliation, false);
  assert.equal(computePackAdminFeesTotal(parsed[0].fees, 1000000), 198000);
  assert.equal(parsed[0].documents.length, 11);

  // Block 2 CSV header typo ("AVEC" without domiciliation docs) is auto-normalized to false
  assert.equal(parsed[1].pack.legalForm, 'SARL/SARLU');
  assert.equal(parsed[1].pack.withDomiciliation, false);
  assert.equal(computePackAdminFeesTotal(parsed[1].fees, 1000000), 280000);
  assert.equal(parsed[1].documents.length, 13);

  assert.equal(parsed[2].pack.legalForm, 'EI');
  assert.equal(parsed[2].pack.withDomiciliation, true);
  assert.equal(computePackAdminFeesTotal(parsed[2].fees, 1000000), 203000);
  assert.equal(parsed[2].documents.length, 9);

  assert.equal(parsed[3].pack.legalForm, 'SARL/SARLU');
  assert.equal(parsed[3].pack.withDomiciliation, true);
  assert.equal(computePackAdminFeesTotal(parsed[3].fees, 1000000), 285000);
  assert.equal(parsed[3].documents.length, 12);
});

test('client condition filtering and text summary export cleanly', () => {
  const pack = DEFAULT_FORMALITY_PACKS[3];
  const fees = DEFAULT_FORMALITY_ADMIN_FEES.filter((f) => f.packId === pack.id);
  const docs = DEFAULT_FORMALITY_DOCUMENTS.filter((d) => d.packId === pack.id);

  const filtered = filterDocumentsForClientConditions(
    docs,
    new Set(['Nationalité Etrangère'])
  );
  assert.equal(filtered.length, 11);

  const summary = formatPackSummaryForClient({
    pack,
    fees,
    documents: docs,
    capitalAmount: 2000000,
    excludedConditions: new Set(['Nationalité Etrangère']),
  });
  assert.match(summary, /ARENA BUSINESS CENTER/);
  assert.match(summary, /355/); // 5% of 2M = 100k + 2% of 2M = 40k + 150k + 18k + 40k + 5k + 2k = 355 000 Ar
  assert.doesNotMatch(summary, /Visa long séjour/);
});

test('exportFormalitiesToCsv round-trips packs, fees, documents, and custom titles cleanly', () => {
  const customPack = {
    ...DEFAULT_FORMALITY_PACKS[0],
    id: 'form-pack-modif-sarl',
    procedureType: 'Modification' as const,
    legalForm: 'SARL',
    withDomiciliation: true,
    title: 'Modification gérant SARL — Avec domiciliation',
    defaultCapital: 2500000,
    notes: 'Inclut PV AG extraordinaire',
  };
  const customFees = DEFAULT_FORMALITY_ADMIN_FEES.filter(
    (f) => f.packId === DEFAULT_FORMALITY_PACKS[3].id
  ).map((f) => ({ ...f, packId: customPack.id }));
  const customDocs = DEFAULT_FORMALITY_DOCUMENTS.filter(
    (d) => d.packId === DEFAULT_FORMALITY_PACKS[3].id
  ).map((d) => ({ ...d, packId: customPack.id }));

  const csv = exportFormalitiesToCsv(
    [...DEFAULT_FORMALITY_PACKS, customPack],
    [...DEFAULT_FORMALITY_ADMIN_FEES, ...customFees],
    [...DEFAULT_FORMALITY_DOCUMENTS, ...customDocs]
  );

  const reparsed = parseFormalitiesCsv(csv);
  assert.equal(reparsed.length, 5);

  const reparsedCustom = reparsed.find((b) => b.pack.procedureType === 'Modification');
  assert.ok(reparsedCustom);
  assert.equal(reparsedCustom.pack.title, 'Modification gérant SARL — Avec domiciliation');
  assert.equal(reparsedCustom.pack.legalForm, 'SARL');
  assert.equal(reparsedCustom.pack.withDomiciliation, true);
  assert.equal(reparsedCustom.pack.defaultCapital, 2500000);
  assert.equal(reparsedCustom.pack.notes, 'Inclut PV AG extraordinaire');
  assert.equal(reparsedCustom.fees.length, customFees.length);
  assert.equal(reparsedCustom.documents.length, customDocs.length);

  const matched = findMatchingFormalityPack(reparsedCustom.pack, [customPack]);
  assert.equal(matched?.id, customPack.id);
});

test('buildClonedItemsForPack copies fees and documents with sequential orderIndex', () => {
  const sourceFees = DEFAULT_FORMALITY_ADMIN_FEES.filter(
    (f) => f.packId === 'form-pack-creation-ei-avec'
  );
  const sourceDocs = DEFAULT_FORMALITY_DOCUMENTS.filter(
    (d) => d.packId === 'form-pack-creation-ei-avec'
  );

  const cloned = buildClonedItemsForPack({
    sourceFees,
    sourceDocuments: sourceDocs,
    targetPackId: 'form-pack-custom-target',
    targetEntityId: 'arena-business-center',
    startingFeeOrder: 3,
    startingDocOrder: 2,
    idSeed: 'testseed',
  });

  assert.equal(cloned.fees.length, sourceFees.length);
  assert.equal(cloned.documents.length, sourceDocs.length);
  assert.equal(cloned.fees[0].packId, 'form-pack-custom-target');
  assert.equal(cloned.fees[0].orderIndex, 3);
  assert.equal(cloned.documents[0].orderIndex, 2);
});

test('Réglementée packs separate base vs specific fees and base vs agrément documents in summary and CSV', () => {
  const regPack = {
    ...DEFAULT_FORMALITY_PACKS[3],
    id: 'form-pack-reg-test',
    activityType: 'Réglementée' as const,
    legalForm: 'SA/SAU',
    title: 'Création SA/SAU — Avec domiciliation (Activité réglementée)',
  };
  const fees = [
    {
      ...DEFAULT_FORMALITY_ADMIN_FEES[0],
      id: 'reg-fee-1',
      packId: regPack.id,
      category: 'base' as const,
      label: 'Immatriculation RCS',
      calculationMode: 'fixed' as const,
      unitRate: 18000,
      amount: 18000,
      orderIndex: 0,
    },
    {
      ...DEFAULT_FORMALITY_ADMIN_FEES[0],
      id: 'reg-fee-2',
      packId: regPack.id,
      category: 'specific' as const,
      label: 'Frais dossier agrément sectoriel',
      calculationMode: 'fixed' as const,
      unitRate: 120000,
      amount: 120000,
      orderIndex: 1,
    },
  ];
  const docs = [
    {
      ...DEFAULT_FORMALITY_DOCUMENTS[0],
      id: 'reg-doc-1',
      packId: regPack.id,
      category: 'base' as const,
      label: 'Certificat de résidence Originale',
      orderIndex: 0,
    },
    {
      ...DEFAULT_FORMALITY_DOCUMENTS[0],
      id: 'reg-doc-2',
      packId: regPack.id,
      category: 'specific' as const,
      label: 'Attestation capacité financière / diplôme gérant',
      orderIndex: 1,
    },
  ];

  const summary = formatPackSummaryForClient({ pack: regPack, fees, documents: docs });
  assert.match(summary, /1\. FRAIS ADMINISTRATIFS DE BASE/);
  assert.match(summary, /2\. FRAIS ADMINISTRATIFS SPÉCIFIQUES À L'ACTIVITÉ/);
  assert.match(summary, /3\. LISTE DES DOCUMENTS À FOURNIR DE BASE/);
  assert.match(summary, /4\. LISTE DES DOCUMENTS À FOURNIR POUR L'AGRÉMENT/);

  const csv = exportFormalitiesToCsv([regPack], fees, docs);
  const reparsed = parseFormalitiesCsv(csv);
  assert.equal(reparsed.length, 1);
  assert.equal(reparsed[0].fees[0].category, 'base');
  assert.equal(reparsed[0].fees[1].category, 'specific');
  assert.equal(reparsed[0].documents[0].category, 'base');
  assert.equal(reparsed[0].documents[1].category, 'specific');
});
