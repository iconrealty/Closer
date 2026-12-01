import React, { useState, useEffect, useRef } from 'react';
import { useCrm } from '../../context/CrmContext';
import { Client, SellerPropertyInfo } from '../../types/crm';
import { buildSellerCmaChatGptUrl, buildSellerCmaPrompt } from '../../utils/zillow';
import { formatCurrency } from '../../utils/formatters';
import {
  Search,
  ExternalLink,
  Check,
  Save,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Copy,
  ChevronDown,
  ChevronUp,
  Calculator,
} from 'lucide-react';
import { PropertyPdfUploader } from './PropertyPdfUploader';

interface SellerPropertyTabProps {
  client: Client;
}

const PROPERTY_TYPES = [
  'Single Family',
  'Townhouse',
  'Condo',
  'Multi-Family',
  'Mobile Home',
  'Land / Lot',
];

const CONDITION_OPTIONS = [
  'Turnkey / Remodeled',
  'Well-Maintained',
  'Original / Needs Updating',
  'Fixer / Value-Add',
];

function formatWithCommas(num?: number): string {
  if (num === undefined || num === null || !Number.isFinite(num) || num <= 0) return '';
  return Math.round(num).toLocaleString('en-US');
}

function parseFormattedDigits(raw: string): number {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return 0;
  return Number(digits);
}

function findCursorPosAfterDigits(formatted: string, digitCount: number): number {
  if (digitCount <= 0) return 0;
  let seen = 0;
  for (let i = 0; i < formatted.length; i += 1) {
    if (/\d/.test(formatted[i])) {
      seen += 1;
      if (seen === digitCount) return i + 1;
    }
  }
  return formatted.length;
}

