import type {
  ActionStatus,
  CrmAction,
  CrmEntity,
  Deal,
  EntityScope,
  PipelineStage,
  Product,
  Prospect,
  UserProfile,
} from '../types';

export function sanitizeSafeHttpUrl(url?: string | null): string | undefined {
  const trimmed = url?.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function normalizeOptionalHttpUrl(url?: string | null): string {
  const trimmed = url?.trim() ?? '';
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return sanitizeSafeHttpUrl(trimmed) ?? trimmed;
  }
  return `https://${trimmed}`;
}

const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;

export function sanitizeSafeImageSrc(src?: string | null): string | undefined {
  const trimmed = src?.trim();
  if (!trimmed) return undefined;
  if (SAFE_RASTER_DATA_URL_RE.test(trimmed)) {
    return trimmed;
  }
  if (/^(?:\.?\/)?assets\/[a-zA-Z0-9_./-]+$/.test(trimmed)) {
    return trimmed;
  }
  return sanitizeSafeHttpUrl(trimmed);
}

export type FirestoreConnectionStatus = 'checking' | 'connected' | 'offline';

export function shouldShowDemoModeOption(params: {
  firebaseAvailable: boolean;
  firestoreConnectionStatus: FirestoreConnectionStatus;
  firestoreOffline: boolean;
  authConnectionError: string | null;
}): boolean {
  if (!params.firebaseAvailable) return true;
  if (params.firestoreOffline || Boolean(params.authConnectionError)) return true;
  if (params.firestoreConnectionStatus === 'offline') return true;
  return false;
}

export type UserAccessDeniedReason = 'deleted_or_unauthorized' | 'suspended';

export interface ResolvedUserProfileResult {
  needsUpdate: boolean;
  accessDeniedReason?: UserAccessDeniedReason;
  profile: UserProfile;
}

export function resolveAuthorizedUserProfile(
  uid: string,
  email: string,
  displayName: string,
  existingProfile: UserProfile | null,
  allEntityIds: string[]
): ResolvedUserProfileResult {
  const cleanEmail = email.trim();

  if (!existingProfile) {
    return {
      needsUpdate: false,
      accessDeniedReason: 'deleted_or_unauthorized',
      profile: {
        uid,
        email: cleanEmail,
        displayName: displayName.trim() || cleanEmail.split('@')[0] || 'Utilisateur',
        role: 'reader',
        entityIds: [],
        active: false,
        createdAt: '',
        updatedAt: '',
      },
    };
  }

  if (existingProfile.active === false) {
    return {
      needsUpdate: false,
      accessDeniedReason: 'suspended',
      profile: existingProfile,
    };
  }

  const isActiveSuperAdmin =
    existingProfile.role === 'super_admin' && existingProfile.active;

  if (!isActiveSuperAdmin) {
    return {
      needsUpdate: false,
      profile: existingProfile,
    };
  }

  const existingEntities = Array.isArray(existingProfile.entityIds)
    ? existingProfile.entityIds
    : [];
  const missingEntity = allEntityIds.some((id) => !existingEntities.includes(id));

  if (!missingEntity) {
    return {
      needsUpdate: false,
      profile: existingProfile,
    };
  }

  const mergedEntities = Array.from(new Set([...allEntityIds, ...existingEntities]));
  return {
    needsUpdate: true,
    profile: {
      ...existingProfile,
      uid: existingProfile.uid || uid,
      email: existingProfile.email || cleanEmail,
      entityIds: mergedEntities,
    },
  };
}

export function sanitizeUserProfileForWrite(
  user: UserProfile & { id?: string }
): Record<string, unknown> {
  const {
    id: _ignoredId,
    createdAt: _ignoredCreatedAt,
    updatedAt: _ignoredUpdatedAt,
    ...rest
  } = user;
  const clean: Record<string, unknown> = {
    uid: rest.uid,
    email: rest.email.trim(),
    displayName: rest.displayName.trim() || rest.email.trim().split('@')[0] || 'Utilisateur',
    role: rest.role,
    entityIds: Array.isArray(rest.entityIds)
      ? Array.from(new Set(rest.entityIds.filter((v) => typeof v === 'string' && v.trim().length > 0))).slice(0, 10)
      : [],
    active: Boolean(rest.active),
  };
  if (typeof rest.passwordUpdatedAt === 'string' && rest.passwordUpdatedAt.trim()) {
    clean.passwordUpdatedAt = rest.passwordUpdatedAt.trim().slice(0, 40);
  }
  if (
    typeof rest.passwordResetRequestedAt === 'string' &&
    rest.passwordResetRequestedAt.trim()
  ) {
    clean.passwordResetRequestedAt = rest.passwordResetRequestedAt.trim().slice(0, 40);
  }
  if (typeof rest.passwordResetByUid === 'string' && rest.passwordResetByUid.trim()) {
    clean.passwordResetByUid = rest.passwordResetByUid.trim().slice(0, 128);
  }
  if (typeof rest.passwordResetByName === 'string' && rest.passwordResetByName.trim()) {
    clean.passwordResetByName = rest.passwordResetByName.trim().slice(0, 120);
  }
  return clean;
}

