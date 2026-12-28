import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  activeFirebaseTarget,
  auth,
  db,
  handleFirestoreError,
  OperationType,
  recoverFirestoreNetwork,
} from '../firebase';
import {
  AccountAccessDeniedError,
  isAccountAccessDeniedError,
  isFirestoreOfflineError,
  isFirestorePermissionError,
} from '../utils/firebaseErrors';
import type {
  AuditLog,
  Company,
  Complaint,
  Contact,
  CrmAction,
  CrmEntity,
  CrmNotification,
  CrmSettings,
  CrmTag,
  Deal,
  EntityScope,
  FollowUpSequence,
  FormalityAdminFee,
  FormalityDocumentItem,
  FormalityPack,
  IntegrationSetting,
  Invoice,
  InvoiceItem,
  Lead,
  LegalSetting,
  NumberingCounter,
  Payment,
  Pipeline,
  PipelineStage,
  Product,
  Prospect,
  Quote,
  QuoteItem,
  SatisfactionSurvey,
  SequenceEnrollment,
  SequenceStep,
  ServiceRequest,
  UserProfile,
} from '../types';
import {
  DEFAULT_ENTITIES,
  DEFAULT_FORMALITY_ADMIN_FEES,
  DEFAULT_FORMALITY_DOCUMENTS,
  DEFAULT_FORMALITY_PACKS,
  DEFAULT_INTEGRATIONS,
  DEFAULT_LEGAL_SETTINGS,
  DEFAULT_NUMBERING_COUNTERS,
  DEFAULT_PIPELINES,
  DEFAULT_PIPELINE_STAGES,
  DEFAULT_TAGS,
} from './seedData';
import {
  buildInvoiceWriteDiagnosticFingerprint,
  diagnoseInvoiceWritePayloadsForRules,
  diagnoseQuoteDocForFullQuoteRule,
  extractMaxSequenceForPrefix,
  formatDocumentNumber,
  sanitizeCounterEntityCode,
  sanitizeInvoiceForWrite,
  sanitizeInvoiceItemForWrite,
  sanitizeNotificationForWrite,
  sanitizeQuoteForWrite,
  sanitizeQuoteItemForWrite,
} from '../utils/billingLogic';
import {
  findMatchingFormalityPack,
  type ParsedCsvPackBundle,
} from '../utils/formalitiesLogic';
import {
  buildProspectWriteDiagnosticFingerprint,
  diagnoseProspectWriteForRules,
  normalizeProductForWrite,
  OPTIONAL_PROSPECT_STRING_FIELDS,
  resolveAuthorizedUserProfile,
  sanitizeProspectForWrite,
  sanitizeUserProfileForWrite,
} from '../utils/crmLogic';

function toIsoString(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'object' && value !== null && 'toDate' in value) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return String(value);
}

function normalizeDoc<T>(id: string, data: Record<string, unknown>): T {
  const result: Record<string, unknown> = { ...data, id };
  for (const key of ['createdAt', 'updatedAt', 'lastActivityAt']) {
    if (key in result && result[key]) {
      result[key] = toIsoString(result[key]);
    }
  }
  return result as T;
}

export class FirestoreConnectionError extends Error {
  constructor(message = 'Cloud Firestore temporairement inaccessible (mode hors ligne).') {
    super(message);
    this.name = 'FirestoreConnectionError';
  }
}

async function fetchUserDocFromServer(uid: string) {
  if (!db) throw new Error('Firestore non initialisé.');
  const userRef = doc(db, 'users', uid);
  try {
    return await getDocFromServer(userRef);
  } catch (readError) {
    if (!isFirestoreOfflineError(readError)) {
      throw readError;
    }
    await recoverFirestoreNetwork();
    await new Promise((resolve) => setTimeout(resolve, 600));
    return await getDocFromServer(userRef);
  }
}

export async function checkUserAccountAuthorized(
  uid: string,
  _email: string
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    const snap = await fetchUserDocFromServer(uid);
    if (!snap.exists()) {
      throw new AccountAccessDeniedError(
        'auth/account-deleted',
        "Ce compte utilisateur a été supprimé ou n'est pas autorisé à accéder au CRM."
      );
    }
    const data = snap.data() as Partial<UserProfile>;
    if (data.active === false) {
      throw new AccountAccessDeniedError(
        'auth/account-suspended',
        'Ce compte utilisateur est suspendu. Contactez un administrateur.'
      );
    }
  } catch (error) {
    if (isAccountAccessDeniedError(error)) {
      throw error;
    }
    if (isFirestoreOfflineError(error)) {
      throw new FirestoreConnectionError(
        'Cloud Firestore est temporairement inaccessible (client hors ligne ou délai dépassé).'
      );
    }
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }
}

