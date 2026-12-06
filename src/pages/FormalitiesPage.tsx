import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  CopyPlus,
  Download,
  Edit2,
  FileSpreadsheet,
  FileText,
  FolderInput,
  Landmark,
  Plus,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useCrm } from '../context/CrmContext';
import { useAuth } from '../hooks/useAuth';
import {
  DEFAULT_FORMALITY_ADMIN_FEES,
  DEFAULT_FORMALITY_DOCUMENTS,
  DEFAULT_FORMALITY_PACKS,
} from '../services/seedData';
import {
  FORMALITY_ACTIVITY_TYPES,
  FORMALITY_LEGAL_STATUS_OPTIONS,
  FORMALITY_PROCEDURE_TYPES,
  type FormalityActivityType,
  type FormalityAdminFee,
  type FormalityDocumentItem,
  type FormalityFeeCalculationMode,
  type FormalityItemCategory,
  type FormalityPack,
  type FormalityProcedureType,
} from '../types';
import {
  buildDefaultPackTitle,
  computeAdminFeeLineTotal,
  computeAdminFeeUnitAmount,
  computePackAdminFeesTotal,
  exportFormalitiesToCsv,
  extractUniqueDocumentConditions,
  filterDocumentsForClientConditions,
  findMatchingFormalityPack,
  formatPackSummaryForClient,
  normalizeFormalityItemCategory,
  parseFormalitiesCsv,
  type ParsedCsvPackBundle,
} from '../utils/formalitiesLogic';
import { formatCurrency } from '../utils/crmLogic';
import { EmptyState } from '../components/ui/EmptyState';
import { Modal } from '../components/ui/Modal';

const CONDITION_SUGGESTIONS = [
  'Nationalité Malagasy',
  'Nationalité Etrangère',
  'Par ARENA BUSINESS CENTER',
  'Locataire',
  'Propriétaire',
  "Autre(s) société(s) au nom de l' (des) associé(s)",
];