export function normalizeProductForWrite(
  product: Product
): Record<string, unknown> & { id: string } {
  const cleanSku = (product.sku || '').trim();
  const isDiscount = product.lineType === 'discount';
  const hasDiscountPct =
    isDiscount &&
    product.discountPercentage !== undefined &&
    product.discountPercentage !== null &&
    Number.isFinite(Number(product.discountPercentage));

  const payload: Record<string, unknown> & { id: string } = {
    ...product,
    lineType: isDiscount ? 'discount' : 'item',
    folder: (product.folder || '').trim(),
    imageUrl: (product.imageUrl || '').trim(),
    productUrl: (product.productUrl || '').trim(),
    customProperties: (product.customProperties || [])
      .filter((prop) => prop.key.trim().length > 0)
      .map((prop) => ({ key: prop.key.trim(), value: prop.value.trim() })),
    pricingTiers: isDiscount
      ? []
      : (product.pricingTiers || []).map((tier) => ({
          minQty: Math.max(1, Number(tier.minQty) || 1),
          maxQty:
            tier.maxQty === undefined || tier.maxQty === null || Number.isNaN(Number(tier.maxQty))
              ? null
              : Number(tier.maxQty),
          unitPrice: Math.max(0, Number(tier.unitPrice) || 0),
        })),
  };

  if (isDiscount) {
    payload.unitCost = 0;
    payload.pricingType = 'fixed';
    payload.billingFrequency = 'one_time';
    payload.billingDurationUnit = 'unlimited';
    delete payload.billingDurationCount;
    if (hasDiscountPct) {
      payload.discountPercentage = Math.max(
        0,
        Math.min(100, Math.round((Number(product.discountPercentage) + Number.EPSILON) * 100) / 100)
      );
      payload.price = 0;
    } else {
      delete payload.discountPercentage;
      payload.price = Math.max(0, Math.round((Number(product.price) || 0) * 100) / 100);
    }
  } else {
    delete payload.discountPercentage;
  }

  if (cleanSku) {
    payload.sku = cleanSku;
  } else {
    delete payload.sku;
  }

  if (
    isDiscount ||
    product.billingDurationCount === undefined ||
    product.billingDurationCount === null ||
    Number.isNaN(Number(product.billingDurationCount))
  ) {
    delete payload.billingDurationCount;
  } else {
    payload.billingDurationCount = Number(product.billingDurationCount);
  }

  return payload;
}

export function canViewAllEntities(user: UserProfile | null): boolean {
  if (!user || !user.active) return false;
  return user.role === 'super_admin';
}

export function canWriteCrm(user: UserProfile | null): boolean {
  if (!user || !user.active) return false;
  return user.role !== 'reader';
}

export function isSuperAdminUser(user: UserProfile | null): boolean {
  return Boolean(user && user.active && user.role === 'super_admin');
}

export function canManageSettings(user: UserProfile | null): boolean {
  return isSuperAdminUser(user);
}

export function canManageUsers(user: UserProfile | null): boolean {
  return isSuperAdminUser(user);
}

export function canManageEntities(user: UserProfile | null): boolean {
  return isSuperAdminUser(user);
}

export function canDeleteUserAccount(
  actor: UserProfile | null,
  target: Pick<UserProfile, 'uid'>
): boolean {
  return isSuperAdminUser(actor) && Boolean(actor && target.uid !== actor.uid);
}

export function canResetUserPassword(actor: UserProfile | null): boolean {
  return isSuperAdminUser(actor);
}