export async function ensureUserProfile(
  uid: string,
  email: string,
  displayName: string
): Promise<UserProfile> {
  if (!db) throw new Error('Firestore non initialisé.');
  const userRef = doc(db, 'users', uid);
  const allEntityIds = DEFAULT_ENTITIES.map((e) => e.id);
  try {
    const snap = await fetchUserDocFromServer(uid);

    const existing = snap.exists()
      ? normalizeDoc<UserProfile>(snap.id, snap.data())
      : null;
    const resolved = resolveAuthorizedUserProfile(
      uid,
      email,
      displayName,
      existing,
      allEntityIds
    );

    if (resolved.accessDeniedReason === 'deleted_or_unauthorized') {
      throw new AccountAccessDeniedError(
        'auth/account-deleted',
        "Ce compte utilisateur a été supprimé ou n'est pas autorisé à accéder au CRM."
      );
    }

    if (resolved.accessDeniedReason === 'suspended') {
      throw new AccountAccessDeniedError(
        'auth/account-suspended',
        'Ce compte utilisateur est suspendu. Contactez un administrateur.'
      );
    }

    if (resolved.needsUpdate) {
      try {
        await updateDoc(userRef, {
          entityIds: resolved.profile.entityIds,
          updatedAt: serverTimestamp(),
        });
        const updatedSnap = await getDocFromServer(userRef);
        if (updatedSnap.exists()) {
          return {
            ...normalizeDoc<UserProfile>(updatedSnap.id, updatedSnap.data()),
            uid,
          };
        }
      } catch (syncError) {
        console.warn(
          'Impossible de mettre à jour le document users/{uid} existant, utilisation du profil Super Admin résolu :',
          syncError
        );
      }
    }

    return {
      ...resolved.profile,
      uid,
    };
  } catch (error) {
    if (isAccountAccessDeniedError(error) || error instanceof FirestoreConnectionError) {
      throw error;
    }
    if (isFirestoreOfflineError(error)) {
      throw new FirestoreConnectionError(
        'Cloud Firestore est temporairement inaccessible (client hors ligne ou délai dépassé).'
      );
    }
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export function subscribeToCollection<T>(
  collectionName: string,
  constraints: QueryConstraint[],
  onData: (items: T[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  if (!db) return () => {};
  const q = query(collection(db, collectionName), ...constraints);
  return onSnapshot(
    q,
    (snapshot) => {
      const items = snapshot.docs.map((d) =>
        normalizeDoc<T>(d.id, d.data() as Record<string, unknown>)
      );
      onData(items);
    },
    (error) => {
      if (isFirestoreOfflineError(error)) {
        console.warn(`Firestore hors ligne lors de l'écoute de ${collectionName}.`);
        return;
      }
      if (onError) {
        onError(error);
        return;
      }
      handleFirestoreError(error, OperationType.LIST, collectionName);
    }
  );
}

export function buildEntityConstraints(
  field: string,
  user: UserProfile,
  selectedEntityId: EntityScope
): QueryConstraint[] {
  if (selectedEntityId !== 'all') {
    return [where(field, '==', selectedEntityId)];
  }
  if (user.role === 'super_admin') {
    return [];
  }
  if (user.entityIds.length > 0) {
    return [where(field, 'in', user.entityIds.slice(0, 10))];
  }
  return [where(field, '==', '__none__')];
}

async function saveStandardDoc<T extends { id: string }>(
  collectionName: string,
  record: T | (Record<string, unknown> & { id: string }),
  isNew: boolean,
  hasCreatedAt = true
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, collectionName, record.id);
  const clean: Record<string, unknown> = { ...record };
  delete clean.createdAt;
  delete clean.updatedAt;
  delete clean.lastActivityAt;
  for (const key of Object.keys(clean)) {
    if (clean[key] === undefined || clean[key] === null) delete clean[key];
  }
  let effectiveOp: OperationType = isNew ? OperationType.CREATE : OperationType.UPDATE;
  try {
    let shouldCreate = isNew;
    if (!shouldCreate) {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        shouldCreate = true;
        effectiveOp = OperationType.CREATE;
      }
    }
    if (shouldCreate) {
      await setDoc(ref, {
        ...clean,
        ...(hasCreatedAt ? { createdAt: serverTimestamp() } : {}),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(
      error,
      effectiveOp,
      `${collectionName}/${record.id}`
    );
  }
}

export async function deleteCollectionDoc(
  collectionName: string,
  id: string
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    await deleteDoc(doc(db, collectionName, id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `${collectionName}/${id}`);
  }
}

// --- Shared Companies & Contacts ---
export const saveCompanyDoc = (company: Company, isNew: boolean) =>
  saveStandardDoc('companies', company, isNew);

export const saveContactDoc = (contact: Contact, isNew: boolean) =>
  saveStandardDoc(
    'contacts',
    {
      ...contact,
      cin: (contact.cin ?? '').trim(),
    },
    isNew
  );

export const saveLeadDoc = (lead: Lead, isNew: boolean) =>
  saveStandardDoc('leads', lead, isNew);

export const saveSequenceDoc = (seq: FollowUpSequence, isNew: boolean) =>
  saveStandardDoc('sequences', seq, isNew);

export async function saveSequenceStepDoc(step: SequenceStep, isNew: boolean): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'sequenceSteps', step.id);
  const clean: Record<string, unknown> = { ...step };
  for (const k of Object.keys(clean)) {
    if (clean[k] === undefined) delete clean[k];
  }
  try {
    if (isNew) {
      await setDoc(ref, clean);
    } else {
      await updateDoc(ref, clean);
    }
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `sequenceSteps/${step.id}`
    );
  }
}

export const saveSequenceEnrollmentDoc = (enr: SequenceEnrollment, isNew: boolean) =>
  saveStandardDoc('sequenceEnrollments', enr, isNew, false);

async function seedMissingCollectionDefaults<T extends { id: string }>(
  collectionName: string,
  defaults: T[],
  excludeId: string,
  mapPayload: (item: T) => Record<string, unknown>
): Promise<void> {
  if (!db) return;
  const database = db;
  try {
    const existingIds = await getExistingDocIds(collectionName);
    const missingDefaults = defaults.filter(
      (def) => def.id !== excludeId && !existingIds.has(def.id)
    );
    if (missingDefaults.length === 0) return;
    const batch = writeBatch(database);
    for (const def of missingDefaults) {
      batch.set(doc(database, collectionName, def.id), mapPayload(def));
    }
    await batch.commit();
  } catch {
    // Non bloquant : l'opération principale a déjà été exécutée
  }
}

export async function saveProductDoc(product: Product, isNew: boolean): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const payload = normalizeProductForWrite(product);
  const ref = doc(db, 'products', payload.id);
  const clean: Record<string, unknown> = { ...payload };
  delete clean.createdAt;
  delete clean.updatedAt;
  for (const key of Object.keys(clean)) {
    if (clean[key] === undefined) delete clean[key];
  }
  let effectiveOp: OperationType = isNew ? OperationType.CREATE : OperationType.UPDATE;
  try {
    let shouldCreate = isNew;
    if (!shouldCreate) {
      const existingSnap = await getDoc(ref);
      if (!existingSnap.exists()) {
        shouldCreate = true;
        effectiveOp = OperationType.CREATE;
      }
    }
    if (shouldCreate) {
      await setDoc(ref, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...clean,
        ...(!('sku' in clean) ? { sku: deleteField() } : {}),
        ...(!('discountPercentage' in clean) ? { discountPercentage: deleteField() } : {}),
        ...(!('billingDurationCount' in clean) ? { billingDurationCount: deleteField() } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, effectiveOp, `products/${payload.id}`);
  }
}

export async function deleteProductDoc(productId: string): Promise<void> {
  await deleteCollectionDoc('products', productId);
}

export const saveComplaintDoc = (complaint: Complaint, isNew: boolean) =>
  saveStandardDoc('complaints', complaint, isNew);

export const saveServiceRequestDoc = (sr: ServiceRequest, isNew: boolean) =>
  saveStandardDoc('serviceRequests', sr, isNew);

export async function saveSatisfactionSurveyDoc(
  survey: SatisfactionSurvey,
  isNew: boolean
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'satisfactionSurveys', survey.id);
  const clean: Record<string, unknown> = { ...survey };
  delete clean.createdAt;
  for (const k of Object.keys(clean)) {
    if (clean[k] === undefined) delete clean[k];
  }
  try {
    if (isNew) {
      await setDoc(ref, { ...clean, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, clean);
    }
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `satisfactionSurveys/${survey.id}`
    );
  }
}

export const saveIntegrationDoc = (integration: IntegrationSetting, isNew: boolean) =>
  saveStandardDoc('integrations', integration, isNew, false);

export const saveLegalSettingDoc = (legal: LegalSetting, isNew: boolean) =>
  saveStandardDoc('legalSettings', legal, isNew, false);

// --- Numérotation dynamique basée uniquement sur les devis / factures présents en base ---
export async function allocateDocumentNumberFirestore(
  prefix: 'DEV' | 'FAC',
  entityId: string,
  entityCode: string,
  year: number,
  fallbackExistingNumbers: string[] = []
): Promise<string> {
  if (!db) throw new Error('Firestore non initialisé.');
  const safeCode = sanitizeCounterEntityCode(entityCode);
  const collectionName = prefix === 'DEV' ? 'quotes' : 'invoices';
  const numberField = prefix === 'DEV' ? 'quoteNumber' : 'invoiceNumber';
  const docsQuery = query(collection(db, collectionName), where('entityId', '==', entityId));
  try {
    let existingNumbers: string[];
    try {
      const snap = await getDocsFromServer(docsQuery);
      existingNumbers = snap.docs
        .map((d) => String(d.data()[numberField] ?? '').trim())
        .filter(Boolean);
    } catch (readError) {
      if (!isFirestoreOfflineError(readError)) {
        throw readError;
      }
      try {
        const cachedSnap = await getDocs(docsQuery);
        existingNumbers = cachedSnap.docs
          .map((d) => String(d.data()[numberField] ?? '').trim())
          .filter(Boolean);
      } catch {
        existingNumbers = fallbackExistingNumbers;
      }
    }
    const maxSeq = extractMaxSequenceForPrefix(existingNumbers, prefix, safeCode, year);
    return formatDocumentNumber(prefix, safeCode, year, maxSeq + 1);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, collectionName);
  }
}

// --- Quotes, Invoices & Payments ---
export async function markQuoteConvertedDoc(
  quoteId: string,
  convertedInvoiceId: string
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    await updateDoc(doc(db, 'quotes', quoteId), {
      status: 'Converti en facture',
      convertedInvoiceId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `quotes/${quoteId}`);
  }
}

export async function saveQuoteWithItems(
  quote: Quote,
  items: QuoteItem[],
  isNew: boolean,
  removedItemIds: string[] = []
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    const batch = writeBatch(db);
    const quoteRef = doc(db, 'quotes', quote.id);
    const cleanQuote = sanitizeQuoteForWrite(quote);
    if (isNew) {
      batch.set(quoteRef, {
        ...cleanQuote,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(quoteRef, {
        ...cleanQuote,
        ...(!('companyId' in cleanQuote) ? { companyId: deleteField() } : {}),
        ...(!('opportunityId' in cleanQuote) ? { opportunityId: deleteField() } : {}),
        ...(!('euroExchangeRate' in cleanQuote) ? { euroExchangeRate: deleteField() } : {}),
        ...(!('euroBankName' in cleanQuote) ? { euroBankName: deleteField() } : {}),
        ...(!('euroRateDate' in cleanQuote) ? { euroRateDate: deleteField() } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    const keptIds = new Set(items.map((item) => item.id));
    if (!isNew) {
      for (const removedId of removedItemIds) {
        if (removedId && !keptIds.has(removedId)) {
          batch.delete(doc(db, 'quoteItems', removedId));
        }
      }
    }
    for (const item of items) {
      const cleanItem = sanitizeQuoteItemForWrite(item);
      batch.set(doc(db, 'quoteItems', item.id), cleanItem);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `quotes/${quote.id}`
    );
  }
}

export async function saveInvoiceWithItems(
  invoice: Invoice,
  items: InvoiceItem[],
  isNew: boolean,
  removedItemIds: string[] = [],
  convertQuoteId?: string
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const cleanInv = sanitizeInvoiceForWrite(invoice);
  const cleanItems = items.map((item) => sanitizeInvoiceItemForWrite(item));
  try {
    const batch = writeBatch(db);
    const invRef = doc(db, 'invoices', invoice.id);
    if (isNew) {
      batch.set(invRef, {
        ...cleanInv,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(invRef, {
        ...cleanInv,
        ...(!('companyId' in cleanInv) ? { companyId: deleteField() } : {}),
        ...(!('quoteId' in cleanInv) ? { quoteId: deleteField() } : {}),
        ...(!('deductedDepositInvoiceId' in cleanInv)
          ? { deductedDepositInvoiceId: deleteField() }
          : {}),
        ...(!('deductedDepositAmount' in cleanInv) ? { deductedDepositAmount: deleteField() } : {}),
        ...(!('euroExchangeRate' in cleanInv) ? { euroExchangeRate: deleteField() } : {}),
        ...(!('euroBankName' in cleanInv) ? { euroBankName: deleteField() } : {}),
        ...(!('euroRateDate' in cleanInv) ? { euroRateDate: deleteField() } : {}),
        ...(!('rejectedByUid' in cleanInv) ? { rejectedByUid: deleteField() } : {}),
        ...(!('rejectedByName' in cleanInv) ? { rejectedByName: deleteField() } : {}),
        ...(!('rejectedAt' in cleanInv) ? { rejectedAt: deleteField() } : {}),
        ...(!('rejectedReason' in cleanInv) ? { rejectedReason: deleteField() } : {}),
        updatedAt: serverTimestamp(),
      });
    }
    const keptIds = new Set(items.map((item) => item.id));
    if (!isNew) {
      for (const removedId of removedItemIds) {
        if (removedId && !keptIds.has(removedId)) {
          batch.delete(doc(db, 'invoiceItems', removedId));
        }
      }
    }
    for (let idx = 0; idx < items.length; idx++) {
      batch.set(doc(db, 'invoiceItems', items[idx].id), cleanItems[idx]);
    }
    if (convertQuoteId) {
      batch.update(doc(db, 'quotes', convertQuoteId), {
        status: 'Converti en facture',
        convertedInvoiceId: invoice.id,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    let targetPath = `invoices/${invoice.id}`;
    let targetOp = isNew ? OperationType.CREATE : OperationType.UPDATE;
    let detail: string | undefined;

    if (isFirestorePermissionError(error) && db) {
      const firestoreDb = db;
      const invRef = doc(firestoreDb, 'invoices', invoice.id);
      try {
        const fbUid = auth?.currentUser?.uid;
        let userReadError: string | null = null;
        let quoteReadError: string | null = null;
        const [userSnap, quoteSnap] = await Promise.all([
          fbUid
            ? getDoc(doc(firestoreDb, 'users', fbUid)).catch((err) => {
                userReadError = err instanceof Error ? err.message : String(err);
                return null;
              })
            : Promise.resolve(null),
          convertQuoteId
            ? getDoc(doc(firestoreDb, 'quotes', convertQuoteId)).catch((err) => {
                quoteReadError = err instanceof Error ? err.message : String(err);
                return null;
              })
            : Promise.resolve(null),
        ]);
        const userDocData = userSnap
          ? userSnap.exists()
            ? (userSnap.data() as Record<string, unknown>)
            : null
          : undefined;
        const quoteDocData = quoteSnap
          ? quoteSnap.exists()
            ? (quoteSnap.data() as Record<string, unknown>)
            : null
          : undefined;

        const diag = diagnoseInvoiceWritePayloadsForRules({
          invoice: cleanInv,
          items: cleanItems,
          isNew,
          authUid: fbUid,
          emailVerified: auth?.currentUser?.emailVerified,
          userDoc: userDocData,
          userReadError,
          convertQuoteId,
          quoteDoc: quoteDocData,
          quoteReadError,
        });
        if (diag.failingPath) targetPath = diag.failingPath;
        if (diag.failingOperation) {
          targetOp = diag.failingOperation === 'update' ? OperationType.UPDATE : OperationType.CREATE;
        }
        if (diag.reasons.length > 0) {
          detail = diag.reasons.join(' ');
        } else if (isNew && userDocData?.role === 'super_admin') {
          let createdInvoice = false;
          const createdItemIds: string[] = [];
          let stepTrace = '';
          let stepFailed = false;

          try {
            await setDoc(invRef, {
              ...cleanInv,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            createdInvoice = true;
          } catch (invErr) {
            const msg = invErr instanceof Error ? invErr.message : String(invErr);
            stepFailed = true;
            stepTrace = `invCreate=refusé(${msg})`;
            targetPath = `invoices/${invoice.id}`;
            targetOp = OperationType.CREATE;
          }

          if (!stepFailed) {
            for (let idx = 0; idx < items.length; idx++) {
              try {
                await setDoc(doc(firestoreDb, 'invoiceItems', items[idx].id), cleanItems[idx]);
                createdItemIds.push(items[idx].id);
              } catch (itemErr) {
                const msg = itemErr instanceof Error ? itemErr.message : String(itemErr);
                stepFailed = true;
                stepTrace = `invCreate=ok,item[${idx}]Create=refusé(${msg})`;
                targetPath = `invoiceItems/${items[idx].id}`;
                targetOp = OperationType.CREATE;
                break;
              }
            }
          }

          if (!stepFailed && convertQuoteId) {
            try {
              await updateDoc(doc(firestoreDb, 'quotes', convertQuoteId), {
                status: 'Converti en facture',
                convertedInvoiceId: invoice.id,
                updatedAt: serverTimestamp(),
              });
            } catch (quoteErr) {
              const msg = quoteErr instanceof Error ? quoteErr.message : String(quoteErr);
              stepFailed = true;
              stepTrace = `invCreate=ok,items(${items.length})=ok,quoteConvert=refusé(${msg})`;
              targetPath = `quotes/${convertQuoteId}`;
              targetOp = OperationType.UPDATE;
            }
          }

          if (!stepFailed) {
            return;
          }

          for (const createdItemId of createdItemIds) {
            try {
              await deleteDoc(doc(firestoreDb, 'invoiceItems', createdItemId));
            } catch {
              // Nettoyage meilleur effort
            }
          }
          if (createdInvoice) {
            try {
              await deleteDoc(invRef);
            } catch {
              // Nettoyage meilleur effort
            }
          }

          const fingerprint = buildInvoiceWriteDiagnosticFingerprint({
            invoice: cleanInv,
            items: cleanItems,
            authUid: fbUid,
            userDoc: userDocData,
            quoteDoc: quoteDocData,
            stepTrace,
          });
          detail = `Écriture isolée bloquée sur ${targetPath} (${targetOp}). Base : ${activeFirebaseTarget.projectId} / ${activeFirebaseTarget.databaseId} (${activeFirebaseTarget.configSource}). [${fingerprint}]`;
        } else {
          let quoteProbeResult: string | undefined;
          if (
            convertQuoteId &&
            quoteDocData &&
            typeof quoteDocData.status === 'string' &&
            ['Brouillon', 'Envoyé', 'Accepté', 'Refusé', 'Expiré', 'Converti en facture'].includes(
              quoteDocData.status
            )
          ) {
            try {
              await updateDoc(doc(firestoreDb, 'quotes', convertQuoteId), {
                status: quoteDocData.status,
                updatedAt: serverTimestamp(),
              });
              quoteProbeResult = 'ok';
            } catch (probeErr) {
              const probeMsg = probeErr instanceof Error ? probeErr.message : String(probeErr);
              quoteProbeResult = `refusé (${probeMsg})`;
              targetPath = `quotes/${convertQuoteId}`;
              targetOp = OperationType.UPDATE;
            }
          }

          const fingerprint = buildInvoiceWriteDiagnosticFingerprint({
            invoice: cleanInv,
            items: cleanItems,
            authUid: fbUid,
            userDoc: userDocData,
            quoteDoc: quoteDocData,
            quoteProbeResult,
          });

          if (quoteProbeResult && quoteProbeResult.startsWith('refusé')) {
            const fullQuoteIssues = quoteDocData
              ? diagnoseQuoteDocForFullQuoteRule(quoteDocData)
              : [];
            const legacyHint =
              fullQuoteIssues.length > 0
                ? ` Anomalies schéma complet du devis : ${fullQuoteIssues.join(', ')}.`
                : '';
            detail = `La mise à jour du devis quotes/${convertQuoteId} a été refusée par Firestore.${legacyHint} Base : ${activeFirebaseTarget.projectId} / ${activeFirebaseTarget.databaseId} (${activeFirebaseTarget.configSource}). [${fingerprint}]`;
          } else {
            const scopeNote = quoteProbeResult === 'ok'
              ? 'La mise à jour du devis seul est autorisée ; le blocage vient de invoices ou invoiceItems.'
              : 'Les données locales respectent le schéma attendu.';
            detail = `${scopeNote} Base : ${activeFirebaseTarget.projectId} / ${activeFirebaseTarget.databaseId} (${activeFirebaseTarget.configSource}). [${fingerprint}]`;
          }
        }
      } catch {
        // Diagnostic non bloquant
      }
    }

    handleFirestoreError(error, targetOp, targetPath, detail);
  }
}

export async function recordPaymentAndUpdateInvoice(
  payment: Payment,
  updatedInvoice: Invoice
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    const batch = writeBatch(db);
    const payRef = doc(db, 'payments', payment.id);
    const cleanPay: Record<string, unknown> = { ...payment };
    delete cleanPay.createdAt;
    batch.set(payRef, {
      ...cleanPay,
      createdAt: serverTimestamp(),
    });
    const invRef = doc(db, 'invoices', updatedInvoice.id);
    batch.update(invRef, {
      paidAmount: updatedInvoice.paidAmount,
      remainingAmount: updatedInvoice.remainingAmount,
      status: updatedInvoice.status,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `payments/${payment.id}`);
  }
}

export async function updatePaymentAndInvoice(
  payment: Pick<Payment, 'id' | 'paymentDate' | 'paymentMethod' | 'reference' | 'notes'>
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  try {
    const payRef = doc(db, 'payments', payment.id);
    await updateDoc(payRef, {
      paymentDate: payment.paymentDate,
      paymentMethod: payment.paymentMethod,
      reference: payment.reference,
      notes: payment.notes,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `payments/${payment.id}`);
  }
}

async function commitBatchOps(
  ops: Array<(batch: ReturnType<typeof writeBatch>) => void>
): Promise<void> {
  if (!db || ops.length === 0) return;
  const CHUNK_SIZE = 450;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      op(batch);
    }
    await batch.commit();
  }
}

export async function deleteQuoteWithCascade(
  quoteId: string,
  fallbackItemIds: string[] = []
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const firestoreDb = db;
  try {
    const [itemsSnap, linkedInvoicesSnap] = await Promise.all([
      getDocs(query(collection(firestoreDb, 'quoteItems'), where('quoteId', '==', quoteId))),
      getDocs(query(collection(firestoreDb, 'invoices'), where('quoteId', '==', quoteId))),
    ]);

    const itemIds = new Set<string>(fallbackItemIds.filter(Boolean));
    for (const d of itemsSnap.docs) itemIds.add(d.id);

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const itemId of itemIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'quoteItems', itemId)));
    }
    for (const invDoc of linkedInvoicesSnap.docs) {
      ops.push((batch) =>
        batch.update(doc(firestoreDb, 'invoices', invDoc.id), {
          quoteId: deleteField(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    ops.push((batch) => batch.delete(doc(firestoreDb, 'quotes', quoteId)));

    await commitBatchOps(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `quotes/${quoteId}`);
  }
}

export async function deleteInvoiceWithCascade(
  invoiceId: string,
  fallback?: {
    itemIds?: string[];
    paymentIds?: string[];
    notificationIds?: string[];
  }
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const firestoreDb = db;
  try {
    const [itemsSnap, paymentsSnap, notificationsSnap, convertedQuotesSnap, depositConsumersSnap] =
      await Promise.all([
        getDocs(query(collection(firestoreDb, 'invoiceItems'), where('invoiceId', '==', invoiceId))),
        getDocs(query(collection(firestoreDb, 'payments'), where('invoiceId', '==', invoiceId))),
        getDocs(query(collection(firestoreDb, 'notifications'), where('invoiceId', '==', invoiceId))),
        getDocs(query(collection(firestoreDb, 'quotes'), where('convertedInvoiceId', '==', invoiceId))),
        getDocs(
          query(collection(firestoreDb, 'invoices'), where('deductedDepositInvoiceId', '==', invoiceId))
        ),
      ]);

    const itemIds = new Set<string>((fallback?.itemIds ?? []).filter(Boolean));
    for (const d of itemsSnap.docs) itemIds.add(d.id);

    const paymentIds = new Set<string>((fallback?.paymentIds ?? []).filter(Boolean));
    for (const d of paymentsSnap.docs) paymentIds.add(d.id);

    const notificationIds = new Set<string>((fallback?.notificationIds ?? []).filter(Boolean));
    for (const d of notificationsSnap.docs) notificationIds.add(d.id);

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const itemId of itemIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'invoiceItems', itemId)));
    }
    for (const payId of paymentIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'payments', payId)));
    }
    for (const notifId of notificationIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'notifications', notifId)));
    }
    for (const quoteDoc of convertedQuotesSnap.docs) {
      const qData = quoteDoc.data();
      const updatePayload: Record<string, unknown> = {
        convertedInvoiceId: deleteField(),
        updatedAt: serverTimestamp(),
      };
      if (qData.status === 'Converti en facture') {
        updatePayload.status = 'Accepté';
      }
      ops.push((batch) => batch.update(doc(firestoreDb, 'quotes', quoteDoc.id), updatePayload));
    }
    for (const consumerDoc of depositConsumersSnap.docs) {
      if (consumerDoc.id === invoiceId) continue;
      ops.push((batch) =>
        batch.update(doc(firestoreDb, 'invoices', consumerDoc.id), {
          deductedDepositInvoiceId: deleteField(),
          updatedAt: serverTimestamp(),
        })
      );
    }
    ops.push((batch) => batch.delete(doc(firestoreDb, 'invoices', invoiceId)));

    await commitBatchOps(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `invoices/${invoiceId}`);
  }
}

// --- Existing Prospect, Action, Deal, Entity, User, Tag, Settings, AuditLog ---
export async function saveProspectDoc(
  prospect: Prospect,
  isNew: boolean
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'prospects', prospect.id);
  const clean = sanitizeProspectForWrite(prospect);

  const writeAttempt = async () => {
    if (isNew) {
      await setDoc(ref, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        lastActivityAt: serverTimestamp(),
      });
    } else {
      const updatePayload: Record<string, unknown> = {
        ...clean,
        updatedAt: serverTimestamp(),
      };
      for (const field of OPTIONAL_PROSPECT_STRING_FIELDS) {
        if (!(field in clean)) {
          updatePayload[field] = deleteField();
        }
      }
      await updateDoc(ref, updatePayload);
    }
  };

  try {
    if (auth?.currentUser?.emailVerified) {
      try {
        const tokenRes = await auth.currentUser.getIdTokenResult();
        if (tokenRes.claims.email_verified !== true) {
          await auth.currentUser.getIdToken(true);
        }
      } catch {
        // Proceed with write attempt; catch block will diagnose if needed.
      }
    }
    await writeAttempt();
  } catch (error) {
    let detail: string | undefined;
    if (isFirestorePermissionError(error)) {
      const fbUser = auth?.currentUser;
      if (fbUser?.emailVerified) {
        try {
          const tokenRes = await fbUser.getIdTokenResult();
          if (tokenRes.claims.email_verified !== true) {
            await fbUser.getIdToken(true);
            await writeAttempt();
            return;
          }
        } catch (retryError) {
          if (!isFirestorePermissionError(retryError)) {
            handleFirestoreError(
              retryError,
              isNew ? OperationType.CREATE : OperationType.UPDATE,
              `prospects/${prospect.id}`
            );
          }
        }
      }

      let tokenEmailVerified: boolean | null = null;
      let tokenReadError: string | null = null;
      let userDocData: Record<string, unknown> | null | undefined;
      let userReadError: string | null = null;
      if (fbUser) {
        try {
          const tokenRes = await fbUser.getIdTokenResult();
          tokenEmailVerified = tokenRes.claims.email_verified === true;
        } catch (tErr) {
          tokenEmailVerified = null;
          tokenReadError = tErr instanceof Error ? tErr.message : String(tErr);
        }
        try {
          const userSnap = await getDocFromServer(doc(db, 'users', fbUser.uid));
          userDocData = userSnap.exists()
            ? (userSnap.data() as Record<string, unknown>)
            : null;
        } catch (uErr) {
          userReadError = uErr instanceof Error ? uErr.message : String(uErr);
        }
      }
      const reasons = diagnoseProspectWriteForRules({
        payload: clean,
        isNew,
        authUid: fbUser?.uid ?? null,
        emailVerified: fbUser?.emailVerified ?? null,
        tokenEmailVerified,
        userDoc: userDocData,
        userReadError,
      });
      if (reasons.length > 0) {
        detail = reasons.join(' ');
      } else {
        const fp = buildProspectWriteDiagnosticFingerprint({
          payload: clean,
          isNew,
          authUid: fbUser?.uid ?? null,
          emailVerified: fbUser?.emailVerified ?? null,
          tokenEmailVerified,
          tokenReadError,
          userDoc: userDocData,
        });
        detail = `Base : ${activeFirebaseTarget.projectId} / ${activeFirebaseTarget.databaseId} (${activeFirebaseTarget.configSource}). [${fp}]`;
      }
    }
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `prospects/${prospect.id}`,
      detail
    );
  }
}

