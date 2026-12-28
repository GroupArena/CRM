import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProspectWriteDiagnosticFingerprint,
  canCreateProductRecord,
  canDeleteProductRecord,
  canDeleteProspect,
  canDeleteUserAccount,
  canEditProductRecord,
  canEditProspect,
  canManageEntities,
  canManageSettings,
  canManageUsers,
  canResetUserPassword,
  canViewAllEntities,
  PRODUCT_ACCESS_DENIED_MESSAGE,
  computeDashboardKpis,
  diagnoseProspectWriteForRules,
  filterProspectsByScope,
  formatCurrency,
  getAuthorizedEntities,
  getProspectDisplayName,
  mergeDefaultRecordsById,
  normalizeOptionalHttpUrl,
  normalizeProductForWrite,
  resolveAuthorizedUserProfile,
  resolveEffectiveActionStatus,
  sanitizeProspectForWrite,
  sanitizeSafeHttpUrl,
  sanitizeSafeImageSrc,
  sanitizeUserProfileForWrite,
  setActiveDefaultCurrency,
  shouldShowDemoModeOption,
  validateActionInput,
  validateDealInput,
  validateProspectInput,
  validateSelfPasswordChange,
} from './crmLogic';
import {
  AccountAccessDeniedError,
  formatFirebaseAuthErrorFr,
  isAccountAccessDeniedError,
} from './firebaseErrors';
import type { CrmAction, CrmEntity, Deal, Product, Prospect, UserProfile } from '../types';