export function validateSelfPasswordChange(
  currentPassword: string,
  newPassword: string,
  confirmPassword: string
): string | null {
  if (!currentPassword) {
    return 'Veuillez saisir votre mot de passe actuel.';
  }
  if (newPassword.length < 6) {
    return 'Le nouveau mot de passe doit contenir au moins 6 caractères.';
  }
  if (newPassword === currentPassword) {
    return 'Le nouveau mot de passe doit être différent du mot de passe actuel.';
  }
  if (newPassword !== confirmPassword) {
    return 'La confirmation ne correspond pas au nouveau mot de passe.';
  }
  return null;
}

export const PRODUCT_ACCESS_DENIED_MESSAGE = "Vous n'avez pas les accès requis";

export function canCreateProductRecord(user: UserProfile | null): boolean {
  return canWriteCrm(user);
}

export function canEditProductRecord(user: UserProfile | null): boolean {
  return canDeleteProductRecord(user);
}

export function canDeleteProductRecord(user: UserProfile | null): boolean {
  if (!user || !user.active) return false;
  return (
    user.role === 'super_admin' ||
    user.role === 'entity_admin' ||
    user.role === 'manager'
  );
}

export function canEditProspect(user: UserProfile | null, prospect: Prospect): boolean {
  if (!user || !user.active || user.role === 'reader') return false;
  if (user.role === 'super_admin') return true;
  const hasEntity =
    user.entityIds.includes(prospect.primaryEntityId) ||
    prospect.sharedEntityIds.some((id) => user.entityIds.includes(id));
  if (!hasEntity) return false;
  if (user.role === 'entity_admin' || user.role === 'manager') return true;
  return prospect.ownerUid === user.uid;
}

export function canDeleteProspect(user: UserProfile | null, prospect: Prospect): boolean {
  if (!user || !user.active) return false;
  if (user.role === 'super_admin') return true;
  if (user.role === 'entity_admin' || user.role === 'manager') {
    return user.entityIds.includes(prospect.primaryEntityId);
  }
  return false;
}

export function getAuthorizedEntities(
  user: UserProfile | null,
  entities: CrmEntity[]
): CrmEntity[] {
  if (!user || !user.active) return [];
  const activeEntities = entities.filter((e) => e.active);
  if (user.role === 'super_admin') return activeEntities;
  return activeEntities.filter((e) => user.entityIds.includes(e.id));
}

export function mergeDefaultRecordsById<T extends { id: string }>(
  defaults: readonly T[],
  remoteItems: readonly T[]
): T[] {
  if (remoteItems.length === 0) return [...defaults];
  const remoteById = new Map(remoteItems.map((item) => [item.id, item]));
  const merged = defaults.map((def) => remoteById.get(def.id) ?? def);
  const defaultIds = new Set(defaults.map((def) => def.id));
  for (const item of remoteItems) {
    if (!defaultIds.has(item.id)) {
      merged.push(item);
    }
  }
  return merged;
}

export function resolveEffectiveActionStatus(
  action: CrmAction,
  referenceDateIso: string
): ActionStatus {
  if (action.status === 'done' || action.status === 'cancelled') {
    return action.status;
  }
  const today = referenceDateIso.slice(0, 10);
  if (action.dueDate && action.dueDate < today) {
    return 'late';
  }
  return 'planned';
}

export function filterProspectsByScope(
  prospects: Prospect[],
  scope: EntityScope,
  includeArchived = false
): Prospect[] {
  return prospects.filter((p) => {
    if (!includeArchived && p.archived) return false;
    if (scope === 'all') return true;
    return p.primaryEntityId === scope || p.sharedEntityIds.includes(scope);
  });
}

export function filterActionsByScope(
  actions: CrmAction[],
  scope: EntityScope
): CrmAction[] {
  if (scope === 'all') return actions;
  return actions.filter((a) => a.entityId === scope);
}

export function filterDealsByScope(deals: Deal[], scope: EntityScope): Deal[] {
  if (scope === 'all') return deals;
  return deals.filter((d) => d.entityId === scope);
}

export interface DashboardKpis {
  totalProspects: number;
  newProspects: number;
  toFollowUpProspects: number;
  scheduledMeetings: number;
  lateActions: number;
  openDeals: number;
  pipelineValue: number;
  wonDeals: number;
  lostDeals: number;
  conversionRate: number;
}