export async function deleteProspectDoc(prospectId: string): Promise<void> {
  return deleteCollectionDoc('prospects', prospectId);
}

export async function saveActionDoc(
  action: CrmAction,
  isNew: boolean,
  updateProspectLastActivity = false
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const actionRef = doc(db, 'actions', action.id);
  const clean: Record<string, unknown> = { ...action };
  delete clean.createdAt;
  delete clean.updatedAt;
  for (const k of Object.keys(clean)) {
    if (clean[k] === undefined) delete clean[k];
  }
  try {
    const batch = writeBatch(db);
    if (isNew) {
      batch.set(actionRef, {
        ...clean,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(actionRef, {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    }
    if (updateProspectLastActivity && action.prospectId) {
      const prospectRef = doc(db, 'prospects', action.prospectId);
      batch.update(prospectRef, {
        lastActivityAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `actions/${action.id}`
    );
  }
}

export const saveDealDoc = (deal: Deal, isNew: boolean) =>
  saveStandardDoc('opportunities', deal, isNew);

export async function saveEntityDoc(entity: CrmEntity, isNew: boolean): Promise<void> {
  const normalized: CrmEntity = {
    ...entity,
    slug: (entity.slug || entity.id).trim() || entity.id,
    name: entity.name.trim(),
    description: (entity.description ?? '').trim(),
    color: (entity.color || '#19283E').trim(),
    logoUrl: (entity.logoUrl ?? '').trim(),
    active: Boolean(entity.active),
  };
  await saveStandardDoc('entities', normalized, isNew);

  // Si la collection entities vient d'être initialisée via l'édition d'une entité par défaut,
  // crée aussi les autres entités par défaut manquantes pour qu'elles restent visibles.
  if (db) {
    try {
      const existingIds = await getExistingDocIds('entities');
      const missingDefaults = DEFAULT_ENTITIES.filter(
        (def) => def.id !== normalized.id && !existingIds.has(def.id)
      );
      if (missingDefaults.length > 0) {
        const batch = writeBatch(db);
        for (const def of missingDefaults) {
          const { createdAt: _c, updatedAt: _u, ...rest } = def;
          batch.set(doc(db, 'entities', def.id), {
            ...rest,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
    } catch {
      // Non bloquant : l'entité modifiée a déjà été enregistrée
    }
  }
}

export async function createUserDoc(user: UserProfile): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'users', user.uid);
  const clean = sanitizeUserProfileForWrite(user);
  try {
    await setDoc(ref, {
      ...clean,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}`);
  }
}

export async function updateUserDoc(user: UserProfile): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const docId = ((user as UserProfile & { id?: string }).id || user.uid || '').trim();
  if (!docId) throw new Error('Identifiant utilisateur manquant.');
  const ref = doc(db, 'users', docId);
  const clean = sanitizeUserProfileForWrite(user);
  let effectiveOp = OperationType.UPDATE;
  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      effectiveOp = OperationType.CREATE;
      await setDoc(ref, {
        ...clean,
        uid: (clean.uid as string) || docId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existingData = existingSnap.data() as Record<string, unknown>;
      const rawCreatedAt = existingData.createdAt;
      const isFirestoreTimestamp =
        rawCreatedAt instanceof Timestamp ||
        (typeof rawCreatedAt === 'object' &&
          rawCreatedAt !== null &&
          'toDate' in rawCreatedAt &&
          typeof (rawCreatedAt as { toDate?: unknown }).toDate === 'function');
      const existingUid =
        typeof existingData.uid === 'string' && existingData.uid.trim().length > 0
          ? existingData.uid.trim()
          : docId;

      await setDoc(ref, {
        ...clean,
        uid: existingUid,
        createdAt: isFirestoreTimestamp ? rawCreatedAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, effectiveOp, `users/${docId}`);
  }
}

export async function deleteUserDoc(
  docId: string,
  uid?: string,
  email?: string
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const database = db;
  const targetDocIds = new Set<string>();
  if (docId.trim()) targetDocIds.add(docId.trim());
  if (uid && uid.trim()) targetDocIds.add(uid.trim());

  try {
    const uidToQuery = (uid || docId).trim();
    if (uidToQuery) {
      const byUidSnap = await getDocs(
        query(collection(database, 'users'), where('uid', '==', uidToQuery))
      );
      byUidSnap.docs.forEach((d) => targetDocIds.add(d.id));
    }

    const cleanEmail = email?.trim();
    if (cleanEmail) {
      const byEmailSnap = await getDocs(
        query(collection(database, 'users'), where('email', '==', cleanEmail))
      );
      byEmailSnap.docs.forEach((d) => targetDocIds.add(d.id));
    }

    const batch = writeBatch(database);
    for (const id of targetDocIds) {
      batch.delete(doc(database, 'users', id));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${docId}`);
  }
}

export async function saveTagDoc(tag: CrmTag, isNew: boolean): Promise<void> {
  await saveStandardDoc('tags', tag, isNew);
  await seedMissingCollectionDefaults('tags', DEFAULT_TAGS, tag.id, (def) => {
    const { createdAt: _c, updatedAt: _u, ...rest } = def;
    return {
      ...rest,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  });
}

export async function deleteTagDoc(tagId: string): Promise<void> {
  await seedMissingCollectionDefaults('tags', DEFAULT_TAGS, tagId, (def) => {
    const { createdAt: _c, updatedAt: _u, ...rest } = def;
    return {
      ...rest,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
  });
  await deleteCollectionDoc('tags', tagId);
}

export async function saveSettingsDoc(settings: CrmSettings): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'settings', settings.id);
  const { updatedAt: _u, ...rest } = settings;
  const clean: Record<string, unknown> = { ...rest };
  for (const k of Object.keys(clean)) {
    if (clean[k] === undefined) delete clean[k];
  }
  try {
    await setDoc(ref, {
      ...clean,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `settings/${settings.id}`);
  }
}

export async function renameProductCatalogFieldDoc(params: {
  field: 'folder' | 'category';
  newValue: string;
  productIds: string[];
  settings: CrmSettings;
}): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const database = db;
  const { updatedAt: _u, ...restSettings } = params.settings;
  const cleanSettings: Record<string, unknown> = { ...restSettings };
  for (const k of Object.keys(cleanSettings)) {
    if (cleanSettings[k] === undefined) delete cleanSettings[k];
  }

  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    ops.push((batch) => {
      batch.set(doc(database, 'settings', params.settings.id), {
        ...cleanSettings,
        updatedAt: serverTimestamp(),
      });
    });

    for (const productId of params.productIds) {
      ops.push((batch) => {
        batch.update(doc(database, 'products', productId), {
          [params.field]: params.newValue,
          updatedAt: serverTimestamp(),
        });
      });
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(database);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(batch);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `settings/${params.settings.id}`);
  }
}

export async function appendAuditLog(log: AuditLog): Promise<void> {
  if (!db) return;
  const ref = doc(db, 'auditLogs', log.id);
  const { createdAt: _c, ...rest } = log;
  try {
    await setDoc(ref, {
      ...rest,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `auditLogs/${log.id}`);
  }
}

export async function saveNotificationDoc(notification: CrmNotification): Promise<void> {
  if (!db) return;
  const ref = doc(db, 'notifications', notification.id);
  const clean = sanitizeNotificationForWrite(notification);
  try {
    await setDoc(ref, {
      ...clean,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `notifications/${notification.id}`);
  }
}

export async function markNotificationReadDoc(
  notificationId: string,
  readByUids: string[]
): Promise<void> {
  if (!db) return;
  const ref = doc(db, 'notifications', notificationId);
  try {
    await updateDoc(ref, { readByUids });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

async function getExistingDocIds(collectionName: string): Promise<Set<string>> {
  if (!db) return new Set();
  const snap = await getDocs(collection(db, collectionName));
  return new Set(snap.docs.map((d) => d.id));
}

export async function seedFirestoreDatabase(currentUid: string): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const database = db;
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    const queueIfMissing = async <T extends { id: string }>(
      collectionName: string,
      items: T[],
      mapPayload: (item: T) => Record<string, unknown>
    ) => {
      const existingIds = await getExistingDocIds(collectionName);
      for (const item of items) {
        if (existingIds.has(item.id)) continue;
        ops.push((batch) => {
          batch.set(doc(database, collectionName, item.id), mapPayload(item));
        });
      }
    };

    await queueIfMissing('entities', DEFAULT_ENTITIES, (entity) => {
      const { createdAt: _c, updatedAt: _u, ...rest } = entity;
      return { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    });

    await queueIfMissing('legalSettings', DEFAULT_LEGAL_SETTINGS, (legal) => {
      const { updatedAt: _u, ...rest } = legal;
      return { ...rest, updatedAt: serverTimestamp() };
    });

    await queueIfMissing('numberingCounters', DEFAULT_NUMBERING_COUNTERS, (cnt) => {
      const { updatedAt: _u, ...rest } = cnt;
      return { ...rest, updatedAt: serverTimestamp() };
    });

    await queueIfMissing('integrations', DEFAULT_INTEGRATIONS, (intItem) => {
      const { updatedAt: _u, ...rest } = intItem;
      return { ...rest, updatedAt: serverTimestamp() };
    });

    await queueIfMissing('pipelines', DEFAULT_PIPELINES, (pipeline) => {
      const { createdAt: _c, updatedAt: _u, ...rest } = pipeline;
      return { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    });

    await queueIfMissing('pipelineStages', DEFAULT_PIPELINE_STAGES, (stage) => {
      const { createdAt: _c, updatedAt: _u, ...rest } = stage;
      return { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    });

    await queueIfMissing('tags', DEFAULT_TAGS, (tag) => {
      const { createdAt: _c, updatedAt: _u, ...rest } = tag;
      return { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    });

    await queueIfMissing('formalityPacks', DEFAULT_FORMALITY_PACKS, (pack) => {
      const { createdAt: _c, updatedAt: _u, ...rest } = pack;
      return { ...rest, createdAt: serverTimestamp(), updatedAt: serverTimestamp() };
    });

    await queueIfMissing('formalityAdminFees', DEFAULT_FORMALITY_ADMIN_FEES, (fee) => {
      const { updatedAt: _u, ...rest } = fee;
      return { ...rest, updatedAt: serverTimestamp() };
    });

    await queueIfMissing('formalityDocuments', DEFAULT_FORMALITY_DOCUMENTS, (docItem) => {
      const { updatedAt: _u, ...rest } = docItem;
      return { ...rest, updatedAt: serverTimestamp() };
    });

    const existingSettings = await getExistingDocIds('settings');
    if (!existingSettings.has('global')) {
      ops.push((batch) => {
        batch.set(doc(database, 'settings', 'global'), {
          id: 'global',
          scope: 'global',
          defaultCurrency: 'MGA',
          defaultProspectView: 'table',
          updatedByUid: currentUid,
          updatedAt: serverTimestamp(),
        });
      });
    }

    const CHUNK_SIZE = 400;
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const batch = writeBatch(database);
      for (const applyOp of ops.slice(i, i + CHUNK_SIZE)) {
        applyOp(batch);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'seedFirestoreDatabase');
  }
}

// --- Formalités Administratives & Documents à fournir (Arena Business Center) ---
function sanitizeFormalityPackPayload(pack: FormalityPack): FormalityPack {
  return {
    ...pack,
    entityId: (pack.entityId || 'arena-business-center').trim(),
    title: pack.title.trim().slice(0, 200),
    legalForm: pack.legalForm.trim().slice(0, 60),
    defaultCapital: Math.max(0, Number(pack.defaultCapital) || 0),
    notes: (pack.notes ?? '').trim().slice(0, 2000),
    withDomiciliation: Boolean(pack.withDomiciliation),
    active: Boolean(pack.active),
  };
}

export const saveFormalityPackDoc = (pack: FormalityPack, isNew: boolean) =>
  saveStandardDoc('formalityPacks', sanitizeFormalityPackPayload(pack), isNew, true);

export async function saveFormalityAdminFeeDoc(
  fee: FormalityAdminFee,
  isNew: boolean
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const ref = doc(db, 'formalityAdminFees', fee.id);
  const isPct = fee.calculationMode === 'capital_percentage';
  const clean: Record<string, unknown> = {
    id: fee.id,
    packId: fee.packId,
    entityId: (fee.entityId || 'arena-business-center').trim(),
    category: fee.category === 'specific' ? 'specific' : 'base',
    label: fee.label.trim().slice(0, 300),
    quantity: Math.max(1, Number(fee.quantity) || 1),
    calculationMode: isPct ? 'capital_percentage' : 'fixed',
    unitRate: Math.max(0, Number(fee.unitRate) || 0),
    amount: Math.max(0, Number(fee.amount) || 0),
    conditions: (fee.conditions ?? '').trim().slice(0, 300),
    orderIndex: Math.max(0, Number(fee.orderIndex) || 0),
  };
  if (isPct) {
    clean.ratePercentage = Math.max(0, Math.min(100, Number(fee.ratePercentage) || 0));
    clean.minimumAmount = Math.max(0, Number(fee.minimumAmount) || 0);
  }
  let effectiveOp: OperationType = isNew ? OperationType.CREATE : OperationType.UPDATE;
  try {
    let shouldCreate = isNew;
    if (!shouldCreate) {
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        shouldCreate = true;
        effectiveOp = OperationType.CREATE;
      }
    }
    if (shouldCreate) {
      await setDoc(ref, {
        ...clean,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ...clean,
        ...(!isPct ? { ratePercentage: deleteField(), minimumAmount: deleteField() } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, effectiveOp, `formalityAdminFees/${fee.id}`);
  }
}

export const saveFormalityDocumentDoc = (docItem: FormalityDocumentItem, isNew: boolean) =>
  saveStandardDoc(
    'formalityDocuments',
    {
      id: docItem.id,
      packId: docItem.packId,
      entityId: (docItem.entityId || 'arena-business-center').trim(),
      category: docItem.category === 'specific' ? 'specific' : 'base',
      label: docItem.label.trim().slice(0, 300),
      quantity: Math.max(1, Number(docItem.quantity) || 1),
      observations: (docItem.observations ?? '').trim().slice(0, 500),
      conditions: (docItem.conditions ?? '').trim().slice(0, 300),
      orderIndex: Math.max(0, Number(docItem.orderIndex) || 0),
      updatedAt: docItem.updatedAt,
    },
    isNew,
    false
  );

export const deleteFormalityAdminFeeDoc = (feeId: string) =>
  deleteCollectionDoc('formalityAdminFees', feeId);

export const deleteFormalityDocumentDoc = (docId: string) =>
  deleteCollectionDoc('formalityDocuments', docId);

export async function deleteFormalityPackWithCascade(
  packId: string,
  fallbackFeeIds: string[] = [],
  fallbackDocIds: string[] = []
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  const firestoreDb = db;
  try {
    const [feesSnap, docsSnap] = await Promise.all([
      getDocs(query(collection(firestoreDb, 'formalityAdminFees'), where('packId', '==', packId))),
      getDocs(query(collection(firestoreDb, 'formalityDocuments'), where('packId', '==', packId))),
    ]);

    const feeIds = new Set<string>(fallbackFeeIds.filter(Boolean));
    feesSnap.docs.forEach((d) => feeIds.add(d.id));

    const docIds = new Set<string>(fallbackDocIds.filter(Boolean));
    docsSnap.docs.forEach((d) => docIds.add(d.id));

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
    for (const feeId of feeIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'formalityAdminFees', feeId)));
    }
    for (const docId of docIds) {
      ops.push((batch) => batch.delete(doc(firestoreDb, 'formalityDocuments', docId)));
    }
    ops.push((batch) => batch.delete(doc(firestoreDb, 'formalityPacks', packId)));

    await commitBatchOps(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `formalityPacks/${packId}`);
  }
}

export async function saveFormalityBundlesBatch(
  bundles: ParsedCsvPackBundle[],
  skipExistingPacks = false
): Promise<number> {
  if (!db) throw new Error('Firestore non initialisé.');
  const firestoreDb = db;
  try {
    const existingPackIds = skipExistingPacks
      ? await getExistingDocIds('formalityPacks')
      : new Set<string>();
    let addedPackCount = 0;

    for (const bundle of bundles) {
      if (skipExistingPacks && existingPackIds.has(bundle.pack.id)) {
        continue;
      }
      addedPackCount += 1;
      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      const cleanPack = sanitizeFormalityPackPayload(bundle.pack);
      const { createdAt: _c, updatedAt: _u, ...packRest } = cleanPack;
      ops.push((batch) =>
        batch.set(doc(firestoreDb, 'formalityPacks', cleanPack.id), {
          ...packRest,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );

      for (const fee of bundle.fees) {
        const isPct = fee.calculationMode === 'capital_percentage';
        const feePayload: Record<string, unknown> = {
          id: fee.id,
          packId: cleanPack.id,
          entityId: (fee.entityId || cleanPack.entityId || 'arena-business-center').trim(),
          category: fee.category === 'specific' ? 'specific' : 'base',
          label: fee.label.trim().slice(0, 300),
          quantity: Math.max(1, Number(fee.quantity) || 1),
          calculationMode: isPct ? 'capital_percentage' : 'fixed',
          unitRate: Math.max(0, Number(fee.unitRate) || 0),
          amount: Math.max(0, Number(fee.amount) || 0),
          conditions: (fee.conditions ?? '').trim().slice(0, 300),
          orderIndex: Math.max(0, Number(fee.orderIndex) || 0),
          updatedAt: serverTimestamp(),
        };
        if (isPct) {
          feePayload.ratePercentage = Math.max(0, Math.min(100, Number(fee.ratePercentage) || 0));
          feePayload.minimumAmount = Math.max(0, Number(fee.minimumAmount) || 0);
        }
        ops.push((batch) =>
          batch.set(doc(firestoreDb, 'formalityAdminFees', fee.id), feePayload)
        );
      }

      for (const docItem of bundle.documents) {
        ops.push((batch) =>
          batch.set(doc(firestoreDb, 'formalityDocuments', docItem.id), {
            id: docItem.id,
            packId: cleanPack.id,
            entityId: (docItem.entityId || cleanPack.entityId || 'arena-business-center').trim(),
            category: docItem.category === 'specific' ? 'specific' : 'base',
            label: docItem.label.trim().slice(0, 300),
            quantity: Math.max(1, Number(docItem.quantity) || 1),
            observations: (docItem.observations ?? '').trim().slice(0, 500),
            conditions: (docItem.conditions ?? '').trim().slice(0, 300),
            orderIndex: Math.max(0, Number(docItem.orderIndex) || 0),
            updatedAt: serverTimestamp(),
          })
        );
      }

      await commitBatchOps(ops);
    }

    return addedPackCount;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'formalityPacks');
  }
}

export async function appendFormalityItemsBatch(
  fees: FormalityAdminFee[],
  documents: FormalityDocumentItem[]
): Promise<void> {
  if (!db) throw new Error('Firestore non initialisé.');
  if (fees.length === 0 && documents.length === 0) return;
  const firestoreDb = db;
  try {
    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const fee of fees) {
      const isPct = fee.calculationMode === 'capital_percentage';
      const feePayload: Record<string, unknown> = {
        id: fee.id,
        packId: fee.packId,
        entityId: (fee.entityId || 'arena-business-center').trim(),
        category: fee.category === 'specific' ? 'specific' : 'base',
        label: fee.label.trim().slice(0, 300),
        quantity: Math.max(1, Number(fee.quantity) || 1),
        calculationMode: isPct ? 'capital_percentage' : 'fixed',
        unitRate: Math.max(0, Number(fee.unitRate) || 0),
        amount: Math.max(0, Number(fee.amount) || 0),
        conditions: (fee.conditions ?? '').trim().slice(0, 300),
        orderIndex: Math.max(0, Number(fee.orderIndex) || 0),
        updatedAt: serverTimestamp(),
      };
      if (isPct) {
        feePayload.ratePercentage = Math.max(0, Math.min(100, Number(fee.ratePercentage) || 0));
        feePayload.minimumAmount = Math.max(0, Number(fee.minimumAmount) || 0);
      }
      ops.push((batch) => batch.set(doc(firestoreDb, 'formalityAdminFees', fee.id), feePayload));
    }

    for (const docItem of documents) {
      ops.push((batch) =>
        batch.set(doc(firestoreDb, 'formalityDocuments', docItem.id), {
          id: docItem.id,
          packId: docItem.packId,
          entityId: (docItem.entityId || 'arena-business-center').trim(),
          category: docItem.category === 'specific' ? 'specific' : 'base',
          label: docItem.label.trim().slice(0, 300),
          quantity: Math.max(1, Number(docItem.quantity) || 1),
          observations: (docItem.observations ?? '').trim().slice(0, 500),
          conditions: (docItem.conditions ?? '').trim().slice(0, 300),
          orderIndex: Math.max(0, Number(docItem.orderIndex) || 0),
          updatedAt: serverTimestamp(),
        })
      );
    }

    await commitBatchOps(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'formalityAdminFees');
  }
}

export async function upsertFormalityBundlesBatch(
  bundles: ParsedCsvPackBundle[],
  existingPacks: FormalityPack[]
): Promise<{ added: number; updated: number }> {
  if (!db) throw new Error('Firestore non initialisé.');
  const firestoreDb = db;
  let added = 0;
  let updated = 0;
  const workingExisting = [...existingPacks];

  try {
    for (const bundle of bundles) {
      const matched = findMatchingFormalityPack(bundle.pack, workingExisting);
      if (!matched) {
        added += 1;
        await saveFormalityBundlesBatch([bundle], false);
        workingExisting.push(bundle.pack);
        continue;
      }

      updated += 1;
      const targetPackId = matched.id;
      const cleanPack = sanitizeFormalityPackPayload({ ...bundle.pack, id: targetPackId });
      const { id: _id, entityId: _eid, createdAt: _c, updatedAt: _u, ...updatableFields } = cleanPack;

      const [oldFeesSnap, oldDocsSnap] = await Promise.all([
        getDocs(query(collection(firestoreDb, 'formalityAdminFees'), where('packId', '==', targetPackId))),
        getDocs(query(collection(firestoreDb, 'formalityDocuments'), where('packId', '==', targetPackId))),
      ]);

      const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];
      oldFeesSnap.docs.forEach((d) =>
        ops.push((batch) => batch.delete(doc(firestoreDb, 'formalityAdminFees', d.id)))
      );
      oldDocsSnap.docs.forEach((d) =>
        ops.push((batch) => batch.delete(doc(firestoreDb, 'formalityDocuments', d.id)))
      );

      ops.push((batch) =>
        batch.update(doc(firestoreDb, 'formalityPacks', targetPackId), {
          ...updatableFields,
          updatedAt: serverTimestamp(),
        })
      );

      const uniqueTag = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      bundle.fees.forEach((fee, idx) => {
        const feeId = `form-fee-${uniqueTag}-${idx + 1}`;
        const isPct = fee.calculationMode === 'capital_percentage';
        const feePayload: Record<string, unknown> = {
          id: feeId,
          packId: targetPackId,
          entityId: matched.entityId,
          category: fee.category === 'specific' ? 'specific' : 'base',
          label: fee.label.trim().slice(0, 300),
          quantity: Math.max(1, Number(fee.quantity) || 1),
          calculationMode: isPct ? 'capital_percentage' : 'fixed',
          unitRate: Math.max(0, Number(fee.unitRate) || 0),
          amount: Math.max(0, Number(fee.amount) || 0),
          conditions: (fee.conditions ?? '').trim().slice(0, 300),
          orderIndex: idx,
          updatedAt: serverTimestamp(),
        };
        if (isPct) {
          feePayload.ratePercentage = Math.max(0, Math.min(100, Number(fee.ratePercentage) || 0));
          feePayload.minimumAmount = Math.max(0, Number(fee.minimumAmount) || 0);
        }
        ops.push((batch) => batch.set(doc(firestoreDb, 'formalityAdminFees', feeId), feePayload));
      });

      bundle.documents.forEach((docItem, idx) => {
        const docId = `form-doc-${uniqueTag}-${idx + 1}`;
        ops.push((batch) =>
          batch.set(doc(firestoreDb, 'formalityDocuments', docId), {
            id: docId,
            packId: targetPackId,
            entityId: matched.entityId,
            category: docItem.category === 'specific' ? 'specific' : 'base',
            label: docItem.label.trim().slice(0, 300),
            quantity: Math.max(1, Number(docItem.quantity) || 1),
            observations: (docItem.observations ?? '').trim().slice(0, 500),
            conditions: (docItem.conditions ?? '').trim().slice(0, 300),
            orderIndex: idx,
            updatedAt: serverTimestamp(),
          })
        );
      });

      await commitBatchOps(ops);
    }

    return { added, updated };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'formalityPacks');
  }
}

export async function seedDefaultFormalitiesFirestore(): Promise<number> {
  const bundles: ParsedCsvPackBundle[] = DEFAULT_FORMALITY_PACKS.map((pack) => ({
    pack,
    fees: DEFAULT_FORMALITY_ADMIN_FEES.filter((f) => f.packId === pack.id),
    documents: DEFAULT_FORMALITY_DOCUMENTS.filter((d) => d.packId === pack.id),
  }));
  return saveFormalityBundlesBatch(bundles, true);
}