const ENTITIES: CrmEntity[] = [
  {
    id: 'arena-business-center',
    name: 'Arena Business Center',
    slug: 'arena-business-center',
    description: 'Domiciliation & bureaux équipés',
    color: '#1d4ed8',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'improveo',
    name: 'Improveo',
    slug: 'improveo',
    description: 'Conseil & performance',
    color: '#0f766e',
    active: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const SUPER_ADMIN: UserProfile = {
  uid: 'u-admin',
  email: 'admin@arena-group.fr',
  displayName: 'Admin Groupe',
  role: 'super_admin',
  entityIds: ['arena-business-center', 'improveo'],
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const SALES_IMPROVEO: UserProfile = {
  uid: 'u-sales',
  email: 'sales@improveo.fr',
  displayName: 'Commercial Improveo',
  role: 'sales',
  entityIds: ['improveo'],
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const READER_USER: UserProfile = {
  uid: 'u-reader',
  email: 'reader@improveo.fr',
  displayName: 'Lecteur',
  role: 'reader',
  entityIds: ['improveo'],
  active: true,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const PROSPECT_IMPROVEO: Prospect = {
  id: 'p1',
  primaryEntityId: 'improveo',
  sharedEntityIds: ['arena-business-center'],
  firstName: 'Claire',
  lastName: 'Martin',
  companyName: 'Martin Conseil',
  email: 'claire@martin.fr',
  phone: '0102030405',
  mobile: '',
  website: '',
  status: 'Nouveau',
  source: 'Site web',
  ownerUid: 'u-sales',
  tags: ['PME'],
  notes: '',
  priority: 'high',
  estimatedValue: 15000,
  address: '',
  city: 'Lyon',
  country: 'France',
  consentMarketing: true,
  gdprConsentDate: '2026-10-01',
  archived: false,
  createdAt: '2026-10-01T10:00:00Z',
  updatedAt: '2026-10-01T10:00:00Z',
  lastActivityAt: '2026-10-01T10:00:00Z',
  nextActionDate: '2026-11-15',
  nextActionType: 'Appel',
};

test('RBAC: super admin can view all entities, sales only sees assigned entities', () => {
  assert.equal(canViewAllEntities(SUPER_ADMIN), true);
  assert.equal(canViewAllEntities(SALES_IMPROVEO), false);
  assert.equal(getAuthorizedEntities(SUPER_ADMIN, ENTITIES).length, 2);
  assert.equal(getAuthorizedEntities(SALES_IMPROVEO, ENTITIES).length, 1);
  assert.equal(getAuthorizedEntities(SALES_IMPROVEO, ENTITIES)[0].id, 'improveo');
});

test('RBAC: edit and delete prospect rules enforce role and ownership', () => {
  assert.equal(canEditProspect(SALES_IMPROVEO, PROSPECT_IMPROVEO), true);
  assert.equal(canDeleteProspect(SALES_IMPROVEO, PROSPECT_IMPROVEO), false);
  assert.equal(canEditProspect(READER_USER, PROSPECT_IMPROVEO), false);
  assert.equal(canDeleteProspect(SUPER_ADMIN, PROSPECT_IMPROVEO), true);
});

test('Multi-entity filtering includes sharedEntityIds', () => {
  const abcScoped = filterProspectsByScope([PROSPECT_IMPROVEO], 'arena-business-center');
  assert.equal(abcScoped.length, 1);
  const allScoped = filterProspectsByScope([PROSPECT_IMPROVEO], 'all');
  assert.equal(allScoped.length, 1);
});

test('Action lateness detection and Dashboard KPIs calculate accurately', () => {
  const actions: CrmAction[] = [
    {
      id: 'a1',
      entityId: 'improveo',
      prospectId: 'p1',
      type: 'Appel',
      title: 'Relance téléphonique',
      description: '',
      assignedToUid: 'u-sales',
      createdByUid: 'u-sales',
      status: 'planned',
      dueDate: '2026-11-10',
      dueTime: '10:00',
      priority: 'high',
      outcome: '',
      relatedEntityType: 'prospect',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    },
    {
      id: 'a2',
      entityId: 'improveo',
      prospectId: 'p1',
      type: 'Rendez-vous',
      title: 'RDV découverte',
      description: '',
      assignedToUid: 'u-sales',
      createdByUid: 'u-sales',
      status: 'planned',
      dueDate: '2026-11-20',
      dueTime: '14:00',
      priority: 'medium',
      outcome: '',
      relatedEntityType: 'prospect',
      createdAt: '2026-11-05T10:00:00Z',
      updatedAt: '2026-11-05T10:00:00Z',
    },
  ];

  assert.equal(resolveEffectiveActionStatus(actions[0], '2026-11-13T09:00:00Z'), 'late');
  assert.equal(resolveEffectiveActionStatus(actions[1], '2026-11-13T09:00:00Z'), 'planned');

  const deals: Deal[] = [
    {
      id: 'd1',
      entityId: 'improveo',
      prospectId: 'p1',
      name: 'Audit Qualiopi',
      stageId: 's3',
      pipelineId: 'pipe-improveo',
      amount: 12000,
      currency: 'EUR',
      probability: 60,
      expectedCloseDate: '2026-12-01',
      ownerUid: 'u-sales',
      status: 'open',
      notes: '',
      createdAt: '2026-11-01T10:00:00Z',
      updatedAt: '2026-11-01T10:00:00Z',
    },
    {
      id: 'd2',
      entityId: 'improveo',
      prospectId: 'p1',
      name: 'Coaching Dirigeant',
      stageId: 's6',
      pipelineId: 'pipe-improveo',
      amount: 8000,
      currency: 'EUR',
      probability: 100,
      expectedCloseDate: '2026-11-05',
      ownerUid: 'u-sales',
      status: 'won',
      notes: '',
      createdAt: '2026-10-15T10:00:00Z',
      updatedAt: '2026-11-05T10:00:00Z',
    },
  ];

  const kpis = computeDashboardKpis([PROSPECT_IMPROVEO], actions, deals, '2026-11-13T09:00:00Z');
  assert.equal(kpis.totalProspects, 1);
  assert.equal(kpis.newProspects, 1);
  assert.equal(kpis.lateActions, 1);
  assert.equal(kpis.scheduledMeetings, 1);
  assert.equal(kpis.openDeals, 1);
  assert.equal(kpis.pipelineValue, 12000);
  assert.equal(kpis.wonDeals, 1);
  assert.equal(kpis.conversionRate, 100);
});

test('Form validation catches invalid values while allowing blank prospect fields', () => {
  assert.equal(validateProspectInput({ firstName: '', lastName: '', primaryEntityId: 'improveo' }), null);
  assert.ok(validateProspectInput({ firstName: 'Jean', lastName: 'Dupont', primaryEntityId: 'improveo', email: 'invalid-email' }));
  assert.equal(validateProspectInput({ firstName: 'Jean', lastName: 'Dupont', primaryEntityId: 'improveo', email: 'jean@dupont.fr', estimatedValue: 5000 }), null);

  assert.ok(validateActionInput({ title: '', prospectId: 'p1', entityId: 'improveo', dueDate: '2026-11-20' }));
  assert.equal(validateActionInput({ title: 'Appel', prospectId: 'p1', entityId: 'improveo', dueDate: '2026-11-20' }), null);

  assert.ok(validateDealInput({ name: 'Deal', entityId: 'improveo', prospectId: 'p1', stageId: 's1', amount: -10 }));
  assert.ok(validateDealInput({ name: 'Deal', entityId: 'improveo', contactId: 'c1', stageId: 's1', amount: 4500, status: 'lost' }));
  assert.ok(validateDealInput({ name: 'Deal', entityId: 'improveo', contactId: 'c1', stageId: 's1', amount: 4500, status: 'lost', lostReason: 'Autre', lostComment: '' }));
  assert.equal(validateDealInput({ name: 'Deal', entityId: 'improveo', contactId: 'c1', stageId: 's1', amount: 4500, status: 'lost', lostReason: 'Prix' }), null);
  assert.equal(validateDealInput({ name: 'Deal', entityId: 'improveo', prospectId: 'p1', stageId: 's1', amount: 4500 }), null);
});

test('Currency formatting supports MGA (Ar) as default out of the box', () => {
  const initialDefault = formatCurrency(25000).replace(/\u202f|\u00a0/g, ' ');
  assert.equal(initialDefault, '25 000 Ar');

  const explicit = formatCurrency(150000, 'MGA').replace(/\u202f|\u00a0/g, ' ');
  assert.equal(explicit, '150 000 Ar');

  setActiveDefaultCurrency('EUR');
  const eurFormatted = formatCurrency(100).replace(/\u202f|\u00a0/g, ' ');
  assert.ok(eurFormatted.includes('€'));

  setActiveDefaultCurrency('MGA');
});

test('Authorized user resolution enforces Firestore profile without hardcoded admin emails', () => {
  const entityIds = ['arena-business-center', 'improveo', 'arena-studio-comm', 'maison-artisanat'];

  const deletedOrUnauthorizedUser = resolveAuthorizedUserProfile(
    'uid-2',
    'user@example.test',
    'Test User',
    null,
    entityIds
  );
  assert.equal(deletedOrUnauthorizedUser.needsUpdate, false);
  assert.equal(deletedOrUnauthorizedUser.accessDeniedReason, 'deleted_or_unauthorized');

  const suspendedUser = resolveAuthorizedUserProfile(
    'uid-2b',
    'sales@example.test',
    'Commercial',
    { ...SALES_IMPROVEO, uid: 'uid-2b', email: 'sales@example.test', active: false },
    entityIds
  );
  assert.equal(suspendedUser.needsUpdate, false);
  assert.equal(suspendedUser.accessDeniedReason, 'suspended');

  const nonAdminExisting = resolveAuthorizedUserProfile(
    'uid-3',
    'reader@example.test',
    'Reader',
    { ...READER_USER, uid: 'uid-3', email: 'reader@example.test' },
    entityIds
  );
  assert.equal(nonAdminExisting.needsUpdate, false);
  assert.equal(nonAdminExisting.profile.role, 'reader');

  const adminMissingEntities = resolveAuthorizedUserProfile(
    'uid-admin',
    'admin@example.test',
    'Admin',
    { ...SUPER_ADMIN, uid: 'uid-admin', entityIds: ['improveo'] },
    entityIds
  );
  assert.equal(adminMissingEntities.needsUpdate, true);
  assert.deepEqual(adminMissingEntities.profile.entityIds.sort(), [...entityIds].sort());
});

test('URL and image sanitization blocks javascript:, data:text/html, and SVG data URIs', () => {
  assert.equal(sanitizeSafeHttpUrl('https://example.com/fiche'), 'https://example.com/fiche');
  assert.equal(sanitizeSafeHttpUrl('http://localhost:3000/test'), 'http://localhost:3000/test');
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeSafeHttpUrl('data:text/html,<script>alert(1)</script>'), undefined);
  assert.equal(normalizeOptionalHttpUrl('example.com'), 'https://example.com');
  assert.equal(normalizeOptionalHttpUrl('javascript:alert(1)'), 'javascript:alert(1)');

  assert.equal(
    sanitizeSafeImageSrc('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );
  assert.equal(sanitizeSafeImageSrc('data:image/svg+xml;base64,PHN2Zz4='), undefined);
  assert.equal(sanitizeSafeImageSrc('javascript:alert(1)'), undefined);
  assert.equal(sanitizeSafeImageSrc('https://cdn.example.com/logo.png'), 'https://cdn.example.com/logo.png');
});

test('Settings, entity/user/tag management and user deletion are restricted to active Super Admins', () => {
  const entityAdmin: UserProfile = { ...SALES_IMPROVEO, uid: 'u-ea', role: 'entity_admin' };
  const manager: UserProfile = { ...SALES_IMPROVEO, uid: 'u-mgr', role: 'manager' };
  const inactiveAdmin: UserProfile = { ...SUPER_ADMIN, active: false };

  assert.equal(canManageSettings(SUPER_ADMIN), true);
  assert.equal(canManageUsers(SUPER_ADMIN), true);
  assert.equal(canManageEntities(SUPER_ADMIN), true);

  for (const nonSuper of [entityAdmin, manager, SALES_IMPROVEO, READER_USER, inactiveAdmin, null]) {
    assert.equal(canManageSettings(nonSuper), false);
    assert.equal(canManageUsers(nonSuper), false);
    assert.equal(canManageEntities(nonSuper), false);
  }

  assert.equal(canDeleteUserAccount(SUPER_ADMIN, SALES_IMPROVEO), true);
  assert.equal(canDeleteUserAccount(SUPER_ADMIN, SUPER_ADMIN), false);
  assert.equal(canDeleteUserAccount(entityAdmin, SALES_IMPROVEO), false);

  assert.equal(canDeleteProductRecord(SUPER_ADMIN), true);
  assert.equal(canDeleteProductRecord(entityAdmin), true);
  assert.equal(canDeleteProductRecord(manager), true);
  assert.equal(canDeleteProductRecord(SALES_IMPROVEO), false);
  assert.equal(canDeleteProductRecord(READER_USER), false);
});

test('mergeDefaultRecordsById preserves unseeded defaults and applies remote overrides cleanly', () => {
  const defaults = [
    { id: 'arena-business-center', name: 'Arena Business Center' },
    { id: 'improveo', name: 'Improveo' },
  ];
  assert.deepEqual(mergeDefaultRecordsById(defaults, []), defaults);

  const merged = mergeDefaultRecordsById(defaults, [
    { id: 'improveo', name: 'Improveo Consulting' },
    { id: 'custom-entity', name: 'Arena Tech' },
  ]);
  assert.deepEqual(merged, [
    { id: 'arena-business-center', name: 'Arena Business Center' },
    { id: 'improveo', name: 'Improveo Consulting' },
    { id: 'custom-entity', name: 'Arena Tech' },
  ]);
});

test('Active super_admin with missing entityIds is synced automatically', () => {
  const entityIds = ['arena-business-center', 'improveo', 'arena-studio-comm', 'maison-artisanat'];
  const promotedUser: UserProfile = {
    uid: 'uid-promoted',
    email: 'direction@example.test',
    displayName: 'Direction',
    role: 'super_admin',
    entityIds: [],
    active: true,
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
  };
  const synced = resolveAuthorizedUserProfile(
    'uid-promoted',
    'direction@example.test',
    'Direction',
    promotedUser,
    entityIds
  );
  assert.equal(synced.needsUpdate, true);
  assert.deepEqual(synced.profile.entityIds, entityIds);
});

test('sanitizeUserProfileForWrite strips normalized id and timestamps to match Firestore isValidUser', () => {
  const hydrated = {
    ...SUPER_ADMIN,
    id: 'u-admin',
    entityIds: ['arena-business-center', 'arena-business-center', 'improveo'],
  };
  const clean = sanitizeUserProfileForWrite(hydrated);
  assert.equal('id' in clean, false);
  assert.equal('createdAt' in clean, false);
  assert.equal('updatedAt' in clean, false);
  assert.deepEqual(Object.keys(clean).sort(), [
    'active',
    'displayName',
    'email',
    'entityIds',
    'role',
    'uid',
  ]);
  assert.deepEqual(clean.entityIds, ['arena-business-center', 'improveo']);
});

test('normalizeProductForWrite omits blank sku so Firestore rules allow saving', () => {
  const baseProduct: Product = {
    id: 'prod-1',
    name: 'Audit Conseil',
    sku: '   ',
    description: '',
    folder: ' Conseil ',
    category: 'Services',
    customProperties: [{ key: 'Durée', value: '2j' }, { key: ' ', value: 'ignored' }],
    price: 500000,
    unitCost: 100000,
    pricingType: 'fixed',
    pricingTiers: [],
    billingFrequency: 'one_time',
    billingDurationUnit: 'unlimited',
    currency: 'MGA',
    unit: 'forfait',
    vatRate: 0,
    imageUrl: ' ',
    productUrl: ' ',
    active: true,
    entityIds: ['improveo'],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };

  const withoutSku = normalizeProductForWrite(baseProduct);
  assert.equal('sku' in withoutSku, false);
  assert.equal(withoutSku.folder, 'Conseil');
  assert.deepEqual(withoutSku.customProperties, [{ key: 'Durée', value: '2j' }]);

  const withSku = normalizeProductForWrite({ ...baseProduct, sku: ' SKU-42 ' });
  assert.equal(withSku.sku, 'SKU-42');
});

test('shouldShowDemoModeOption hides demo button when Firestore connection is healthy or checking', () => {
  assert.equal(
    shouldShowDemoModeOption({
      firebaseAvailable: true,
      firestoreConnectionStatus: 'connected',
      firestoreOffline: false,
      authConnectionError: null,
    }),
    false
  );
  assert.equal(
    shouldShowDemoModeOption({
      firebaseAvailable: true,
      firestoreConnectionStatus: 'checking',
      firestoreOffline: false,
      authConnectionError: null,
    }),
    false
  );
  assert.equal(
    shouldShowDemoModeOption({
      firebaseAvailable: true,
      firestoreConnectionStatus: 'offline',
      firestoreOffline: true,
      authConnectionError: null,
    }),
    true
  );
  assert.equal(
    shouldShowDemoModeOption({
      firebaseAvailable: true,
      firestoreConnectionStatus: 'connected',
      firestoreOffline: false,
      authConnectionError: 'Erreur connexion profil',
    }),
    true
  );
  assert.equal(
    shouldShowDemoModeOption({
      firebaseAvailable: false,
      firestoreConnectionStatus: 'offline',
      firestoreOffline: false,
      authConnectionError: null,
    }),
    true
  );
});

test('AccountAccessDeniedError preserves explicit French message in formatFirebaseAuthErrorFr', () => {
  const deletedErr = new AccountAccessDeniedError(
    'auth/account-deleted',
    "Ce compte utilisateur a été supprimé ou n'est pas autorisé à accéder au CRM."
  );
  assert.equal(isAccountAccessDeniedError(deletedErr), true);
  assert.equal(formatFirebaseAuthErrorFr(deletedErr), deletedErr.message);

  const suspendedErr = new AccountAccessDeniedError(
    'auth/account-suspended',
    'Ce compte utilisateur est suspendu. Contactez un administrateur.'
  );
  assert.equal(isAccountAccessDeniedError(suspendedErr), true);
  assert.equal(formatFirebaseAuthErrorFr(suspendedErr), suspendedErr.message);
});

test('Sales users can create products but cannot edit or delete products', () => {
  const entityAdmin: UserProfile = { ...SALES_IMPROVEO, uid: 'u-ea', role: 'entity_admin' };
  const manager: UserProfile = { ...SALES_IMPROVEO, uid: 'u-mgr', role: 'manager' };
  const inactiveSales: UserProfile = { ...SALES_IMPROVEO, active: false };

  assert.equal(PRODUCT_ACCESS_DENIED_MESSAGE, "Vous n'avez pas les accès requis");

  assert.equal(canCreateProductRecord(SUPER_ADMIN), true);
  assert.equal(canCreateProductRecord(entityAdmin), true);
  assert.equal(canCreateProductRecord(manager), true);
  assert.equal(canCreateProductRecord(SALES_IMPROVEO), true);
  assert.equal(canCreateProductRecord(READER_USER), false);
  assert.equal(canCreateProductRecord(inactiveSales), false);
  assert.equal(canCreateProductRecord(null), false);

  assert.equal(canEditProductRecord(SUPER_ADMIN), true);
  assert.equal(canEditProductRecord(entityAdmin), true);
  assert.equal(canEditProductRecord(manager), true);
  assert.equal(canEditProductRecord(SALES_IMPROVEO), false);
  assert.equal(canEditProductRecord(READER_USER), false);
  assert.equal(canEditProductRecord(null), false);

  assert.equal(canDeleteProductRecord(SALES_IMPROVEO), false);
  assert.equal(canDeleteProductRecord(READER_USER), false);
});

test('Super Admin password management permissions, validation, and Firestore metadata sanitization', () => {
  const entityAdmin: UserProfile = { ...SALES_IMPROVEO, uid: 'u-ea', role: 'entity_admin' };
  const inactiveAdmin: UserProfile = { ...SUPER_ADMIN, active: false };

  assert.equal(canResetUserPassword(SUPER_ADMIN), true);
  assert.equal(canResetUserPassword(entityAdmin), false);
  assert.equal(canResetUserPassword(SALES_IMPROVEO), false);
  assert.equal(canResetUserPassword(inactiveAdmin), false);
  assert.equal(canResetUserPassword(null), false);

  assert.ok(validateSelfPasswordChange('', 'Nouveau123!', 'Nouveau123!'));
  assert.ok(validateSelfPasswordChange('Ancien123!', '12345', '12345'));
  assert.ok(validateSelfPasswordChange('Meme123!', 'Meme123!', 'Meme123!'));
  assert.ok(validateSelfPasswordChange('Ancien123!', 'Nouveau123!', 'Autre123!'));
  assert.equal(validateSelfPasswordChange('Ancien123!', 'Nouveau123!', 'Nouveau123!'), null);

  const withResetMeta = sanitizeUserProfileForWrite({
    ...SALES_IMPROVEO,
    passwordResetRequestedAt: ' 2026-11-28T10:45:00Z ',
    passwordResetByUid: ' u-admin ',
    passwordResetByName: ' Nadia Benali ',
    passwordUpdatedAt: '  ',
  });
  assert.equal(withResetMeta.passwordResetRequestedAt, '2026-11-28T10:45:00Z');
  assert.equal(withResetMeta.passwordResetByUid, 'u-admin');
  assert.equal(withResetMeta.passwordResetByName, 'Nadia Benali');
  assert.equal('passwordUpdatedAt' in withResetMeta, false);
});

test('normalizeProductForWrite handles discount products (% and fixed) and strips stale discountPercentage on items', () => {
  const baseProduct: Product = {
    id: 'prod-disc-1',
    lineType: 'discount',
    discountPercentage: 12.5,
    name: 'Remise partenaire',
    sku: 'REM-PART-12',
    description: 'Partenariat annuel',
    folder: 'Offres & Remises',
    category: 'Remises & Offres',
    customProperties: [],
    price: 9999,
    unitCost: 500,
    pricingType: 'tiered',
    pricingTiers: [{ minQty: 1, maxQty: 5, unitPrice: 100 }],
    billingFrequency: 'monthly',
    billingDurationUnit: 'months',
    billingDurationCount: 6,
    currency: 'MGA',
    unit: 'remise',
    vatRate: 0,
    imageUrl: '',
    productUrl: '',
    active: true,
    entityIds: [],
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };

  const pctDisc = normalizeProductForWrite(baseProduct);
  assert.equal(pctDisc.lineType, 'discount');
  assert.equal(pctDisc.discountPercentage, 12.5);
  assert.equal(pctDisc.price, 0);
  assert.equal(pctDisc.unitCost, 0);
  assert.equal(pctDisc.pricingType, 'fixed');
  assert.deepEqual(pctDisc.pricingTiers, []);
  assert.equal(pctDisc.billingFrequency, 'one_time');
  assert.equal('billingDurationCount' in pctDisc, false);

  const fixedDisc = normalizeProductForWrite({
    ...baseProduct,
    discountPercentage: undefined,
    price: 75000,
  });
  assert.equal(fixedDisc.lineType, 'discount');
  assert.equal('discountPercentage' in fixedDisc, false);
  assert.equal(fixedDisc.price, 75000);

  const normalItem = normalizeProductForWrite({
    ...baseProduct,
    lineType: 'item',
    price: 200000,
  });
  assert.equal(normalItem.lineType, 'item');
  assert.equal('discountPercentage' in normalItem, false);
  assert.equal(normalItem.price, 200000);
});

test('validateProspectInput, sanitizeProspectForWrite, and diagnoseProspectWriteForRules align with Firestore rules', () => {
  // Length and URL checks
  assert.ok(
    validateProspectInput({
      firstName: 'Jean',
      lastName: 'Dupont',
      primaryEntityId: 'arena-business-center',
      phone: '1'.repeat(41),
    })
  );
  assert.ok(
    validateProspectInput({
      firstName: 'Jean',
      lastName: 'Dupont',
      primaryEntityId: 'arena-business-center',
      website: `https://example.com/${'a'.repeat(300)}`,
    })
  );
  assert.ok(
    validateProspectInput({
      firstName: 'Jean',
      lastName: 'Dupont',
      primaryEntityId: 'arena-business-center',
      tags: Array.from({ length: 16 }, (_, i) => `tag-${i}`),
    })
  );

  // Sanitization strips timestamps, deduplicates shared entities excluding primary, caps arrays
  const clean = sanitizeProspectForWrite({
    id: 'prospect-123',
    primaryEntityId: 'arena-business-center',
    sharedEntityIds: ['arena-business-center', 'improveo', 'improveo'],
    firstName: ' Claire ',
    lastName: ' Martin ',
    companyName: ' Martin SAS ',
    email: ' claire@martin.mg ',
    phone: ' 034 12 345 67 ',
    mobile: '',
    website: 'https://martin.mg',
    status: 'Nouveau',
    source: 'Site web',
    ownerUid: 'u-sales-1',
    tags: ['VIP', 'VIP'],
    notes: 'Test note',
    priority: 'medium',
    estimatedValue: -5,
    address: 'Antananarivo',
    city: 'Antananarivo',
    country: 'Madagascar',
    consentMarketing: true,
    gdprConsentDate: '2026-12-28',
    archived: false,
    createdAt: '2026-12-28T00:00:00Z',
    updatedAt: '2026-12-28T00:00:00Z',
    lastActivityAt: '2026-12-28T00:00:00Z',
    nextActionDate: '',
    nextActionType: 'Appel',
  });
  assert.equal('createdAt' in clean, false);
  assert.equal('updatedAt' in clean, false);
  assert.equal('lastActivityAt' in clean, false);
  assert.deepEqual(clean.sharedEntityIds, ['improveo']);
  assert.deepEqual(clean.tags, ['VIP']);
  assert.equal(clean.estimatedValue, 0);
  assert.equal(clean.country, 'Madagascar');

  const withoutCountry = sanitizeProspectForWrite({
    ...PROSPECT_IMPROVEO,
    firstName: '  ',
    lastName: '',
    companyName: '',
    email: '',
    phone: '',
    mobile: '',
    website: '',
    source: '',
    notes: '',
    address: '',
    city: '',
    country: '   ',
    gdprConsentDate: '',
    nextActionDate: '',
    nextActionType: '',
  });
  for (const field of [
    'firstName',
    'lastName',
    'companyName',
    'email',
    'phone',
    'mobile',
    'website',
    'source',
    'notes',
    'address',
    'city',
    'country',
    'gdprConsentDate',
    'nextActionDate',
    'nextActionType',
  ]) {
    assert.equal(field in withoutCountry, false, `${field} should be omitted when empty`);
  }
  assert.equal(getProspectDisplayName({ firstName: '', lastName: '', companyName: '', email: '', phone: '034 00' }), '034 00');
  assert.equal(getProspectDisplayName({ firstName: '', lastName: '', companyName: '', email: '', phone: '', mobile: '' }), 'Prospect sans nom');

  // Diagnostics catch stale email_verified JWT claim
  const staleTokenReasons = diagnoseProspectWriteForRules({
    payload: clean,
    isNew: true,
    authUid: 'u-sales-1',
    emailVerified: true,
    tokenEmailVerified: false,
    userDoc: { role: 'sales', active: true, entityIds: ['arena-business-center'] },
  });
  assert.ok(staleTokenReasons.some((r) => r.includes('email_verified')));

  // Diagnostics catch sales ownerUid mismatch
  const wrongOwnerReasons = diagnoseProspectWriteForRules({
    payload: { ...clean, ownerUid: 'other-uid' },
    isNew: true,
    authUid: 'u-sales-1',
    emailVerified: true,
    tokenEmailVerified: true,
    userDoc: { role: 'sales', active: true, entityIds: ['arena-business-center'] },
  });
  assert.ok(wrongOwnerReasons.some((r) => r.includes('UID')));

  // Diagnostics catch missing entity access
  const wrongEntityReasons = diagnoseProspectWriteForRules({
    payload: clean,
    isNew: true,
    authUid: 'u-sales-1',
    emailVerified: true,
    tokenEmailVerified: true,
    userDoc: { role: 'sales', active: true, entityIds: ['improveo'] },
  });
  assert.ok(wrongEntityReasons.some((r) => r.includes('arena-business-center')));

  // Clean payload for authorized sales owner returns zero issues
  const okReasons = diagnoseProspectWriteForRules({
    payload: clean,
    isNew: true,
    authUid: 'u-sales-1',
    emailVerified: true,
    tokenEmailVerified: true,
    userDoc: { role: 'sales', active: true, entityIds: ['arena-business-center'] },
  });
  assert.deepEqual(okReasons, []);

  const fp = buildProspectWriteDiagnosticFingerprint({
    payload: clean,
    isNew: true,
    authUid: 'u-sales-1',
    emailVerified: true,
    tokenEmailVerified: true,
    userDoc: { role: 'super_admin', active: true, entityIds: ['arena-business-center'] },
  });
  assert.match(fp, /rôle=super_admin/);
  assert.match(fp, /tokenEmailV=true/);
  assert.match(fp, /uidMatch=true/);
  assert.match(fp, /ctr=10/);
});