export function computeDashboardKpis(
  prospects: Prospect[],
  actions: CrmAction[],
  deals: Deal[],
  referenceDateIso: string
): DashboardKpis {
  const activeProspects = prospects.filter((p) => !p.archived);
  const totalProspects = activeProspects.length;
  const newProspects = activeProspects.filter((p) => p.status === 'Nouveau').length;
  const toFollowUpProspects = activeProspects.filter(
    (p) => p.status === 'À recontacter' || p.status === 'Sans réponse'
  ).length;

  const scheduledMeetings = actions.filter((a) => {
    const eff = resolveEffectiveActionStatus(a, referenceDateIso);
    return (
      (eff === 'planned' || eff === 'late') &&
      (a.type === 'Rendez-vous' || a.type === 'Réunion')
    );
  }).length;

  const lateActions = actions.filter(
    (a) => resolveEffectiveActionStatus(a, referenceDateIso) === 'late'
  ).length;

  const openDealsList = deals.filter((d) => d.status === 'open');
  const wonDealsList = deals.filter((d) => d.status === 'won');
  const lostDealsList = deals.filter((d) => d.status === 'lost');

  const pipelineValue = openDealsList.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
  const closedCount = wonDealsList.length + lostDealsList.length;
  const conversionRate =
    closedCount > 0 ? Math.round((wonDealsList.length / closedCount) * 100) : 0;

  return {
    totalProspects,
    newProspects,
    toFollowUpProspects,
    scheduledMeetings,
    lateActions,
    openDeals: openDealsList.length,
    pipelineValue,
    wonDeals: wonDealsList.length,
    lostDeals: lostDealsList.length,
    conversionRate,
  };
}

export function computeProspectsByStatus(prospects: Prospect[]) {
  const counts = new Map<string, number>();
  for (const p of prospects) {
    if (p.archived) continue;
    counts.set(p.status, (counts.get(p.status) ?? 0) + 1);
  }
  return Array.from(counts.entries()).map(([status, count]) => ({
    status,
    count,
  }));
}

export function computeProspectsByEntity(
  prospects: Prospect[],
  entities: CrmEntity[]
) {
  return entities.map((entity) => ({
    entityId: entity.id,
    name: entity.name,
    color: entity.color,
    count: prospects.filter(
      (p) => !p.archived && p.primaryEntityId === entity.id
    ).length,
  }));
}

export function computePipelineByStage(
  deals: Deal[],
  stages: PipelineStage[]
) {
  const sortedStages = [...stages].sort((a, b) => a.order - b.order);
  const stageMap = new Map<string, { name: string; total: number; count: number }>();

  for (const stage of sortedStages) {
    const existing = stageMap.get(stage.name) ?? { name: stage.name, total: 0, count: 0 };
    const matchingDeals = deals.filter((d) => d.stageId === stage.id);
    existing.total += matchingDeals.reduce((sum, d) => sum + (Number(d.amount) || 0), 0);
    existing.count += matchingDeals.length;
    stageMap.set(stage.name, existing);
  }

  return Array.from(stageMap.values());
}