export function FormalitiesPage() {
  const {
    formalityPacks,
    formalityAdminFees,
    formalityDocuments,
    entities,
    globalSearch,
    addToast,
    saveFormalityPack,
    duplicateFormalityPack,
    copyItemsFromFormalityPack,
    deleteFormalityPack,
    saveFormalityAdminFee,
    deleteFormalityAdminFee,
    saveFormalityDocument,
    deleteFormalityDocument,
    seedDefaultFormalities,
    importFormalitiesBundles,
  } = useCrm();
  const { user, canWriteCrm } = useAuth();

  const [procedureFilter, setProcedureFilter] = useState<'all' | FormalityProcedureType>('all');
  const [activityFilter, setActivityFilter] = useState<'all' | FormalityActivityType>('all');
  const [legalFormFilter, setLegalFormFilter] = useState<string>('all');
  const [domiciliationFilter, setDomiciliationFilter] = useState<'all' | 'avec' | 'sans'>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedPackId, setSelectedPackId] = useState<string>('');
  const [simulatedCapital, setSimulatedCapital] = useState<number>(1000000);
  const [excludedConditions, setExcludedConditions] = useState<Set<string>>(new Set());
  const [copiedSummary, setCopiedSummary] = useState(false);

  // Pack modal state
  const [packModalOpen, setPackModalOpen] = useState(false);
  const [editingPack, setEditingPack] = useState<FormalityPack | null>(null);
  const [packTitle, setPackTitle] = useState('');
  const [packTitleManual, setPackTitleManual] = useState(false);
  const [packProcedure, setPackProcedure] = useState<FormalityProcedureType>('Création');
  const [packActivity, setPackActivity] = useState<FormalityActivityType>('Non réglementée');
  const [packLegalForm, setPackLegalForm] = useState<string>('SARL/SARLU');
  const [packWithDom, setPackWithDom] = useState(true);
  const [packDefaultCapital, setPackDefaultCapital] = useState('1000000');
  const [packNotes, setPackNotes] = useState('');
  const [packTemplateId, setPackTemplateId] = useState('');
  const [packSaving, setPackSaving] = useState(false);

  // Pull items from another pack modal state
  const [reuseModalOpen, setReuseModalOpen] = useState(false);
  const [reuseSourcePackId, setReuseSourcePackId] = useState('');
  const [reuseIncludeFees, setReuseIncludeFees] = useState(true);
  const [reuseIncludeDocs, setReuseIncludeDocs] = useState(true);
  const [reuseTargetCategory, setReuseTargetCategory] = useState<'preserve' | FormalityItemCategory>('preserve');
  const [reuseSaving, setReuseSaving] = useState(false);

  // Fee modal state
  const [feeModalOpen, setFeeModalOpen] = useState(false);
  const [editingFee, setEditingFee] = useState<FormalityAdminFee | null>(null);
  const [feeCategory, setFeeCategory] = useState<FormalityItemCategory>('base');
  const [feeLabel, setFeeLabel] = useState('');
  const [feeQuantity, setFeeQuantity] = useState('1');
  const [feeMode, setFeeMode] = useState<FormalityFeeCalculationMode>('fixed');
  const [feeUnitRate, setFeeUnitRate] = useState('0');
  const [feePercentage, setFeePercentage] = useState('2');
  const [feeMinimum, setFeeMinimum] = useState('20000');
  const [feeConditions, setFeeConditions] = useState('');
  const [feeSaving, setFeeSaving] = useState(false);

  // Document modal state
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [editingDoc, setEditingDoc] = useState<FormalityDocumentItem | null>(null);
  const [docCategory, setDocCategory] = useState<FormalityItemCategory>('base');
  const [docLabel, setDocLabel] = useState('');
  const [docQuantity, setDocQuantity] = useState('1');
  const [docObservations, setDocObservations] = useState('');
  const [docConditions, setDocConditions] = useState('');
  const [docSaving, setDocSaving] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<
    | { type: 'pack'; id: string; label: string }
    | { type: 'fee'; id: string; label: string }
    | { type: 'doc'; id: string; label: string }
    | null
  >(null);
  const [deleting, setDeleting] = useState(false);

  // CSV Import modal
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvProcedureType, setCsvProcedureType] = useState<FormalityProcedureType>('Création');
  const [csvImportMode, setCsvImportMode] = useState<'upsert' | 'append_new'>('upsert');
  const [csvRawText, setCsvRawText] = useState('');
  const [csvImporting, setCsvImporting] = useState(false);

  // Seed action busy state
  const [seedingDefaults, setSeedingDefaults] = useState(false);

  const canEditFormalities = useMemo(() => {
    if (!canWriteCrm || !user) return false;
    if (user.role === 'super_admin') return true;
    return user.entityIds.includes('arena-business-center');
  }, [canWriteCrm, user]);

  const legalStatusFilterOptions = useMemo(() => {
    const base = new Set<string>(FORMALITY_LEGAL_STATUS_OPTIONS);
    formalityPacks.forEach((p) => {
      if (p.legalForm.trim()) base.add(p.legalForm.trim());
    });
    return Array.from(base);
  }, [formalityPacks]);

  const missingDefaultPacksCount = useMemo(
    () => DEFAULT_FORMALITY_PACKS.filter((dp) => !formalityPacks.some((p) => p.id === dp.id)).length,
    [formalityPacks]
  );

  const filteredPacks = useMemo(() => {
    const queryText = (localSearch || globalSearch).trim().toLowerCase();
    return [...formalityPacks]
      .filter((pack) => {
        if (procedureFilter !== 'all' && pack.procedureType !== procedureFilter) return false;
        if (activityFilter !== 'all' && pack.activityType !== activityFilter) return false;
        if (legalFormFilter !== 'all' && pack.legalForm.trim() !== legalFormFilter) return false;
        if (domiciliationFilter === 'avec' && !pack.withDomiciliation) return false;
        if (domiciliationFilter === 'sans' && pack.withDomiciliation) return false;
        if (queryText) {
          const packFeesText = formalityAdminFees
            .filter((f) => f.packId === pack.id)
            .map((f) => `${f.label} ${f.conditions}`)
            .join(' ');
          const packDocsText = formalityDocuments
            .filter((d) => d.packId === pack.id)
            .map((d) => `${d.label} ${d.observations} ${d.conditions}`)
            .join(' ');
          const haystack = [
            pack.title,
            pack.procedureType,
            pack.activityType,
            pack.legalForm,
            pack.withDomiciliation ? 'avec domiciliation' : 'sans domiciliation',
            pack.notes,
            packFeesText,
            packDocsText,
          ]
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(queryText)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const procOrder = a.procedureType.localeCompare(b.procedureType, 'fr');
        if (procOrder !== 0) return procOrder;
        return a.title.localeCompare(b.title, 'fr');
      });
  }, [
    formalityPacks,
    formalityAdminFees,
    formalityDocuments,
    procedureFilter,
    activityFilter,
    legalFormFilter,
    domiciliationFilter,
    localSearch,
    globalSearch,
  ]);

  useEffect(() => {
    if (filteredPacks.length === 0) {
      setSelectedPackId('');
      return;
    }
    const stillVisible = filteredPacks.some((p) => p.id === selectedPackId);
    if (!stillVisible) {
      const first = filteredPacks[0];
      setSelectedPackId(first.id);
      setSimulatedCapital(first.defaultCapital || 1000000);
      setExcludedConditions(new Set());
    }
  }, [filteredPacks, selectedPackId]);

  const activePack = useMemo(
    () => filteredPacks.find((p) => p.id === selectedPackId) ?? null,
    [filteredPacks, selectedPackId]
  );

  const activeFees = useMemo(
    () =>
      activePack
        ? formalityAdminFees
            .filter((f) => f.packId === activePack.id)
            .sort((a, b) => a.orderIndex - b.orderIndex)
        : [],
    [activePack, formalityAdminFees]
  );

  const activeDocs = useMemo(
    () =>
      activePack
        ? formalityDocuments
            .filter((d) => d.packId === activePack.id)
            .sort((a, b) => a.orderIndex - b.orderIndex)
        : [],
    [activePack, formalityDocuments]
  );

  const activeConditions = useMemo(
    () => extractUniqueDocumentConditions(activeDocs),
    [activeDocs]
  );

  const visibleClientDocs = useMemo(
    () => filterDocumentsForClientConditions(activeDocs, excludedConditions),
    [activeDocs, excludedConditions]
  );

  const activeFeesTotal = useMemo(
    () => computePackAdminFeesTotal(activeFees, simulatedCapital),
    [activeFees, simulatedCapital]
  );

  const isRegulatedPack = activePack?.activityType === 'Réglementée';

  const baseFees = useMemo(
    () => activeFees.filter((f) => normalizeFormalityItemCategory(f.category) === 'base'),
    [activeFees]
  );

  const specificFees = useMemo(
    () => activeFees.filter((f) => normalizeFormalityItemCategory(f.category) === 'specific'),
    [activeFees]
  );

  const baseFeesTotal = useMemo(
    () => computePackAdminFeesTotal(baseFees, simulatedCapital),
    [baseFees, simulatedCapital]
  );

  const specificFeesTotal = useMemo(
    () => computePackAdminFeesTotal(specificFees, simulatedCapital),
    [specificFees, simulatedCapital]
  );

  const baseDocs = useMemo(
    () => activeDocs.filter((d) => normalizeFormalityItemCategory(d.category) === 'base'),
    [activeDocs]
  );

  const specificDocs = useMemo(
    () => activeDocs.filter((d) => normalizeFormalityItemCategory(d.category) === 'specific'),
    [activeDocs]
  );

  const abcEntityName = useMemo(
    () => entities.find((e) => e.id === 'arena-business-center')?.name ?? 'Arena Business Center',
    [entities]
  );

  const parsedCsvPreview: ParsedCsvPackBundle[] = useMemo(() => {
    if (!csvRawText.trim()) return [];
    return parseFormalitiesCsv(csvRawText, {
      entityId: 'arena-business-center',
      procedureType: csvProcedureType,
    });
  }, [csvRawText, csvProcedureType]);

  const handleSelectPack = (pack: FormalityPack) => {
    setSelectedPackId(pack.id);
    setSimulatedCapital(pack.defaultCapital || 1000000);
    setExcludedConditions(new Set());
  };

  const toggleConditionFilter = (cond: string) => {
    setExcludedConditions((prev) => {
      const next = new Set(prev);
      if (next.has(cond)) next.delete(cond);
      else next.add(cond);
      return next;
    });
  };

  const handleCopyClientSummary = async () => {
    if (!activePack) return;
    const summaryText = formatPackSummaryForClient({
      pack: activePack,
      fees: activeFees,
      documents: activeDocs,
      capitalAmount: simulatedCapital,
      excludedConditions,
    });
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedSummary(true);
      addToast({
        type: 'success',
        title: 'Récapitulatif client copié',
        description: `${activePack.title} (${formatCurrency(activeFeesTotal, 'MGA')})`,
      });
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      addToast({
        type: 'error',
        title: 'Copie impossible',
        description: 'Le navigateur bloque l’accès au presse-papiers.',
      });
    }
  };

  // --- Pack Form Handlers ---
  const openCreatePackModal = () => {
    const initialProc: FormalityProcedureType = 'Création';
    const initialAct: FormalityActivityType = 'Non réglementée';
    const initialForm = 'SARL/SARLU';
    const initialDom = true;
    setEditingPack(null);
    setPackProcedure(initialProc);
    setPackActivity(initialAct);
    setPackLegalForm(initialForm);
    setPackWithDom(initialDom);
    setPackDefaultCapital('1000000');
    setPackNotes('');
    setPackTemplateId('');
    setPackTitleManual(false);
    setPackTitle(
      buildDefaultPackTitle({
        procedureType: initialProc,
        legalForm: initialForm,
        withDomiciliation: initialDom,
        activityType: initialAct,
      })
    );
    setPackModalOpen(true);
  };

  const openEditPackModal = (pack: FormalityPack) => {
    setEditingPack(pack);
    setPackProcedure(pack.procedureType);
    setPackActivity(pack.activityType);
    setPackLegalForm(pack.legalForm);
    setPackWithDom(pack.withDomiciliation);
    setPackDefaultCapital(String(pack.defaultCapital || 1000000));
    setPackNotes(pack.notes || '');
    setPackTemplateId('');
    setPackTitle(pack.title);
    setPackTitleManual(true);
    setPackModalOpen(true);
  };

  useEffect(() => {
    if (!packModalOpen || packTitleManual) return;
    setPackTitle(
      buildDefaultPackTitle({
        procedureType: packProcedure,
        legalForm: packLegalForm,
        withDomiciliation: packWithDom,
        activityType: packActivity,
      })
    );
  }, [packModalOpen, packTitleManual, packProcedure, packLegalForm, packWithDom, packActivity]);

  const handleSavePack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!packTitle.trim() || !packLegalForm.trim()) return;
    setPackSaving(true);
    try {
      const now = new Date().toISOString();
      const id = editingPack?.id ?? `form-pack-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const payload: FormalityPack = {
        id,
        entityId: editingPack?.entityId ?? 'arena-business-center',
        title: packTitle.trim(),
        procedureType: packProcedure,
        activityType: packActivity,
        legalForm: packLegalForm.trim(),
        withDomiciliation: packWithDom,
        defaultCapital: Math.max(0, Number(packDefaultCapital) || 0),
        notes: packNotes.trim(),
        active: editingPack?.active ?? true,
        createdAt: editingPack?.createdAt ?? now,
        updatedAt: now,
      };
      await saveFormalityPack(payload, !editingPack, !editingPack ? packTemplateId || undefined : undefined);
      setPackModalOpen(false);
      setSelectedPackId(payload.id);
      setSimulatedCapital(payload.defaultCapital || 1000000);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Erreur lors de l’enregistrement',
        description: err instanceof Error ? err.message : 'Vérifiez vos accès.',
      });
    } finally {
      setPackSaving(false);
    }
  };

  const openReuseItemsModal = () => {
    if (!activePack) return;
    const otherPacks = formalityPacks.filter((p) => p.id !== activePack.id);
    setReuseSourcePackId(otherPacks[0]?.id ?? '');
    setReuseIncludeFees(true);
    setReuseIncludeDocs(true);
    setReuseTargetCategory('preserve');
    setReuseModalOpen(true);
  };

  const handleConfirmReuseItems = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePack || !reuseSourcePackId || (!reuseIncludeFees && !reuseIncludeDocs)) return;
    setReuseSaving(true);
    try {
      const overrideCat =
        activePack.activityType === 'Réglementée' && reuseTargetCategory !== 'preserve'
          ? reuseTargetCategory
          : undefined;
      await copyItemsFromFormalityPack({
        sourcePackId: reuseSourcePackId,
        targetPackId: activePack.id,
        includeFees: reuseIncludeFees,
        includeDocuments: reuseIncludeDocs,
        feeCategoryOverride: overrideCat,
        docCategoryOverride: overrideCat,
      });
      setReuseModalOpen(false);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Reprise impossible',
        description: err instanceof Error ? err.message : 'Vérifiez vos accès.',
      });
    } finally {
      setReuseSaving(false);
    }
  };

  const handleExportCsv = () => {
    const packsToExport =
      formalityPacks.length > 0
        ? formalityPacks
        : DEFAULT_FORMALITY_PACKS;
    const feesToExport =
      formalityPacks.length > 0
        ? formalityAdminFees
        : DEFAULT_FORMALITY_ADMIN_FEES;
    const docsToExport =
      formalityPacks.length > 0
        ? formalityDocuments
        : DEFAULT_FORMALITY_DOCUMENTS;

    const csvContent = '\uFEFF' + exportFormalitiesToCsv(packsToExport, feesToExport, docsToExport);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `arena-formalites-base-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    addToast({
      type: 'success',
      title: 'Base CSV téléchargée',
      description: `${packsToExport.length} dossier(s) exporté(s) (modifiables sur Excel puis réimportables).`,
    });
  };

  // --- Fee Form Handlers ---
  const openCreateFeeModal = (defaultCategory: FormalityItemCategory = 'base') => {
    if (!activePack) return;
    setEditingFee(null);
    setFeeCategory(activePack.activityType === 'Réglementée' ? defaultCategory : 'base');
    setFeeLabel('');
    setFeeQuantity('1');
    setFeeMode('fixed');
    setFeeUnitRate('0');
    setFeePercentage('2');
    setFeeMinimum('20000');
    setFeeConditions('');
    setFeeModalOpen(true);
  };

  const openEditFeeModal = (fee: FormalityAdminFee) => {
    setEditingFee(fee);
    setFeeCategory(normalizeFormalityItemCategory(fee.category));
    setFeeLabel(fee.label);
    setFeeQuantity(String(fee.quantity));
    setFeeMode(fee.calculationMode);
    setFeeUnitRate(String(fee.unitRate));
    setFeePercentage(String(fee.ratePercentage ?? 2));
    setFeeMinimum(String(fee.minimumAmount ?? 20000));
    setFeeConditions(fee.conditions || '');
    setFeeModalOpen(true);
  };

  const handleSaveFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePack || !feeLabel.trim()) return;
    setFeeSaving(true);
    try {
      const now = new Date().toISOString();
      const qty = Math.max(1, Number(feeQuantity) || 1);
      const isPct = feeMode === 'capital_percentage';
      const pct = Math.max(0, Math.min(100, Number(feePercentage) || 0));
      const minAmt = Math.max(0, Number(feeMinimum) || 0);
      const baseOrUnit = isPct
        ? activePack.defaultCapital || 1000000
        : Math.max(0, Number(feeUnitRate) || 0);
      const computedUnit = computeAdminFeeUnitAmount(
        {
          calculationMode: feeMode,
          unitRate: baseOrUnit,
          ratePercentage: pct,
          minimumAmount: minAmt,
          amount: baseOrUnit,
        },
        activePack.defaultCapital || 1000000
      );

      const payload: FormalityAdminFee = {
        id: editingFee?.id ?? `form-fee-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        packId: activePack.id,
        entityId: activePack.entityId,
        category: activePack.activityType === 'Réglementée' ? feeCategory : 'base',
        label: feeLabel.trim(),
        quantity: qty,
        calculationMode: feeMode,
        unitRate: baseOrUnit,
        ...(isPct ? { ratePercentage: pct, minimumAmount: minAmt } : {}),
        amount: computedUnit * qty,
        conditions: feeConditions.trim(),
        orderIndex: editingFee ? editingFee.orderIndex : activeFees.length,
        updatedAt: now,
      };
      await saveFormalityAdminFee(payload, !editingFee);
      setFeeModalOpen(false);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Erreur lors de l’enregistrement du frais',
        description: err instanceof Error ? err.message : 'Vérifiez vos accès.',
      });
    } finally {
      setFeeSaving(false);
    }
  };

  // --- Document Form Handlers ---
  const openCreateDocModal = (defaultCategory: FormalityItemCategory = 'base') => {
    if (!activePack) return;
    setEditingDoc(null);
    setDocCategory(activePack.activityType === 'Réglementée' ? defaultCategory : 'base');
    setDocLabel('');
    setDocQuantity('1');
    setDocObservations('');
    setDocConditions('');
    setDocModalOpen(true);
  };

  const openEditDocModal = (docItem: FormalityDocumentItem) => {
    setEditingDoc(docItem);
    setDocCategory(normalizeFormalityItemCategory(docItem.category));
    setDocLabel(docItem.label);
    setDocQuantity(String(docItem.quantity));
    setDocObservations(docItem.observations || '');
    setDocConditions(docItem.conditions || '');
    setDocModalOpen(true);
  };

  const handleSaveDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePack || !docLabel.trim()) return;
    setDocSaving(true);
    try {
      const now = new Date().toISOString();
      const payload: FormalityDocumentItem = {
        id: editingDoc?.id ?? `form-doc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        packId: activePack.id,
        entityId: activePack.entityId,
        category: activePack.activityType === 'Réglementée' ? docCategory : 'base',
        label: docLabel.trim(),
        quantity: Math.max(1, Number(docQuantity) || 1),
        observations: docObservations.trim(),
        conditions: docConditions.trim(),
        orderIndex: editingDoc ? editingDoc.orderIndex : activeDocs.length,
        updatedAt: now,
      };
      await saveFormalityDocument(payload, !editingDoc);
      setDocModalOpen(false);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Erreur lors de l’enregistrement du document',
        description: err instanceof Error ? err.message : 'Vérifiez vos accès.',
      });
    } finally {
      setDocSaving(false);
    }
  };

  // --- Delete Handler ---
  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      if (deleteTarget.type === 'pack') {
        await deleteFormalityPack(deleteTarget.id);
      } else if (deleteTarget.type === 'fee') {
        await deleteFormalityAdminFee(deleteTarget.id);
      } else {
        await deleteFormalityDocument(deleteTarget.id);
      }
      setDeleteTarget(null);
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Suppression impossible',
        description: err instanceof Error ? err.message : 'Erreur inattendue.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleSeedDefaults = async () => {
    setSeedingDefaults(true);
    try {
      await seedDefaultFormalities();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Chargement impossible',
        description: err instanceof Error ? err.message : 'Vérifiez vos accès.',
      });
    } finally {
      setSeedingDefaults(false);
    }
  };

  const handleCsvFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setCsvRawText(text);
    e.target.value = '';
  };

  const handleConfirmCsvImport = async () => {
    if (parsedCsvPreview.length === 0) return;
    setCsvImporting(true);
    try {
      await importFormalitiesBundles(parsedCsvPreview, csvImportMode);
      const matchedFirst =
        csvImportMode === 'upsert'
          ? findMatchingFormalityPack(parsedCsvPreview[0].pack, formalityPacks)
          : undefined;
      setSelectedPackId(matchedFirst?.id ?? parsedCsvPreview[0].pack.id);
      setCsvModalOpen(false);
      setCsvRawText('');
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Import CSV échoué',
        description: err instanceof Error ? err.message : 'Vérifiez le format du fichier.',
      });
    } finally {
      setCsvImporting(false);
    }
  };

  const renderFeesCard = (opts: {
    title: string;
    subtitle: string;
    feesList: FormalityAdminFee[];
    subtotalLabel: string;
    subtotalAmount: number;
    addLabel: string;
    categoryForNew: FormalityItemCategory;
    emptyText: string;
  }) => (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-4 border-b border-slate-200">
        <div>
          <h3 className="text-base font-semibold text-[#19283E]">{opts.title}</h3>
          <p className="text-xs text-slate-500 mt-0.5">{opts.subtitle}</p>
        </div>
        {canEditFormalities && (
          <button
            type="button"
            onClick={() => openCreateFeeModal(opts.categoryForNew)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#19283E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#121D2E] transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5 text-[#C9A125]" />
            {opts.addLabel}
          </button>
        )}
      </div>

      {opts.feesList.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-500">{opts.emptyText}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50/80 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 text-left font-medium w-16">Qté</th>
                <th className="py-2.5 px-4 text-left font-medium">Détails</th>
                <th className="py-2.5 px-4 text-right font-medium whitespace-nowrap">
                  Base / Taux
                </th>
                <th className="py-2.5 px-4 text-right font-medium whitespace-nowrap">
                  Montant (Ar)
                </th>
                <th className="py-2.5 px-4 text-left font-medium">Conditions</th>
                {canEditFormalities && (
                  <th className="py-2.5 px-4 text-right font-medium w-24">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {opts.feesList.map((fee) => {
                const lineTotal = computeAdminFeeLineTotal(fee, simulatedCapital);
                const rateDisplay =
                  fee.calculationMode === 'capital_percentage'
                    ? `${fee.ratePercentage ?? 0}% (min ${formatCurrency(fee.minimumAmount ?? 0, 'MGA')})`
                    : formatCurrency(fee.unitRate, 'MGA');

                return (
                  <tr key={fee.id} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-3 px-4 tabular-nums text-slate-700 font-medium">
                      {fee.quantity}
                    </td>
                    <td className="py-3 px-4 text-slate-900 font-medium">{fee.label}</td>
                    <td className="py-3 px-4 text-right tabular-nums text-slate-600 whitespace-nowrap">
                      {rateDisplay}
                    </td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold text-[#19283E] whitespace-nowrap">
                      {formatCurrency(lineTotal, 'MGA')}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {fee.conditions || '—'}
                    </td>
                    {canEditFormalities && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditFeeModal(fee)}
                            aria-label={`Modifier le frais ${fee.label}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#19283E] transition-colors"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                type: 'fee',
                                id: fee.id,
                                label: fee.label,
                              })
                            }
                            aria-label={`Supprimer le frais ${fee.label}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="bg-slate-50/80 border-t border-slate-200">
              <tr>
                <td colSpan={3} className="py-3 px-4 text-right text-sm font-semibold text-[#19283E]">
                  {opts.subtotalLabel}
                </td>
                <td className="py-3 px-4 text-right tabular-nums text-base font-bold text-[#19283E] whitespace-nowrap">
                  {formatCurrency(opts.subtotalAmount, 'MGA')}
                </td>
                <td colSpan={canEditFormalities ? 2 : 1} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );

  const renderDocsCard = (opts: {
    title: string;
    subtitle: string;
    docsList: FormalityDocumentItem[];
    addLabel: string;
    categoryForNew: FormalityItemCategory;
    emptyText: string;
    showConditionsInline?: boolean;
  }) => (
    <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-[#19283E]">{opts.title}</h3>
            <p className="text-xs text-slate-500 mt-0.5">{opts.subtitle}</p>
          </div>
          {canEditFormalities && (
            <button
              type="button"
              onClick={() => openCreateDocModal(opts.categoryForNew)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#19283E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#121D2E] transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 text-[#C9A125]" />
              {opts.addLabel}
            </button>
          )}
        </div>

        {opts.showConditionsInline && activeConditions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="text-xs font-medium text-slate-500">Conditions actives :</span>
            {activeConditions.map((cond) => {
              const included = !excludedConditions.has(cond);
              return (
                <button
                  key={cond}
                  type="button"
                  onClick={() => toggleConditionFilter(cond)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap ${
                    included
                      ? 'bg-[#19283E] text-white border-[#19283E]'
                      : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 line-through'
                  }`}
                >
                  {cond}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {opts.docsList.length === 0 ? (
        <div className="p-6 text-center text-sm text-slate-500">{opts.emptyText}</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50/80 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="py-2.5 px-4 text-left font-medium w-20">Nombre</th>
                <th className="py-2.5 px-4 text-left font-medium">Document à fournir</th>
                <th className="py-2.5 px-4 text-left font-medium">Observations</th>
                <th className="py-2.5 px-4 text-left font-medium">Conditions</th>
                {canEditFormalities && (
                  <th className="py-2.5 px-4 text-right font-medium w-24">Actions</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {opts.docsList.map((docItem) => {
                const isExcluded =
                  Boolean(docItem.conditions.trim()) &&
                  excludedConditions.has(docItem.conditions.trim());
                return (
                  <tr
                    key={docItem.id}
                    className={`transition-colors ${
                      isExcluded ? 'bg-slate-50/60 opacity-45' : 'hover:bg-slate-50/70'
                    }`}
                  >
                    <td className="py-3 px-4 tabular-nums font-medium text-slate-700">
                      {docItem.quantity}
                    </td>
                    <td className="py-3 px-4 text-slate-900 font-medium">{docItem.label}</td>
                    <td className="py-3 px-4 text-xs text-slate-600">
                      {docItem.observations || '—'}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      {docItem.conditions || 'Commun (tous dossiers)'}
                    </td>
                    {canEditFormalities && (
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditDocModal(docItem)}
                            aria-label={`Modifier le document ${docItem.label}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-[#19283E] transition-colors"
                          >
                            <Edit2 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDeleteTarget({
                                type: 'doc',
                                id: docItem.id,
                                label: docItem.label,
                              })
                            }
                            aria-label={`Supprimer le document ${docItem.label}`}
                            className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-700 transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-[#19283E] text-balance">
            Formalités & Frais Administratifs
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {abcEntityName} · Référentiel des frais administratifs et pièces à fournir (Création, Modification, Domiciliation)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-[#19283E] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4 text-slate-500" />
            Exporter CSV
          </button>

          {canEditFormalities && (
            <>
              <button
                type="button"
                onClick={() => setCsvModalOpen(true)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-[#19283E] hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4 text-slate-500" />
                Importer CSV Excel
              </button>
              <button
                type="button"
                onClick={openCreatePackModal}
                className="inline-flex items-center gap-2 rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4 text-[#C9A125]" />
                Nouveau dossier formalité
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Rechercher statut, frais, pièce..."
              aria-label="Rechercher dans la base formalités"
              className="w-full rounded-lg border border-slate-200 bg-slate-50/60 pl-9 pr-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#19283E] focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={procedureFilter}
            onChange={(e) => setProcedureFilter(e.target.value as 'all' | FormalityProcedureType)}
            aria-label="Filtrer par type de démarche"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#19283E] focus:outline-none"
          >
            <option value="all">Toutes démarches</option>
            {FORMALITY_PROCEDURE_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {pt}
              </option>
            ))}
          </select>

          <select
            value={legalFormFilter}
            onChange={(e) => setLegalFormFilter(e.target.value)}
            aria-label="Filtrer par statut juridique"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#19283E] focus:outline-none"
          >
            <option value="all">Tous statuts juridiques</option>
            {legalStatusFilterOptions.map((lf) => (
              <option key={lf} value={lf}>
                {lf}
              </option>
            ))}
          </select>

          <select
            value={activityFilter}
            onChange={(e) => setActivityFilter(e.target.value as 'all' | FormalityActivityType)}
            aria-label="Filtrer par activité"
            className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#19283E] focus:outline-none"
          >
            <option value="all">Toutes activités</option>
            {FORMALITY_ACTIVITY_TYPES.map((at) => (
              <option key={at} value={at}>
                Activité {at}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
            {[
              { id: 'all', label: 'Tous' },
              { id: 'avec', label: 'Avec dom.' },
              { id: 'sans', label: 'Sans dom.' },
            ].map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDomiciliationFilter(opt.id as 'all' | 'avec' | 'sans')}
                className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  domiciliationFilter === opt.id
                    ? 'bg-white text-[#19283E] shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Empty State when DB has no packs yet */}
      {formalityPacks.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <EmptyState
            icon={<Landmark className="h-6 w-6" />}
            title="Base formalités vide"
            description="Chargez en un clic la base initiale Création d'Entreprise (EI & SARL/SARLU, avec et sans domiciliation) issue de votre fichier Excel, ou créez un nouveau dossier personnalisé."
            action={
              canEditFormalities ? (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    disabled={seedingDefaults}
                    onClick={handleSeedDefaults}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#19283E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-[#C9A125]" />
                    {seedingDefaults ? 'Chargement...' : 'Charger la base initiale (4 dossiers CSV)'}
                  </button>
                  <button
                    type="button"
                    onClick={openCreatePackModal}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
                  >
                    <Plus className="h-4 w-4" />
                    Créer manuellement
                  </button>
                </div>
              ) : undefined
            }
          />
        </div>
      ) : filteredPacks.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <EmptyState
            icon={<Search className="h-6 w-6" />}
            title="Aucun dossier ne correspond aux filtres"
            description="Modifiez vos filtres ou votre recherche pour retrouver une formalité."
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Left Column: Pack Directory */}
          <div className="xl:col-span-4 rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 bg-slate-50/70">
              <h2 className="text-sm font-semibold text-[#19283E]">
                Dossiers disponibles ({filteredPacks.length})
              </h2>
              {canEditFormalities && missingDefaultPacksCount > 0 && (
                <button
                  type="button"
                  disabled={seedingDefaults}
                  onClick={handleSeedDefaults}
                  className="text-xs font-medium text-[#19283E] hover:text-[#C9A125] transition-colors whitespace-nowrap"
                >
                  + Compléter base CSV ({missingDefaultPacksCount})
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {filteredPacks.map((pack) => {
                const isSelected = pack.id === activePack?.id;
                const pFees = formalityAdminFees.filter((f) => f.packId === pack.id);
                const pDocs = formalityDocuments.filter((d) => d.packId === pack.id);
                const pTotal = computePackAdminFeesTotal(pFees, pack.defaultCapital || 1000000);

                return (
                  <button
                    key={pack.id}
                    type="button"
                    onClick={() => handleSelectPack(pack)}
                    className={`w-full text-left px-4 py-3.5 transition-colors block ${
                      isSelected
                        ? 'bg-[#19283E]/[0.04] ring-1 ring-inset ring-[#19283E]/20'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-[#19283E] truncate">
                          {pack.title}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          {pack.procedureType}
                          <span aria-hidden="true"> · </span>
                          {pack.activityType}
                          <span aria-hidden="true"> · </span>
                          {pack.legalForm}
                          <span aria-hidden="true"> · </span>
                          {pack.withDomiciliation ? 'Avec domiciliation' : 'Sans domiciliation'}
                        </p>
                      </div>
                      <span className="tabular-nums text-xs font-semibold text-[#19283E] whitespace-nowrap shrink-0">
                        {formatCurrency(pTotal, 'MGA')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
                      {pFees.length} frais · {pDocs.length} document(s)
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Column: Active Pack Details + Editable Tables */}
          {activePack && (
            <div className="xl:col-span-8 space-y-6">
              {/* Summary & Actions Surface */}
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="space-y-3">
                  <div className="min-w-0 space-y-1.5">
                    <h2 className="font-display text-xl font-bold text-[#19283E] text-balance">
                      {activePack.title}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                      <span>{activePack.procedureType}</span>
                      <span aria-hidden="true">·</span>
                      <span>Activité {activePack.activityType}</span>
                      <span aria-hidden="true">·</span>
                      <span>Statut {activePack.legalForm}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        Domiciliation :{' '}
                        <strong className="font-semibold text-slate-700">
                          {activePack.withDomiciliation ? 'AVEC' : 'SANS'}
                        </strong>
                      </span>
                    </div>
                    {activePack.notes && (
                      <p className="text-xs text-slate-600 pt-0.5">{activePack.notes}</p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleCopyClientSummary}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#C9A125] px-3.5 py-2 text-xs font-semibold text-[#19283E] hover:bg-[#DBB361] transition-colors whitespace-nowrap shrink-0"
                    >
                      {copiedSummary ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedSummary ? 'Copié' : 'Copier pour le client'}
                    </button>

                    {canEditFormalities && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditPackModal(activePack)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          Modifier
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const created = await duplicateFormalityPack(activePack.id);
                            if (created) setSelectedPackId(created.id);
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          <CopyPlus className="h-3.5 w-3.5" />
                          Dupliquer
                        </button>
                        {formalityPacks.length > 1 && (
                          <button
                            type="button"
                            onClick={openReuseItemsModal}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                          >
                            <FolderInput className="h-3.5 w-3.5" />
                            Reprendre d’un dossier
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setDeleteTarget({
                              type: 'pack',
                              id: activePack.id,
                              label: activePack.title,
                            })
                          }
                          aria-label={`Supprimer le dossier ${activePack.title}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 transition-colors whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Supprimer
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Capital Simulator + Totals Strip */}
                <div
                  className={`pt-4 border-t border-slate-100 grid grid-cols-1 gap-4 items-end ${
                    isRegulatedPack ? 'sm:grid-cols-2 lg:grid-cols-4' : 'sm:grid-cols-3'
                  }`}
                >
                  <div>
                    <label
                      htmlFor="capital-simulator-input"
                      className="block text-xs font-medium text-slate-600 mb-1"
                    >
                      Capital social simulé (Ar)
                    </label>
                    <input
                      id="capital-simulator-input"
                      type="number"
                      min={0}
                      step={100000}
                      value={simulatedCapital}
                      onChange={(e) => setSimulatedCapital(Math.max(0, Number(e.target.value) || 0))}
                      className="tabular-nums w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm font-medium text-[#19283E] focus:border-[#19283E] focus:bg-white focus:outline-none"
                    />
                  </div>

                  {isRegulatedPack ? (
                    <>
                      <div className="sm:text-right">
                        <p className="text-xs text-slate-500">Frais de base</p>
                        <p className="tabular-nums text-base font-bold text-[#19283E]">
                          {formatCurrency(baseFeesTotal, 'MGA')}
                        </p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-xs text-slate-500">Frais spécifiques</p>
                        <p className="tabular-nums text-base font-bold text-[#19283E]">
                          {formatCurrency(specificFeesTotal, 'MGA')}
                        </p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-xs text-slate-500">
                          Total frais · Docs ({visibleClientDocs.length}/{activeDocs.length})
                        </p>
                        <p className="tabular-nums text-xl font-bold text-[#19283E]">
                          {formatCurrency(activeFeesTotal, 'MGA')}
                        </p>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="sm:text-right">
                        <p className="text-xs text-slate-500">Documents retenus</p>
                        <p className="tabular-nums text-lg font-bold text-[#19283E]">
                          {visibleClientDocs.length} / {activeDocs.length}
                        </p>
                      </div>
                      <div className="sm:text-right">
                        <p className="text-xs text-slate-500">Sous-total frais administratifs</p>
                        <p className="tabular-nums text-xl font-bold text-[#19283E]">
                          {formatCurrency(activeFeesTotal, 'MGA')}
                        </p>
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* Section 1: Frais Administratifs */}
              {isRegulatedPack ? (
                <>
                  {renderFeesCard({
                    title: '1A. Frais administratifs de base',
                    subtitle:
                      'Frais de constitution ou formalité de base applicables quel que soit l’agrément.',
                    feesList: baseFees,
                    subtotalLabel: 'Sous-total frais administratifs de base',
                    subtotalAmount: baseFeesTotal,
                    addLabel: 'Ajouter un frais de base',
                    categoryForNew: 'base',
                    emptyText: 'Aucun frais administratif de base configuré.',
                  })}

                  {renderFeesCard({
                    title: '1B. Frais administratifs spécifiques à l’activité',
                    subtitle:
                      'Droits d’agrément, autorisations sectorielles et frais spécifiques à l’activité réglementée.',
                    feesList: specificFees,
                    subtotalLabel: 'Sous-total frais spécifiques à l’activité',
                    subtotalAmount: specificFeesTotal,
                    addLabel: 'Ajouter un frais spécifique',
                    categoryForNew: 'specific',
                    emptyText: 'Aucun frais spécifique à l’activité configuré.',
                  })}
                </>
              ) : (
                renderFeesCard({
                  title: '1. Frais administratifs',
                  subtitle:
                    'Les lignes basées sur un % du capital s’ajustent automatiquement selon le capital simulé ci-dessus.',
                  feesList: activeFees,
                  subtotalLabel: 'Sous-total frais administratifs',
                  subtotalAmount: activeFeesTotal,
                  addLabel: 'Ajouter un frais',
                  categoryForNew: 'base',
                  emptyText: 'Aucune ligne de frais administratif configurée pour ce dossier.',
                })
              )}

              {/* Section 2: Liste des documents à fournir */}
              {isRegulatedPack ? (
                <>
                  {activeConditions.length > 0 && (
                    <div className="rounded-xl border border-slate-200 bg-white px-5 py-3.5 flex flex-wrap items-center gap-2">
                      <span className="text-xs font-medium text-slate-500">
                        Filtrer les conditions :
                      </span>
                      {activeConditions.map((cond) => {
                        const included = !excludedConditions.has(cond);
                        return (
                          <button
                            key={cond}
                            type="button"
                            onClick={() => toggleConditionFilter(cond)}
                            className={`rounded-md px-2.5 py-1 text-xs font-medium border transition-colors whitespace-nowrap ${
                              included
                                ? 'bg-[#19283E] text-white border-[#19283E]'
                                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 line-through'
                            }`}
                          >
                            {cond}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {renderDocsCard({
                    title: '2A. Liste des documents à fournir de base',
                    subtitle: 'Pièces communes exigées pour la formalité juridique de base.',
                    docsList: baseDocs,
                    addLabel: 'Ajouter un document de base',
                    categoryForNew: 'base',
                    emptyText: 'Aucun document de base configuré.',
                  })}

                  {renderDocsCard({
                    title: '2B. Liste des documents à fournir pour l’agrément',
                    subtitle:
                      'Pièces complémentaires requises pour l’obtention de l’agrément ou de l’autorisation d’exercer.',
                    docsList: specificDocs,
                    addLabel: 'Ajouter un document pour l’agrément',
                    categoryForNew: 'specific',
                    emptyText: 'Aucun document d’agrément configuré.',
                  })}
                </>
              ) : (
                renderDocsCard({
                  title: '2. Liste des documents à fournir',
                  subtitle:
                    'Décochez une condition ci-dessous pour filtrer la liste avant de copier le dossier client.',
                  docsList: activeDocs,
                  addLabel: 'Ajouter un document',
                  categoryForNew: 'base',
                  emptyText: 'Aucun document configuré pour ce dossier.',
                  showConditionsInline: true,
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Modal: Pack Create / Edit */}
      <Modal
        open={packModalOpen}
        onClose={() => setPackModalOpen(false)}
        title={editingPack ? 'Modifier le dossier formalité' : 'Nouveau dossier formalité'}
        subtitle="Définissez la démarche, le statut juridique et la domiciliation."
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={handleSavePack} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Type de démarche
              </label>
              <select
                value={packProcedure}
                onChange={(e) => setPackProcedure(e.target.value as FormalityProcedureType)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                {FORMALITY_PROCEDURE_TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Type d’activité
              </label>
              <select
                value={packActivity}
                onChange={(e) => setPackActivity(e.target.value as FormalityActivityType)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                {FORMALITY_ACTIVITY_TYPES.map((at) => (
                  <option key={at} value={at}>
                    {at}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="pack-legal-form" className="block text-xs font-medium text-slate-700 mb-1">
                Statut juridique
              </label>
              <select
                id="pack-legal-form"
                value={packLegalForm}
                onChange={(e) => setPackLegalForm(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                {packLegalForm &&
                  !FORMALITY_LEGAL_STATUS_OPTIONS.includes(
                    packLegalForm as (typeof FORMALITY_LEGAL_STATUS_OPTIONS)[number]
                  ) && <option value={packLegalForm}>{packLegalForm}</option>}
                {FORMALITY_LEGAL_STATUS_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Domiciliation Arena Business Center
              </label>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100">
                <button
                  type="button"
                  onClick={() => setPackWithDom(true)}
                  className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                    packWithDom ? 'bg-white text-[#19283E] shadow-xs font-semibold' : 'text-slate-600'
                  }`}
                >
                  AVEC
                </button>
                <button
                  type="button"
                  onClick={() => setPackWithDom(false)}
                  className={`flex-1 rounded-md py-1.5 text-xs font-medium transition-colors ${
                    !packWithDom ? 'bg-white text-[#19283E] shadow-xs font-semibold' : 'text-slate-600'
                  }`}
                >
                  SANS
                </button>
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Intitulé du dossier
            </label>
            <input
              type="text"
              required
              value={packTitle}
              onChange={(e) => {
                setPackTitleManual(true);
                setPackTitle(e.target.value);
              }}
              placeholder="Ex : Modification gérant SARL — Avec domiciliation"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          {!editingPack && formalityPacks.length > 0 && (
            <div>
              <label htmlFor="pack-template-select" className="block text-xs font-medium text-slate-700 mb-1">
                Reprendre frais & documents depuis un dossier existant (optionnel)
              </label>
              <select
                id="pack-template-select"
                value={packTemplateId}
                onChange={(e) => setPackTemplateId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                <option value="">Aucun — démarrer un dossier vierge</option>
                {formalityPacks.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Capital social de référence par défaut (Ar)
            </label>
            <input
              type="number"
              min={0}
              step={100000}
              value={packDefaultCapital}
              onChange={(e) => setPackDefaultCapital(e.target.value)}
              className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Notes / Précisions (optionnel)
            </label>
            <textarea
              rows={2}
              value={packNotes}
              onChange={(e) => setPackNotes(e.target.value)}
              placeholder="Délai moyen, remarques spécifiques..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setPackModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={packSaving}
              className="rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-60"
            >
              {packSaving ? 'Enregistrement...' : editingPack ? 'Enregistrer' : 'Créer le dossier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Reuse Fees / Docs into Active Pack */}
      <Modal
        open={reuseModalOpen}
        onClose={() => setReuseModalOpen(false)}
        title="Reprendre des éléments d’un autre dossier"
        subtitle={activePack ? `Ajouter directement dans : ${activePack.title}` : undefined}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleConfirmReuseItems} className="space-y-4">
          <div>
            <label htmlFor="reuse-source-pack" className="block text-xs font-medium text-slate-700 mb-1">
              Dossier source à récupérer
            </label>
            <select
              id="reuse-source-pack"
              value={reuseSourcePackId}
              onChange={(e) => setReuseSourcePackId(e.target.value)}
              className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            >
              {formalityPacks
                .filter((p) => p.id !== activePack?.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
            </select>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={reuseIncludeFees}
                onChange={(e) => setReuseIncludeFees(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#19283E] focus:ring-[#19283E]"
              />
              <span>Reprendre les frais administratifs</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={reuseIncludeDocs}
                onChange={(e) => setReuseIncludeDocs(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-[#19283E] focus:ring-[#19283E]"
              />
              <span>Reprendre la liste des documents à fournir</span>
            </label>
          </div>

          {activePack?.activityType === 'Réglementée' && (
            <div>
              <label htmlFor="reuse-target-category" className="block text-xs font-medium text-slate-700 mb-1">
                Destination dans ce dossier réglementé
              </label>
              <select
                id="reuse-target-category"
                value={reuseTargetCategory}
                onChange={(e) =>
                  setReuseTargetCategory(e.target.value as 'preserve' | FormalityItemCategory)
                }
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                <option value="preserve">Conserver l’origine (dossier non réglementé → de base)</option>
                <option value="base">Placer dans les sections « de base »</option>
                <option value="specific">Placer dans les sections « spécifiques / agrément »</option>
              </select>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setReuseModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={reuseSaving || !reuseSourcePackId || (!reuseIncludeFees && !reuseIncludeDocs)}
              className="rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-60"
            >
              {reuseSaving ? 'Ajout en cours...' : 'Ajouter au dossier'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Fee Create / Edit */}
      <Modal
        open={feeModalOpen}
        onClose={() => setFeeModalOpen(false)}
        title={editingFee ? 'Modifier la ligne de frais' : 'Ajouter un frais administratif'}
        subtitle={activePack?.title}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveFee} className="space-y-4">
          {activePack?.activityType === 'Réglementée' && (
            <div>
              <label htmlFor="fee-category-select" className="block text-xs font-medium text-slate-700 mb-1">
                Section de frais
              </label>
              <select
                id="fee-category-select"
                value={feeCategory}
                onChange={(e) => setFeeCategory(e.target.value as FormalityItemCategory)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                <option value="base">Frais administratifs de base</option>
                <option value="specific">Frais administratifs spécifiques à l’activité</option>
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Détails / Libellé du frais
            </label>
            <input
              type="text"
              required
              value={feeLabel}
              onChange={(e) => setFeeLabel(e.target.value)}
              placeholder="Ex : Enregistrement Statut (5% du capital pour minimum 20 000 Ar)"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Quantité</label>
              <input
                type="number"
                min={1}
                required
                value={feeQuantity}
                onChange={(e) => setFeeQuantity(e.target.value)}
                className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Mode de calcul
              </label>
              <select
                value={feeMode}
                onChange={(e) => setFeeMode(e.target.value as FormalityFeeCalculationMode)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                <option value="fixed">Montant fixe (Ar)</option>
                <option value="capital_percentage">% du capital (avec minimum)</option>
              </select>
            </div>
          </div>

          {feeMode === 'fixed' ? (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Taux unitaire (Ar)
              </label>
              <input
                type="number"
                min={0}
                step={500}
                required
                value={feeUnitRate}
                onChange={(e) => setFeeUnitRate(e.target.value)}
                className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Taux (% du capital)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  required
                  value={feePercentage}
                  onChange={(e) => setFeePercentage(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Plancher minimum (Ar)
                </label>
                <input
                  type="number"
                  min={0}
                  step={1000}
                  required
                  value={feeMinimum}
                  onChange={(e) => setFeeMinimum(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Conditions (optionnel)
            </label>
            <input
              type="text"
              value={feeConditions}
              onChange={(e) => setFeeConditions(e.target.value)}
              placeholder="Ex : Si activité soumise à agrément..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setFeeModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={feeSaving}
              className="rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-60"
            >
              {feeSaving ? 'Enregistrement...' : editingFee ? 'Enregistrer' : 'Ajouter'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Document Create / Edit */}
      <Modal
        open={docModalOpen}
        onClose={() => setDocModalOpen(false)}
        title={editingDoc ? 'Modifier le document à fournir' : 'Ajouter un document à fournir'}
        subtitle={activePack?.title}
        maxWidthClass="max-w-lg"
      >
        <form onSubmit={handleSaveDoc} className="space-y-4">
          {activePack?.activityType === 'Réglementée' && (
            <div>
              <label htmlFor="doc-category-select" className="block text-xs font-medium text-slate-700 mb-1">
                Section de documents
              </label>
              <select
                id="doc-category-select"
                value={docCategory}
                onChange={(e) => setDocCategory(e.target.value as FormalityItemCategory)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                <option value="base">Liste des documents à fournir de base</option>
                <option value="specific">Liste des documents à fournir pour l’agrément</option>
              </select>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Nombre</label>
              <input
                type="number"
                min={1}
                required
                value={docQuantity}
                onChange={(e) => setDocQuantity(e.target.value)}
                className="tabular-nums w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Désignation du document
              </label>
              <input
                type="text"
                required
                value={docLabel}
                onChange={(e) => setDocLabel(e.target.value)}
                placeholder="Ex : Certificat de résidence Originale"
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Observations (optionnel)
            </label>
            <input
              type="text"
              value={docObservations}
              onChange={(e) => setDocObservations(e.target.value)}
              placeholder="Ex : Modèle fourni par ARENA BUSINESS CENTER"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Condition d’applicabilité (optionnel)
            </label>
            <input
              type="text"
              list="doc-condition-suggestions"
              value={docConditions}
              onChange={(e) => setDocConditions(e.target.value)}
              placeholder="Ex : Nationalité Malagasy, Locataire, Par ARENA BUSINESS CENTER..."
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
            />
            <datalist id="doc-condition-suggestions">
              {CONDITION_SUGGESTIONS.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setDocModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={docSaving}
              className="rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-60"
            >
              {docSaving ? 'Enregistrement...' : editingDoc ? 'Enregistrer' : 'Ajouter'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Modal: Delete Confirmation */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Confirmer la suppression"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            Voulez-vous vraiment supprimer{' '}
            <strong className="font-semibold text-[#19283E]">{deleteTarget?.label}</strong> ?
            {deleteTarget?.type === 'pack' &&
              ' Tous les frais administratifs et documents associés à ce dossier seront également supprimés.'}
          </p>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={handleConfirmDelete}
              className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60"
            >
              {deleting ? 'Suppression...' : 'Supprimer'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Modal: CSV Import */}
      <Modal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        title="Importer une base Excel (CSV point-virgule)"
        subtitle="Compatible avec votre tableau « Base de calcul » (Création, Modification, Domiciliation)."
        maxWidthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Démarche par défaut pour l’import
              </label>
              <select
                value={csvProcedureType}
                onChange={(e) => setCsvProcedureType(e.target.value as FormalityProcedureType)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-[#19283E] focus:outline-none"
              >
                {FORMALITY_PROCEDURE_TYPES.map((pt) => (
                  <option key={pt} value={pt}>
                    {pt}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Sélectionner un fichier CSV
              </label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleCsvFileUpload}
                className="block w-full text-xs text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-[#19283E] file:px-3 file:py-2 file:text-xs file:font-semibold file:text-white hover:file:bg-[#121D2E]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Ou coller le contenu CSV (séparateur « ; »)
            </label>
            <textarea
              rows={5}
              value={csvRawText}
              onChange={(e) => setCsvRawText(e.target.value)}
              placeholder="Activité;NON - RÈGLEMENTÉE;;;;&#10;Statut Juridique;EI;;;;&#10;Domiciliation;SANS;;;;"
              className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800 focus:border-[#19283E] focus:outline-none"
            />
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <p className="text-xs font-medium text-slate-700">Comportement si un dossier existe déjà</p>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="csv-import-mode"
                checked={csvImportMode === 'upsert'}
                onChange={() => setCsvImportMode('upsert')}
                className="text-[#19283E] focus:ring-[#19283E]"
              />
              <span>Mettre à jour les dossiers correspondants et ajouter les nouveaux (recommandé)</span>
            </label>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="radio"
                name="csv-import-mode"
                checked={csvImportMode === 'append_new'}
                onChange={() => setCsvImportMode('append_new')}
                className="text-[#19283E] focus:ring-[#19283E]"
              />
              <span>Toujours créer de nouveaux dossiers séparés</span>
            </label>
          </div>

          {parsedCsvPreview.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
              <p className="text-xs font-semibold text-[#19283E] flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-[#C9A125]" />
                Aperçu détecté : {parsedCsvPreview.length} dossier(s)
              </p>
              <div className="space-y-1">
                {parsedCsvPreview.map((b) => {
                  const willUpdate =
                    csvImportMode === 'upsert' &&
                    Boolean(findMatchingFormalityPack(b.pack, formalityPacks));
                  return (
                    <div
                      key={b.pack.id}
                      className="flex items-center justify-between gap-2 text-xs text-slate-700"
                    >
                      <span className="truncate">
                        {b.pack.title}{' '}
                        <span className="text-slate-500">
                          ({willUpdate ? 'mise à jour' : 'nouveau'})
                        </span>
                      </span>
                      <span className="tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                        {b.fees.length} frais · {b.documents.length} doc(s) ·{' '}
                        {formatCurrency(
                          computePackAdminFeesTotal(b.fees, b.pack.defaultCapital),
                          'MGA'
                        )}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCsvModalOpen(false)}
              className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Annuler
            </button>
            <button
              type="button"
              disabled={csvImporting || parsedCsvPreview.length === 0}
              onClick={handleConfirmCsvImport}
              className="rounded-lg bg-[#19283E] px-4 py-2 text-sm font-semibold text-white hover:bg-[#121D2E] disabled:opacity-50"
            >
              {csvImporting
                ? 'Import en cours...'
                : `Importer ${parsedCsvPreview.length || ''} dossier(s)`}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