export const SellerPropertyTab: React.FC<SellerPropertyTabProps> = ({
  client,
}) => {
  const {
    saveSellerProperty,
    setHasUnsavedCriteria,
    unsavedCriteriaWarningTick,
    triggerUnsavedCriteriaWarning,
  } = useCrm();

  const topBarRef = useRef<HTMLDivElement>(null);

  const getInitialProperty = (): SellerPropertyInfo => {
    const sp = client.sellerProperty;
    const fallbackCity =
      client.primaryLocation ||
      (client.locations && client.locations[0] !== 'Metropolitan Area' ? client.locations[0] : '') ||
      '';
    return {
      address: sp?.address || '',
      city: sp?.city || fallbackCity,
      state: sp?.state || 'CA',
      zipCode: sp?.zipCode || '',
      propertyType: sp?.propertyType || client.propertyTypes?.[0] || 'Single Family',
      beds: sp?.beds ?? client.bedsMin ?? 3,
      baths: sp?.baths ?? client.bathsMin ?? 2,
      sqft: sp?.sqft ?? (client.minSqft && client.minSqft > 500 ? client.minSqft : 1800),
      lotSize: sp?.lotSize || '',
      yearBuilt: sp?.yearBuilt,
      stories: sp?.stories || client.stories || 'Any',
      garageSpaces: sp?.garageSpaces || '',
      condition: sp?.condition || 'Well-Maintained',
      upgradesAndFeatures: sp?.upgradesAndFeatures || '',
      reasonForSelling: sp?.reasonForSelling ?? client.criteriaNotes ?? '',
      desiredTimeline: sp?.desiredTimeline || client.timeframe || '',
      competitivePrice: sp?.competitivePrice,
      marketPrice: sp?.marketPrice,
      aspirationalPrice: sp?.aspirationalPrice,
    };
  };

  const initial = getInitialProperty();
  const [address, setAddress] = useState(initial.address);
  const [city, setCity] = useState(initial.city);
  const [stateCode, setStateCode] = useState(initial.state || 'CA');
  const [zipCode, setZipCode] = useState(initial.zipCode || '');
  const [propertyType, setPropertyType] = useState(initial.propertyType);
  const [beds, setBeds] = useState<number>(initial.beds);
  const [baths, setBaths] = useState<number>(initial.baths);
  const [sqftInput, setSqftInput] = useState<string>(formatWithCommas(initial.sqft));
  const [lotSize, setLotSize] = useState(initial.lotSize || '');
  const [yearBuiltInput, setYearBuiltInput] = useState(
    initial.yearBuilt ? String(initial.yearBuilt) : ''
  );
  const [stories, setStories] = useState(initial.stories || 'Any');
  const [garageSpaces, setGarageSpaces] = useState(initial.garageSpaces || '');
  const [condition, setCondition] = useState(initial.condition || 'Well-Maintained');
  const [upgradesAndFeatures, setUpgradesAndFeatures] = useState(
    initial.upgradesAndFeatures || ''
  );
  const [reasonForSelling, setReasonForSelling] = useState(initial.reasonForSelling || '');
  const [desiredTimeline, setDesiredTimeline] = useState(initial.desiredTimeline || '');

  const [competitiveInput, setCompetitiveInput] = useState<string>(
    formatWithCommas(initial.competitivePrice)
  );
  const [marketInput, setMarketInput] = useState<string>(formatWithCommas(initial.marketPrice));
  const [aspirationalInput, setAspirationalInput] = useState<string>(
    formatWithCommas(initial.aspirationalPrice)
  );

  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [unsavedWarningMsg, setUnsavedWarningMsg] = useState<string | null>(null);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  // Seller Net Proceeds Simulator state
  const defaultSimPrice =
    initial.marketPrice || initial.competitivePrice || initial.aspirationalPrice || 0;
  const [simPriceInput, setSimPriceInput] = useState<string>(formatWithCommas(defaultSimPrice));
  const [mortgagePayoffInput, setMortgagePayoffInput] = useState<string>('');
  const [sellingCostPctInput, setSellingCostPctInput] = useState<string>('6');
  const [escrowFeesInput, setEscrowFeesInput] = useState<string>('');
  const [taxesFeesInput, setTaxesFeesInput] = useState<string>('');
  const [creditsRepairsInput, setCreditsRepairsInput] = useState<string>('');
  const [activeSimTier, setActiveSimTier] = useState<
    'competitive' | 'market' | 'aspirational' | null
  >(
    initial.marketPrice
      ? 'market'
      : initial.competitivePrice
      ? 'competitive'
      : initial.aspirationalPrice
      ? 'aspirational'
      : null
  );
  const [copiedNetProceeds, setCopiedNetProceeds] = useState(false);

  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetDraftFromClient = () => {
    const next = getInitialProperty();
    setAddress(next.address);
    setCity(next.city);
    setStateCode(next.state || 'CA');
    setZipCode(next.zipCode || '');
    setPropertyType(next.propertyType);
    setBeds(next.beds);
    setBaths(next.baths);
    setSqftInput(formatWithCommas(next.sqft));
    setLotSize(next.lotSize || '');
    setYearBuiltInput(next.yearBuilt ? String(next.yearBuilt) : '');
    setStories(next.stories || 'Any');
    setGarageSpaces(next.garageSpaces || '');
    setCondition(next.condition || 'Well-Maintained');
    setUpgradesAndFeatures(next.upgradesAndFeatures || '');
    setReasonForSelling(next.reasonForSelling || '');
    setDesiredTimeline(next.desiredTimeline || '');
    setCompetitiveInput(formatWithCommas(next.competitivePrice));
    setMarketInput(formatWithCommas(next.marketPrice));
    setAspirationalInput(formatWithCommas(next.aspirationalPrice));
    const nextSimDefault = next.marketPrice || next.competitivePrice || next.aspirationalPrice || 0;
    setSimPriceInput(formatWithCommas(nextSimDefault));
    setActiveSimTier(
      next.marketPrice
        ? 'market'
        : next.competitivePrice
        ? 'competitive'
        : next.aspirationalPrice
        ? 'aspirational'
        : null
    );
    setHasUnsavedChanges(false);
    setHasUnsavedCriteria(false);
    setUnsavedWarningMsg(null);
    setSaveErrorMsg(null);
  };

  useEffect(() => {
    resetDraftFromClient();
    setMortgagePayoffInput('');
    setSellingCostPctInput('6');
    setEscrowFeesInput('');
    setTaxesFeesInput('');
    setCreditsRepairsInput('');
    setCopiedNetProceeds(false);
    setJustSaved(false);
  }, [client.id]);

  const serializedSellerProperty = JSON.stringify(client.sellerProperty ?? null);
  useEffect(() => {
    if (!hasUnsavedChanges) {
      resetDraftFromClient();
    }
  }, [serializedSellerProperty]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    return () => {
      setHasUnsavedCriteria(false);
    };
  }, [setHasUnsavedCriteria]);

  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (unsavedCriteriaWarningTick > 0 && hasUnsavedChanges) {
      setUnsavedWarningMsg(
        'Save property information before opening the CMA Report or leaving this page.'
      );
      topBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [unsavedCriteriaWarningTick, hasUnsavedChanges]);

  const markDirty = () => {
    setHasUnsavedChanges(true);
    setHasUnsavedCriteria(true);
    setJustSaved(false);
    setSaveErrorMsg(null);
  };

  const handleCommaNumericChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void
  ) => {
    const input = e.target;
    const raw = input.value;
    const cursorPos = input.selectionStart ?? raw.length;
    const digitsBeforeCursor = raw.slice(0, cursorPos).replace(/\D/g, '').length;
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 9);
    const formatted = digitsOnly ? Number(digitsOnly).toLocaleString('en-US') : '';

    markDirty();
    setter(formatted);

    requestAnimationFrame(() => {
      const nextPos = findCursorPosAfterDigits(formatted, digitsBeforeCursor);
      input.setSelectionRange(nextPos, nextPos);
    });
  };

  const buildPropertyPayload = (): SellerPropertyInfo => {
    const parsedSqft = parseFormattedDigits(sqftInput);
    const parsedYear = Number(yearBuiltInput.replace(/\D/g, ''));
    const parsedComp = parseFormattedDigits(competitiveInput);
    const parsedMarket = parseFormattedDigits(marketInput);
    const parsedAspirational = parseFormattedDigits(aspirationalInput);

    const payload: SellerPropertyInfo = {
      address: address.trim(),
      city: city.trim(),
      state: stateCode.trim() || undefined,
      zipCode: zipCode.trim() || undefined,
      propertyType: propertyType || 'Single Family',
      beds: beds || 3,
      baths: baths || 2,
      sqft: parsedSqft > 0 ? parsedSqft : 1800,
      lotSize: lotSize.trim() || undefined,
      yearBuilt: parsedYear >= 1600 && parsedYear <= 2100 ? parsedYear : undefined,
      stories: stories || undefined,
      garageSpaces: garageSpaces.trim() || undefined,
      condition: condition || undefined,
      upgradesAndFeatures: upgradesAndFeatures.trim() || undefined,
      reasonForSelling: reasonForSelling.trim() || undefined,
      desiredTimeline: desiredTimeline.trim() || undefined,
      competitivePrice: parsedComp > 0 ? parsedComp : undefined,
      marketPrice: parsedMarket > 0 ? parsedMarket : undefined,
      aspirationalPrice: parsedAspirational > 0 ? parsedAspirational : undefined,
      cmaSummary: client.sellerProperty?.cmaSummary,
      cmaTalkingPoints: client.sellerProperty?.cmaTalkingPoints,
      cmaComps: client.sellerProperty?.cmaComps,
    };
    return payload;
  };

  const handleSaveProperty = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveErrorMsg(null);

    const sellerProperty = buildPropertyPayload();
    const minBudget = sellerProperty.competitivePrice || sellerProperty.marketPrice || client.targetPriceMin;
    const maxBudget = sellerProperty.aspirationalPrice || sellerProperty.marketPrice || client.targetPriceMax;

    const clientUpdates: Partial<Client> = {
      criteriaNotes: sellerProperty.reasonForSelling ?? '',
    };

    // Keep list-view city/price summary informative for pure sellers
    if (client.type === 'seller') {
      if (sellerProperty.city) {
        clientUpdates.primaryLocation = sellerProperty.city;
        clientUpdates.locations = [sellerProperty.city];
      }
      if (minBudget > 0 || maxBudget > 0) {
        clientUpdates.targetPriceMin = minBudget || maxBudget;
        clientUpdates.targetPriceMax = Math.max(minBudget || 0, maxBudget || 0);
      }
    }

    try {
      const result = await saveSellerProperty(client.id, sellerProperty, clientUpdates);
      if (!result.ok) {
        setHasUnsavedChanges(true);
        setHasUnsavedCriteria(true);
        setJustSaved(false);
        setSaveErrorMsg(
          result.error || 'Could not sync property information to the cloud. Please try again.'
        );
        topBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }

      setHasUnsavedChanges(false);
      setHasUnsavedCriteria(false);
      setUnsavedWarningMsg(null);
      setSaveErrorMsg(null);
      setJustSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setJustSaved(false), 2400);
    } finally {
      setIsSaving(false);
    }
  };

  const handleBlockedSearch = () => {
    setUnsavedWarningMsg(
      'Save property information first before opening the CMA Report.'
    );
    triggerUnsavedCriteriaWarning();
    topBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const currentPropertyPayload = buildPropertyPayload();
  const cmaPromptText = buildSellerCmaPrompt(currentPropertyPayload);
  const cmaChatGptHref = buildSellerCmaChatGptUrl(currentPropertyPayload);

  const competitiveVal = parseFormattedDigits(competitiveInput);
  const marketVal = parseFormattedDigits(marketInput);
  const aspirationalVal = parseFormattedDigits(aspirationalInput);
  const sqftVal = parseFormattedDigits(sqftInput);

  const simPriceVal = parseFormattedDigits(simPriceInput);
  const mortgagePayoffVal = parseFormattedDigits(mortgagePayoffInput);
  const escrowFeesVal = parseFormattedDigits(escrowFeesInput);
  const taxesFeesVal = parseFormattedDigits(taxesFeesInput);
  const creditsRepairsVal = parseFormattedDigits(creditsRepairsInput);
  const parsedSellingPct = parseFloat(sellingCostPctInput);
  const sellingCostPct =
    Number.isFinite(parsedSellingPct) && parsedSellingPct >= 0
      ? Math.min(100, parsedSellingPct)
      : 0;
  const sellingCostsDollars = Math.round(simPriceVal * (sellingCostPct / 100));
  const estimatedNetProceeds = Math.max(
    0,
    simPriceVal -
      mortgagePayoffVal -
      sellingCostsDollars -
      escrowFeesVal -
      taxesFeesVal -
      creditsRepairsVal
  );

  const handleSimCommaChange = (
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: string) => void
  ) => {
    const input = e.target;
    const raw = input.value;
    const cursorPos = input.selectionStart ?? raw.length;
    const digitsBeforeCursor = raw.slice(0, cursorPos).replace(/\D/g, '').length;
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 9);
    const formatted = digitsOnly ? Number(digitsOnly).toLocaleString('en-US') : '';

    setter(formatted);

    requestAnimationFrame(() => {
      const nextPos = findCursorPosAfterDigits(formatted, digitsBeforeCursor);
      input.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSelectTierForSimulator = (
    tier: 'competitive' | 'market' | 'aspirational',
    val: number
  ) => {
    setActiveSimTier(tier);
    if (val > 0) {
      setSimPriceInput(formatWithCommas(val));
    }
  };

  const handleCopyNetProceedsText = async () => {
    const propertyLine = [
      address.trim(),
      city.trim(),
      [stateCode.trim(), zipCode.trim()].filter(Boolean).join(' '),
    ]
      .filter(Boolean)
      .join(', ');

    const lines: string[] = ['ESTIMATED SELLER NET PROCEEDS'];
    if (propertyLine) {
      lines.push(`Property: ${propertyLine}`);
    }
    lines.push('');
    lines.push(`Sale Price: ${formatCurrency(simPriceVal)}`);

    const deductions: string[] = [];
    if (mortgagePayoffVal > 0) {
      deductions.push(`- Mortgage Payoff: -${formatCurrency(mortgagePayoffVal)}`);
    }
    if (sellingCostsDollars > 0) {
      deductions.push(
        `- Selling & Closing Costs (${sellingCostPct}%): -${formatCurrency(sellingCostsDollars)}`
      );
    }
    if (escrowFeesVal > 0) {
      deductions.push(`- Escrow Fees: -${formatCurrency(escrowFeesVal)}`);
    }
    if (taxesFeesVal > 0) {
      deductions.push(`- Taxes Fees: -${formatCurrency(taxesFeesVal)}`);
    }
    if (creditsRepairsVal > 0) {
      deductions.push(`- Repairs / Credits: -${formatCurrency(creditsRepairsVal)}`);
    }

    if (deductions.length > 0) {
      lines.push('');
      lines.push('Estimated Costs & Payoffs:');
      lines.push(...deductions);
    }

    lines.push('');
    lines.push(`Total Estimated Net Proceeds: ${formatCurrency(estimatedNetProceeds)}`);

    const summaryText = lines.join('\n');
    try {
      await navigator.clipboard.writeText(summaryText);
      setCopiedNetProceeds(true);
      setTimeout(() => setCopiedNetProceeds(false), 2400);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = summaryText;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopiedNetProceeds(true);
      setTimeout(() => setCopiedNetProceeds(false), 2400);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* TOP SAVE & CHATGPT CMA ACTION BAR (Directly under the tabs menu) */}
      <div
        ref={topBarRef}
        className={`p-3.5 sm:p-4 rounded-[9px] border transition-colors space-y-3 ${
          hasUnsavedChanges
            ? 'bg-amber-50/75 border-amber-500/45'
            : 'bg-cream border-[#E8E3D8]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {hasUnsavedChanges ? (
            <div className="flex items-center gap-1.5 text-sm sm:text-xs font-semibold text-red-600 tracking-wide">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>UNSAVED</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-sm sm:text-xs font-semibold text-olive-700 tracking-wide">
              <CheckCircle2 className="w-4 h-4 text-olive-700 shrink-0" />
              <span>SAVED</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto lg:ml-auto shrink-0">
            <button
              type="button"
              onClick={handleSaveProperty}
              disabled={isSaving}
              className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl sm:rounded-lg text-sm sm:text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                hasUnsavedChanges
                  ? 'bg-olive-900 hover:bg-olive-800 text-cream ring-2 ring-amber-500/40 shadow-xs'
                  : justSaved
                  ? 'bg-olive-700 text-cream border border-olive-800'
                  : 'bg-tan-100 hover:bg-tan-200 text-olive-900 border border-tan-300'
              }`}
            >
              {justSaved ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              ) : (
                <Save className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              )}
              <span>
                {isSaving ? 'Saving...' : justSaved ? 'Saved!' : 'Save Property Info'}
              </span>
            </button>

            {hasUnsavedChanges ? (
              <button
                type="button"
                onClick={handleBlockedSearch}
                aria-disabled="true"
                title="Save property information first to open CMA Report"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-tan-100 text-tan-500 font-medium rounded-xl sm:rounded-lg text-sm sm:text-xs border border-tan-300 cursor-not-allowed"
              >
                <Lock className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                <span>CMA Report</span>
              </button>
            ) : (
              <a
                href={cmaChatGptHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-olive-700 hover:bg-olive-800 text-cream font-semibold rounded-xl sm:rounded-lg text-sm sm:text-xs shadow-xs transition-colors cursor-pointer group"
              >
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span>CMA Report</span>
                <ExternalLink className="w-3.5 h-3.5 sm:w-3 sm:h-3 opacity-85 group-hover:opacity-100" />
              </a>
            )}

            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={resetDraftFromClient}
                className="min-h-[40px] sm:min-h-0 px-3 py-2 text-xs font-medium text-tan-700 hover:text-olive-900 underline underline-offset-4 cursor-pointer text-center"
              >
                Discard
              </button>
            )}
          </div>
        </div>

        {hasUnsavedChanges && unsavedWarningMsg && (
          <div className="bg-rust-50 border border-rust-200 text-rust-800 px-3.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-medium">
            <span>{unsavedWarningMsg}</span>
            <button
              type="button"
              onClick={() => setUnsavedWarningMsg(null)}
              className="text-rust-600 hover:text-rust-900 cursor-pointer px-1"
              aria-label="Dismiss warning"
            >
              ✕
            </button>
          </div>
        )}

        {saveErrorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 px-3.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-medium">
            <span>{saveErrorMsg}</span>
            <button
              type="button"
              onClick={() => setSaveErrorMsg(null)}
              className="text-red-600 hover:text-red-900 cursor-pointer px-1"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* CMA & PROPERTY PDF DRAG-AND-DROP UPLOAD */}
      <PropertyPdfUploader clientId={client.id} />

      {/* SECTION 1: SUBJECT PROPERTY ADDRESS */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              Subject property
            </div>
            <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
              1. Property Address &amp; Location
            </h3>
          </div>
          {hasUnsavedChanges && (
            <span className="text-xs font-medium text-rust-600">Unsaved changes</span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
          <div className="sm:col-span-6">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Street Address
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => {
                markDirty();
                setAddress(e.target.value);
              }}
              placeholder="e.g. 1428 Oakridge Terrace"
              className="w-full min-h-[44px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
            />
          </div>

          <div className="sm:col-span-3">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              City
            </label>
            <input
              type="text"
              value={city}
              onChange={(e) => {
                markDirty();
                setCity(e.target.value);
              }}
              placeholder="e.g. Irvine"
              className="w-full min-h-[44px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
            />
          </div>

          <div className="sm:col-span-1">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              State
            </label>
            <input
              type="text"
              value={stateCode}
              onChange={(e) => {
                markDirty();
                setStateCode(e.target.value);
              }}
              placeholder="CA"
              className="w-full min-h-[44px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-base sm:text-xs text-olive-900 focus:outline-none focus:border-olive-700"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              ZIP Code
            </label>
            <input
              type="text"
              value={zipCode}
              onChange={(e) => {
                markDirty();
                setZipCode(e.target.value);
              }}
              placeholder="92618"
              className="w-full min-h-[44px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
            />
          </div>
        </div>
      </div>

      {/* SECTION 2: PROPERTY TYPE & SPECS */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="pb-3 border-b border-[#EEE9DF]">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
            Property specifications
          </div>
          <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
            2. Type, Size &amp; Layout
          </h3>
        </div>

        {/* Property Type */}
        <div className="space-y-2">
          <span className="text-sm sm:text-xs font-medium text-olive-900 block">
            Property Type
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {PROPERTY_TYPES.map((typeOption) => {
              const isSelected = propertyType === typeOption;
              return (
                <button
                  key={typeOption}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setPropertyType(typeOption);
                  }}
                  className={`min-h-[44px] sm:min-h-0 px-3 py-2 rounded-xl sm:rounded-lg border text-sm sm:text-xs font-medium transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300'
                  }`}
                >
                  <span>{typeOption}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-1">
          {/* Bedrooms */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Bedrooms
            </label>
            <div className="grid grid-cols-6 gap-1">
              {[1, 2, 3, 4, 5, 6].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setBeds(count);
                  }}
                  className={`min-h-[42px] sm:min-h-0 py-2 rounded-lg text-sm sm:text-xs font-medium tabular-nums border cursor-pointer transition-colors ${
                    beds === count
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300'
                  }`}
                >
                  {count === 6 ? '6+' : count}
                </button>
              ))}
            </div>
          </div>

          {/* Bathrooms */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Bathrooms
            </label>
            <select
              value={baths}
              onChange={(e) => {
                markDirty();
                setBaths(Number(e.target.value));
              }}
              className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs font-medium text-olive-900 tabular-nums focus:outline-none focus:border-olive-700 cursor-pointer"
            >
              {[1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6].map((b) => (
                <option key={b} value={b}>
                  {b} Baths
                </option>
              ))}
            </select>
          </div>

          {/* Living Area Sqft */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Living Area (Sq Ft)
            </label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={sqftInput}
                onChange={(e) => handleCommaNumericChange(e, setSqftInput)}
                placeholder="1,850"
                className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 pr-12 text-base sm:text-xs font-medium tabular-nums text-olive-900 focus:outline-none focus:border-olive-700"
              />
              <span className="absolute right-3 top-1/2 -translate-y-1/2 text-tan-500 text-xs">
                sq ft
              </span>
            </div>
          </div>

          {/* Lot Size */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Lot Size
            </label>
            <input
              type="text"
              value={lotSize}
              onChange={(e) => {
                markDirty();
                setLotSize(e.target.value);
              }}
              placeholder="e.g. 6,500 sq ft or 0.25 ac"
              className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
            />
          </div>

          {/* Year Built */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Year Built
            </label>
            <input
              type="text"
              inputMode="numeric"
              maxLength={4}
              value={yearBuiltInput}
              onChange={(e) => {
                markDirty();
                setYearBuiltInput(e.target.value.replace(/\D/g, '').slice(0, 4));
              }}
              placeholder="e.g. 1998"
              className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs text-olive-900 tabular-nums placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
            />
          </div>

          {/* Stories */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Stories
            </label>
            <select
              value={stories}
              onChange={(e) => {
                markDirty();
                setStories(e.target.value);
              }}
              className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs font-medium text-olive-900 focus:outline-none focus:border-olive-700 cursor-pointer"
            >
              <option value="Any">Not specified</option>
              <option value="1-Story">1-Story (Single Level)</option>
              <option value="2-Story">2-Story</option>
              <option value="3+ Stories">3+ Stories</option>
            </select>
          </div>

          {/* Garage / Parking */}
          <div className="sm:col-span-2">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Garage / Parking
            </label>
            <input
              type="text"
              value={garageSpaces}
              onChange={(e) => {
                markDirty();
                setGarageSpaces(e.target.value);
              }}
              placeholder="e.g. 2-car attached garage + driveway"
              className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
            />
          </div>
        </div>
      </div>

      {/* SECTION 3: CONDITION, UPGRADES & MOTIVATION */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="pb-3 border-b border-[#EEE9DF]">
          <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
            Property condition &amp; story
          </div>
          <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
            3. Condition, Upgrades &amp; Selling Timeline
          </h3>
        </div>

        <div className="space-y-2">
          <span className="text-sm sm:text-xs font-medium text-olive-900 block">
            Overall Condition
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {CONDITION_OPTIONS.map((opt) => {
              const isSelected = condition === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setCondition(opt);
                  }}
                  className={`min-h-[42px] sm:min-h-0 px-3 py-2 rounded-lg border text-sm sm:text-xs font-medium transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300'
                  }`}
                >
                  <span>{opt}</span>
                  {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
              Upgrades, Features &amp; Disclosures
            </label>
            <textarea
              rows={3}
              value={upgradesAndFeatures}
              onChange={(e) => {
                markDirty();
                setUpgradesAndFeatures(e.target.value);
              }}
              placeholder="e.g. Remodeled kitchen (2023), quartz counters, pool & spa, paid solar, new roof, corner lot, cul-de-sac, HOA $120/mo..."
              className="w-full bg-tan-50/70 border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 leading-relaxed focus:outline-none focus:border-olive-700"
            />
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
                Desired Timeline
              </label>
              <input
                type="text"
                value={desiredTimeline}
                onChange={(e) => {
                  markDirty();
                  setDesiredTimeline(e.target.value);
                }}
                placeholder="e.g. List within 30 days"
                className="w-full min-h-[42px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
              />
            </div>

            <div>
              <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-1.5">
                Reason for Selling
              </label>
              <input
                type="text"
                value={reasonForSelling}
                onChange={(e) => {
                  markDirty();
                  setReasonForSelling(e.target.value);
                }}
                placeholder="e.g. Downsizing, relocating, upgrading"
                className="w-full min-h-[42px] sm:min-h-0 bg-tan-50/70 border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
              />
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 4: 3-TIER CMA PRICING STRATEGY + SELLER NET PROCEEDS SIMULATOR */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              CMA pricing tiers
            </div>
            <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
              4. Recorded CMA Price Recommendations
            </h3>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Tier 1: Competitive / Quick Sale */}
          <div
            className={`p-3.5 rounded-xl bg-amber-50/60 border space-y-2 transition-all ${
              activeSimTier === 'competitive'
                ? 'border-amber-600 ring-2 ring-amber-500/25'
                : 'border-amber-200/80'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-800">
                1. Competitive Price
              </div>
              {competitiveVal > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectTierForSimulator('competitive', competitiveVal)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    activeSimTier === 'competitive'
                      ? 'bg-amber-700 text-cream'
                      : 'bg-cream/80 hover:bg-amber-100 text-amber-900 border border-amber-300/70'
                  }`}
                >
                  {activeSimTier === 'competitive' ? 'Simulating' : 'Simulate'}
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold text-sm sm:text-xs">
                $
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={competitiveInput}
                onChange={(e) => {
                  handleCommaNumericChange(e, setCompetitiveInput);
                  if (activeSimTier === 'competitive') {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
                    setSimPriceInput(digits ? Number(digits).toLocaleString('en-US') : '');
                  }
                }}
                placeholder="e.g. 925,000"
                className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-amber-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
              />
            </div>
            {competitiveVal > 0 && sqftVal > 0 && (
              <div className="text-[11px] text-amber-900 font-medium tabular-nums">
                {formatCurrency(Math.round(competitiveVal / sqftVal))}/sq ft
              </div>
            )}
          </div>

          {/* Tier 2: Fair Market Price */}
          <div
            className={`p-3.5 rounded-xl bg-olive-50/75 border space-y-2 transition-all ${
              activeSimTier === 'market'
                ? 'border-olive-700 ring-2 ring-olive-700/20'
                : 'border-olive-200'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-olive-800">
                2. Fair Market Price
              </div>
              {marketVal > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectTierForSimulator('market', marketVal)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    activeSimTier === 'market'
                      ? 'bg-olive-700 text-cream'
                      : 'bg-cream/80 hover:bg-olive-100 text-olive-900 border border-olive-300/80'
                  }`}
                >
                  {activeSimTier === 'market' ? 'Simulating' : 'Simulate'}
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold text-sm sm:text-xs">
                $
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={marketInput}
                onChange={(e) => {
                  handleCommaNumericChange(e, setMarketInput);
                  if (activeSimTier === 'market' || !simPriceInput) {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
                    setSimPriceInput(digits ? Number(digits).toLocaleString('en-US') : '');
                    setActiveSimTier('market');
                  }
                }}
                placeholder="e.g. 975,000"
                className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-olive-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
              />
            </div>
            {marketVal > 0 && sqftVal > 0 && (
              <div className="text-[11px] text-olive-800 font-medium tabular-nums">
                {formatCurrency(Math.round(marketVal / sqftVal))}/sq ft
              </div>
            )}
          </div>

          {/* Tier 3: Aspirational Price */}
          <div
            className={`p-3.5 rounded-xl bg-tan-50 border space-y-2 transition-all ${
              activeSimTier === 'aspirational'
                ? 'border-olive-800 ring-2 ring-olive-700/20'
                : 'border-tan-300'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-olive-900">
                3. Aspirational Price
              </div>
              {aspirationalVal > 0 && (
                <button
                  type="button"
                  onClick={() => handleSelectTierForSimulator('aspirational', aspirationalVal)}
                  className={`text-[11px] font-semibold px-2 py-0.5 rounded transition-colors cursor-pointer ${
                    activeSimTier === 'aspirational'
                      ? 'bg-olive-800 text-cream'
                      : 'bg-cream hover:bg-tan-100 text-olive-900 border border-tan-300'
                  }`}
                >
                  {activeSimTier === 'aspirational' ? 'Simulating' : 'Simulate'}
                </button>
              )}
            </div>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold text-sm sm:text-xs">
                $
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={aspirationalInput}
                onChange={(e) => {
                  handleCommaNumericChange(e, setAspirationalInput);
                  if (activeSimTier === 'aspirational') {
                    const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
                    setSimPriceInput(digits ? Number(digits).toLocaleString('en-US') : '');
                  }
                }}
                placeholder="e.g. 1,035,000"
                className="w-full min-h-[42px] sm:min-h-0 bg-cream border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
              />
            </div>
            {aspirationalVal > 0 && sqftVal > 0 && (
              <div className="text-[11px] text-tan-700 font-medium tabular-nums">
                {formatCurrency(Math.round(aspirationalVal / sqftVal))}/sq ft
              </div>
            )}
          </div>
        </div>

        {/* Seller Net Proceeds Simulator */}
        <div className="pt-4 border-t border-[#EEE9DF] space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-olive-700" />
              <h4 className="font-display text-base font-semibold text-[#2C484B]">
                Seller Net Proceeds Simulator
              </h4>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Simulated Sale Price
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={simPriceInput}
                  onChange={(e) => {
                    setActiveSimTier(null);
                    handleSimCommaChange(e, setSimPriceInput);
                  }}
                  placeholder="e.g. 975,000"
                  className="w-full min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Est. Mortgage Payoff
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={mortgagePayoffInput}
                  onChange={(e) => handleSimCommaChange(e, setMortgagePayoffInput)}
                  placeholder="e.g. 350,000"
                  className="w-full min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Selling &amp; Closing Costs (%)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  inputMode="decimal"
                  value={sellingCostPctInput}
                  placeholder="6"
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/[^0-9.]/g, '');
                    const firstDot = cleaned.indexOf('.');
                    const normalized =
                      firstDot === -1
                        ? cleaned
                        : cleaned.slice(0, firstDot + 1) +
                          cleaned.slice(firstDot + 1).replace(/\./g, '');
                    setSellingCostPctInput(normalized.slice(0, 5));
                  }}
                  className="w-24 min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg px-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
                />
                <span className="text-tan-600 tabular-nums">
                  ({formatCurrency(sellingCostsDollars)})
                </span>
              </div>
            </div>

            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Escrow Fees
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={escrowFeesInput}
                  onChange={(e) => handleSimCommaChange(e, setEscrowFeesInput)}
                  placeholder="e.g. 2,500"
                  className="w-full min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Taxes Fees
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={taxesFeesInput}
                  onChange={(e) => handleSimCommaChange(e, setTaxesFeesInput)}
                  placeholder="e.g. 1,500"
                  className="w-full min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-tan-600 font-medium mb-1">
                Est. Repairs / Credits
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-tan-500 font-semibold">
                  $
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={creditsRepairsInput}
                  onChange={(e) => handleSimCommaChange(e, setCreditsRepairsInput)}
                  placeholder="e.g. 5,000"
                  className="w-full min-h-[42px] sm:min-h-0 bg-tan-50 border border-tan-300 rounded-lg pl-7 pr-3 py-2 text-base sm:text-xs font-semibold text-olive-900 tabular-nums focus:outline-none focus:border-olive-700"
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-olive-700 text-cream p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-[11px] uppercase tracking-wider text-amber-200 font-bold block">
                Estimated Net Proceeds
              </span>
            </div>
            <div className="flex items-center justify-between sm:justify-end gap-4">
              <div className="font-display text-2xl sm:text-3xl font-bold text-cream tabular-nums">
                {formatCurrency(estimatedNetProceeds)}
              </div>
              <button
                type="button"
                onClick={handleCopyNetProceedsText}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cream/15 hover:bg-cream/25 text-cream border border-cream/25 text-xs font-semibold transition-colors cursor-pointer shrink-0"
              >
                {copiedNetProceeds ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-amber-200" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* BOTTOM SAVE ACTION BAR */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-3.5 sm:p-4 space-y-3">
        {saveErrorMsg && (
          <div className="bg-red-50 border border-red-200 text-red-800 px-3.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-medium">
            <span>{saveErrorMsg}</span>
            <button
              type="button"
              onClick={() => setSaveErrorMsg(null)}
              className="text-red-600 hover:text-red-900 cursor-pointer px-1"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        )}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          {hasUnsavedChanges ? (
            <div className="flex items-center gap-1.5 text-sm sm:text-xs font-semibold text-red-600 tracking-wide">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              <span>UNSAVED</span>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-sm sm:text-xs font-semibold text-olive-700 tracking-wide">
              <CheckCircle2 className="w-4 h-4 text-olive-700 shrink-0" />
              <span>SAVED</span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={resetDraftFromClient}
                className="min-h-[40px] sm:min-h-0 px-3 py-2 text-xs font-medium text-tan-700 hover:text-olive-900 underline underline-offset-4 cursor-pointer text-center"
              >
                Discard
              </button>
            )}
            <button
              type="button"
              onClick={handleSaveProperty}
              disabled={isSaving}
              className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 rounded-xl sm:rounded-lg text-sm sm:text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                hasUnsavedChanges
                  ? 'bg-olive-900 hover:bg-olive-800 text-cream ring-2 ring-amber-500/40 shadow-xs'
                  : justSaved
                  ? 'bg-olive-700 text-cream border border-olive-800'
                  : 'bg-olive-700 hover:bg-olive-800 text-cream'
              }`}
            >
              {justSaved ? (
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              ) : (
                <Save className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              )}
              <span>
                {isSaving ? 'Saving...' : justSaved ? 'Saved!' : 'Save Property Info'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* SECTION 5: CHATGPT CMA PROMPT PREVIEW */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowPromptPreview((prev) => !prev)}
          className="w-full px-4 sm:px-5 py-3 flex items-center justify-between text-left hover:bg-tan-50/70 transition-colors cursor-pointer"
        >
          <div>
            <span className="text-xs font-semibold text-olive-900 block">
              Preview ChatGPT CMA Prompt (2-Mile Radius · Last 4 Months · 3 Pricing Tiers)
            </span>
            <span className="text-[11px] text-tan-500">
              Click to inspect the exact prompt sent when you click CMA Report.
            </span>
          </div>
          {showPromptPreview ? (
            <ChevronUp className="w-4 h-4 text-tan-500 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-tan-500 shrink-0" />
          )}
        </button>

        {showPromptPreview && (
          <div className="px-4 sm:px-5 pb-4 pt-1 border-t border-[#EEE9DF]">
            <pre className="whitespace-pre-wrap font-sans text-xs text-olive-900 bg-tan-50 border border-tan-200 rounded-lg p-3.5 leading-relaxed">
              {cmaPromptText}
            </pre>
          </div>
        )}
      </div>
    </div>
  );
};