export function computeActionsByType(actions: CrmAction[]) {
  const counts = new Map<string, number>();
  for (const a of actions) {
    counts.set(a.type, (counts.get(a.type) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
}

export function computeActivityLast30Days(
  actions: CrmAction[],
  referenceDateIso: string
) {
  const endDate = new Date(referenceDateIso.slice(0, 10) + 'T12:00:00Z');
  const days: { date: string; label: string; planned: number; done: number }[] = [];

  for (let offset = 29; offset >= 0; offset--) {
    const d = new Date(endDate);
    d.setUTCDate(d.getUTCDate() - offset);
    const iso = d.toISOString().slice(0, 10);
    const label = `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
    days.push({ date: iso, label, planned: 0, done: 0 });
  }

  const dayMap = new Map(days.map((d) => [d.date, d]));
  for (const action of actions) {
    const createdDay = action.createdAt.slice(0, 10);
    const completedDay = action.completedAt?.slice(0, 10);
    const createdBucket = dayMap.get(createdDay);
    if (createdBucket) {
      createdBucket.planned += 1;
    }
    if (action.status === 'done' && completedDay) {
      const doneBucket = dayMap.get(completedDay);
      if (doneBucket) {
        doneBucket.done += 1;
      }
    }
  }

  return days;
}

let activeDefaultCurrency = 'MGA';

export function setActiveDefaultCurrency(currency?: string): void {
  if (currency && currency.trim()) {
    activeDefaultCurrency = currency.trim().toUpperCase();
  }
}

export function formatCurrency(amount: number, currency?: string): string {
  const code = (currency || activeDefaultCurrency || 'MGA').toUpperCase();
  const value = Number(amount) || 0;
  if (code === 'MGA') {
    const formatted = new Intl.NumberFormat('fr-FR', {
      maximumFractionDigits: 0,
    }).format(Math.round(value));
    return `${formatted} Ar`;
  }
  try {
    return new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 0,
    }).format(value);
  } catch {
    return `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(value)} ${code}`;
  }
}

export function formatDateFr(dateStr?: string): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr.length === 10 ? `${dateStr}T12:00:00` : dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function formatDateTimeFr(dateStr?: string): string {
  if (!dateStr) return '—';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return dateStr;
  return new Intl.DateTimeFormat('fr-FR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(parsed);
}

const PROSPECT_ALLOWED_STATUSES = new Set([
  'Nouveau',
  'Contacté',
  'Qualifié',
  'Rendez-vous pris',
  'Proposition envoyée',
  'Négociation',
  'Gagné',
  'Perdu',
  'Sans réponse',
  'À recontacter',
]);

const PROSPECT_ALLOWED_PRIORITIES = new Set(['low', 'medium', 'high', 'urgent']);
const FIRESTORE_ID_RE = /^[a-zA-Z0-9_-]+$/;
const SAFE_HTTP_URL_RE = /^https?:\/\/[^\s<>"]+$/;

const PROSPECT_WRITE_KEYS = new Set([
  'id',
  'primaryEntityId',
  'sharedEntityIds',
  'contactId',
  'companyId',
  'firstName',
  'lastName',
  'companyName',
  'email',
  'phone',
  'mobile',
  'website',
  'status',
  'source',
  'ownerUid',
  'tags',
  'notes',
  'priority',
  'estimatedValue',
  'address',
  'city',
  'country',
  'consentMarketing',
  'gdprConsentDate',
  'archived',
  'lastActivityAt',
  'nextActionDate',
  'nextActionType',
  'createdAt',
  'updatedAt',
]);

export const OPTIONAL_PROSPECT_STRING_FIELDS = [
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
] as const;

export function getProspectDisplayName(
  prospect: Partial<
    Pick<Prospect, 'firstName' | 'lastName' | 'companyName' | 'email' | 'phone' | 'mobile'>
  >
): string {
  const fullName = [prospect.firstName, prospect.lastName]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(' ');
  if (fullName) return fullName;
  const fallback =
    prospect.companyName?.trim() ||
    prospect.email?.trim() ||
    prospect.phone?.trim() ||
    prospect.mobile?.trim();
  return fallback || 'Prospect sans nom';
}

export function validateProspectInput(input: {
  firstName?: string;
  lastName?: string;
  primaryEntityId: string;
  companyName?: string;
  email?: string;
  phone?: string;
  mobile?: string;
  website?: string;
  source?: string;
  notes?: string;
  address?: string;
  city?: string;
  country?: string;
  estimatedValue?: number;
  tags?: string[];
  sharedEntityIds?: string[];
}): string | null {
  const firstName = (input.firstName ?? '').trim();
  const lastName = (input.lastName ?? '').trim();
  const primaryEntityId = input.primaryEntityId.trim();
  if (firstName.length > 100) return 'Le prénom ne peut pas dépasser 100 caractères.';
  if (lastName.length > 100) return 'Le nom ne peut pas dépasser 100 caractères.';
  if (!primaryEntityId) return "L'entité principale est obligatoire.";
  if (!FIRESTORE_ID_RE.test(primaryEntityId) || primaryEntityId.length > 128) {
    return "L'identifiant de l'entité principale est invalide.";
  }
  if ((input.companyName ?? '').trim().length > 160) {
    return "Le nom de l'entreprise ne peut pas dépasser 160 caractères.";
  }
  const email = (input.email ?? '').trim();
  if (email.length > 200) return "L'adresse email ne peut pas dépasser 200 caractères.";
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "L'adresse email est invalide.";
  }
  if ((input.phone ?? '').trim().length > 40) {
    return 'Le téléphone ne peut pas dépasser 40 caractères.';
  }
  if ((input.mobile ?? '').trim().length > 40) {
    return 'Le numéro WhatsApp ne peut pas dépasser 40 caractères.';
  }
  const website = (input.website ?? '').trim();
  if (website) {
    if (website.length > 300) {
      return "L'URL du site web ne peut pas dépasser 300 caractères.";
    }
    if (!SAFE_HTTP_URL_RE.test(website)) {
      return "L'URL du site web doit commencer par http:// ou https:// sans espaces ni caractères invalides.";
    }
  }
  if ((input.source ?? '').trim().length > 100) {
    return "La source d'acquisition ne peut pas dépasser 100 caractères.";
  }
  if ((input.notes ?? '').trim().length > 5000) {
    return 'Les notes ne peuvent pas dépasser 5000 caractères.';
  }
  if ((input.address ?? '').trim().length > 300) {
    return "L'adresse ne peut pas dépasser 300 caractères.";
  }
  if ((input.city ?? '').trim().length > 120) {
    return 'La ville ne peut pas dépasser 120 caractères.';
  }
  if ((input.country ?? '').trim().length > 120) {
    return 'Le pays ne peut pas dépasser 120 caractères.';
  }
  if (input.estimatedValue !== undefined && (!Number.isFinite(input.estimatedValue) || input.estimatedValue < 0)) {
    return 'La valeur estimée ne peut pas être négative.';
  }
  if (input.tags && input.tags.length > 15) {
    return 'Un prospect ne peut pas avoir plus de 15 tags.';
  }
  if (input.sharedEntityIds && input.sharedEntityIds.length > 10) {
    return 'Un prospect ne peut pas être partagé avec plus de 10 entités.';
  }
  return null;
}

export function sanitizeProspectForWrite(
  prospect: Prospect
): Record<string, unknown> {
  const primaryEntityId = prospect.primaryEntityId.trim();
  const clean: Record<string, unknown> = {
    id: prospect.id.trim(),
    primaryEntityId,
    sharedEntityIds: Array.isArray(prospect.sharedEntityIds)
      ? Array.from(
          new Set(
            prospect.sharedEntityIds
              .filter((v) => typeof v === 'string' && v.trim().length > 0 && v.trim() !== primaryEntityId)
              .map((v) => v.trim())
          )
        ).slice(0, 10)
      : [],
    status: prospect.status,
    ownerUid: (prospect.ownerUid ?? '').trim().slice(0, 128),
    tags: Array.isArray(prospect.tags)
      ? Array.from(new Set(prospect.tags.filter((v) => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim()))).slice(0, 15)
      : [],
    priority: prospect.priority,
    estimatedValue: Number.isFinite(Number(prospect.estimatedValue)) && Number(prospect.estimatedValue) >= 0
      ? Number(prospect.estimatedValue)
      : 0,
    consentMarketing: Boolean(prospect.consentMarketing),
    archived: Boolean(prospect.archived),
  };

  const optionalStrings: Array<[string, string | undefined, number]> = [
    ['firstName', prospect.firstName, 100],
    ['lastName', prospect.lastName, 100],
    ['companyName', prospect.companyName, 160],
    ['email', prospect.email, 200],
    ['phone', prospect.phone, 40],
    ['mobile', prospect.mobile, 40],
    ['website', prospect.website, 300],
    ['source', prospect.source, 100],
    ['notes', prospect.notes, 5000],
    ['address', prospect.address, 300],
    ['city', prospect.city, 120],
    ['country', prospect.country, 120],
    ['gdprConsentDate', prospect.gdprConsentDate, 40],
    ['nextActionDate', prospect.nextActionDate, 40],
    ['nextActionType', prospect.nextActionType, 60],
  ];
  for (const [key, raw, maxLen] of optionalStrings) {
    const trimmed = (raw ?? '').trim().slice(0, maxLen);
    if (trimmed) {
      clean[key] = trimmed;
    }
  }
  if (typeof prospect.contactId === 'string' && prospect.contactId.trim()) {
    clean.contactId = prospect.contactId.trim().slice(0, 128);
  }
  if (typeof prospect.companyId === 'string' && prospect.companyId.trim()) {
    clean.companyId = prospect.companyId.trim().slice(0, 128);
  }
  return clean;
}

export function diagnoseProspectWriteForRules(params: {
  payload: Record<string, unknown>;
  isNew: boolean;
  authUid?: string | null;
  emailVerified?: boolean | null;
  tokenEmailVerified?: boolean | null;
  userDoc?: Record<string, unknown> | null;
  userReadError?: string | null;
}): string[] {
  const reasons: string[] = [];
  const { payload, isNew, authUid, emailVerified, tokenEmailVerified, userDoc, userReadError } = params;

  if (!authUid) {
    reasons.push('Session Firebase absente (utilisateur non connecté).');
    return reasons;
  }
  if (tokenEmailVerified === false) {
    reasons.push(
      'Le jeton d’authentification n’indique pas encore email_verified=true (déconnectez-vous puis reconnectez-vous).'
    );
  } else if (emailVerified === false) {
    reasons.push('Adresse email non vérifiée dans Firebase Auth.');
  }
  if (userReadError) {
    reasons.push(`Lecture du profil users/${authUid} refusée : ${userReadError}`);
  } else if (userDoc === null) {
    reasons.push(`Document users/${authUid} introuvable dans Firestore.`);
  } else if (userDoc) {
    if (userDoc.active !== true) {
      reasons.push(`Compte users/${authUid} inactif (active=${String(userDoc.active)}).`);
    }
    const role = typeof userDoc.role === 'string' ? userDoc.role : 'none';
    if (!['super_admin', 'entity_admin', 'manager', 'sales'].includes(role)) {
      reasons.push(`Rôle « ${role} » non autorisé à créer ou modifier un prospect.`);
    }
    const entityIds = Array.isArray(userDoc.entityIds) ? userDoc.entityIds : [];
    const primaryEntityId = typeof payload.primaryEntityId === 'string' ? payload.primaryEntityId : '';
    if (role !== 'super_admin' && primaryEntityId && !entityIds.includes(primaryEntityId)) {
      reasons.push(
        `Entité « ${primaryEntityId} » absente des entityIds autorisés (${entityIds.join(', ') || 'aucune'}).`
      );
    }
    if (
      isNew &&
      !['super_admin', 'entity_admin', 'manager'].includes(role) &&
      payload.ownerUid !== authUid
    ) {
      reasons.push(
        `En tant que commercial (sales), le responsable (${String(payload.ownerUid)}) doit être votre propre UID (${authUid}).`
      );
    }
  }

  for (const key of Object.keys(payload)) {
    if (!PROSPECT_WRITE_KEYS.has(key)) {
      reasons.push(`Champ non autorisé par les règles Firestore : « ${key} ».`);
    }
  }
  if (typeof payload.id !== 'string' || !FIRESTORE_ID_RE.test(payload.id) || payload.id.length > 128) {
    reasons.push(`Champ id invalide : « ${String(payload.id)} ».`);
  }
  if (typeof payload.ownerUid !== 'string' || !FIRESTORE_ID_RE.test(payload.ownerUid) || payload.ownerUid.length > 128) {
    reasons.push(`Champ ownerUid invalide : « ${String(payload.ownerUid)} ».`);
  }
  if (typeof payload.primaryEntityId !== 'string' || !FIRESTORE_ID_RE.test(payload.primaryEntityId) || payload.primaryEntityId.length > 128) {
    reasons.push(`Champ primaryEntityId invalide : « ${String(payload.primaryEntityId)} ».`);
  }
  const stringBounds: Array<[string, number, number]> = [
    ['firstName', 0, 100],
    ['lastName', 0, 100],
    ['companyName', 0, 160],
    ['email', 0, 200],
    ['phone', 0, 40],
    ['mobile', 0, 40],
    ['source', 0, 100],
    ['notes', 0, 5000],
    ['address', 0, 300],
    ['city', 0, 120],
    ['country', 0, 120],
    ['gdprConsentDate', 0, 40],
    ['nextActionDate', 0, 40],
    ['nextActionType', 0, 60],
    ['contactId', 0, 128],
    ['companyId', 0, 128],
  ];
  for (const [field, minLen, maxLen] of stringBounds) {
    if (!(field in payload)) continue;
    const val = payload[field];
    if (typeof val !== 'string' || val.length < minLen || val.length > maxLen) {
      reasons.push(
        `Champ « ${field} » hors limites (${typeof val === 'string' ? val.length : typeof val}, attendu ${minLen}..${maxLen}).`
      );
    }
  }
  if (typeof payload.status !== 'string' || !PROSPECT_ALLOWED_STATUSES.has(payload.status)) {
    reasons.push(`Statut prospect invalide : « ${String(payload.status)} ».`);
  }
  if (typeof payload.priority !== 'string' || !PROSPECT_ALLOWED_PRIORITIES.has(payload.priority)) {
    reasons.push(`Priorité prospect invalide : « ${String(payload.priority)} ».`);
  }
  if (typeof payload.website === 'string' && payload.website.length > 0 && (payload.website.length > 300 || !SAFE_HTTP_URL_RE.test(payload.website))) {
    reasons.push(`URL site web rejetée par les règles Firestore : « ${payload.website} ».`);
  }
  if (typeof payload.estimatedValue !== 'number' || !Number.isFinite(payload.estimatedValue) || payload.estimatedValue < 0) {
    reasons.push(`Valeur estimée invalide : ${String(payload.estimatedValue)}.`);
  }
  if (Array.isArray(payload.tags)) {
    if (payload.tags.length > 15) {
      reasons.push(`Trop de tags (${payload.tags.length}, max 15).`);
    } else if (payload.tags.length > 0 && typeof payload.tags[0] !== 'string') {
      reasons.push('Type invalide dans tags[0].');
    }
  }
  if (Array.isArray(payload.sharedEntityIds)) {
    if (payload.sharedEntityIds.length > 10) {
      reasons.push(`Trop d'entités partagées (${payload.sharedEntityIds.length}, max 10).`);
    } else if (payload.sharedEntityIds.length > 0 && typeof payload.sharedEntityIds[0] !== 'string') {
      reasons.push('Type invalide dans sharedEntityIds[0].');
    }
  }

  return reasons;
}

export function buildProspectWriteDiagnosticFingerprint(params: {
  payload: Record<string, unknown>;
  isNew: boolean;
  authUid?: string | null;
  emailVerified?: boolean | null;
  tokenEmailVerified?: boolean | null;
  tokenReadError?: string | null;
  userDoc?: Record<string, unknown> | null;
}): string {
  const {
    payload,
    isNew,
    authUid,
    emailVerified,
    tokenEmailVerified,
    tokenReadError,
    userDoc,
  } = params;
  const role = typeof userDoc?.role === 'string' ? userDoc.role : 'missing';
  const active = userDoc ? String(userDoc.active) : 'missing';
  const entityIds = Array.isArray(userDoc?.entityIds)
    ? userDoc.entityIds.join('|')
    : 'none';
  const primaryEntityId = typeof payload.primaryEntityId === 'string' ? payload.primaryEntityId : '';
  const strLen = (k: string) => (typeof payload[k] === 'string' ? (payload[k] as string).length : -1);
  return [
    `op=${isNew ? 'create' : 'update'}`,
    `rôle=${role}`,
    `active=${active}`,
    `emailV=${String(emailVerified)}`,
    `tokenEmailV=${String(tokenEmailVerified)}${tokenReadError ? `(${tokenReadError})` : ''}`,
    `uidMatch=${String(payload.ownerUid === authUid)}`,
    `entity=${primaryEntityId}`,
    `userEntities=[${entityIds}]`,
    `status=${String(payload.status)}`,
    `priority=${String(payload.priority)}`,
    `val=${String(payload.estimatedValue)}`,
    `len(fn=${strLen('firstName')},ln=${strLen('lastName')},co=${strLen('companyName')},em=${strLen('email')},ph=${strLen('phone')},mo=${strLen('mobile')},ws=${strLen('website')},src=${strLen('source')},cty=${strLen('city')},ctr=${strLen('country')},nt=${strLen('notes')})`,
    `keys=[${Object.keys(payload).sort().join(',')}]`,
  ].join(', ');
}

export function validateActionInput(input: {
  title: string;
  prospectId?: string;
  contactId?: string;
  companyId?: string;
  entityId: string;
  dueDate: string;
}): string | null {
  if (!input.title.trim()) return "Le titre de l'action est obligatoire.";
  if (!input.entityId.trim()) return "L'entité est obligatoire.";
  if (!input.dueDate.trim()) return "La date d'échéance est obligatoire.";
  return null;
}

export function validateDealInput(input: {
  name: string;
  entityId: string;
  prospectId?: string;
  contactId?: string;
  stageId: string;
  amount: number;
  status?: 'open' | 'won' | 'lost';
  lostReason?: string;
  lostComment?: string;
}): string | null {
  if (!input.name.trim()) return "Le nom de l'opportunité est obligatoire.";
  if (!input.entityId.trim()) return "L'entité est obligatoire.";
  if (!input.prospectId?.trim() && !input.contactId?.trim()) {
    return 'Le contact ou prospect associé est obligatoire.';
  }
  if (!input.stageId.trim()) return "L'étape du pipeline est obligatoire.";
  if (Number.isNaN(input.amount) || input.amount < 0) return 'Le montant doit être positif.';
  if (input.status === 'lost') {
    if (!input.lostReason?.trim()) {
      return 'Le motif de perte est obligatoire lorsque l’opportunité passe à « Perdu ».';
    }
    if (input.lostReason === 'Autre' && !input.lostComment?.trim()) {
      return 'Un commentaire est obligatoire lorsque le motif de perte est « Autre ».';
    }
  }
  return null;
}
