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
  computeAdminFeeLineTotal,
  computePackAdminFeesTotal,
  filterDocumentsForClientConditions,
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
