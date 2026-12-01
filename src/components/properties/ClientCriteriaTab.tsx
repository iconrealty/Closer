import React, { useState, useEffect, useRef } from 'react';
import { useCrm } from '../../context/CrmContext';
import { Client } from '../../types/crm';
import { BudgetRangeSlider } from '../common/BudgetRangeSlider';
import {
  buildZillowSearchUrl,
  buildChatGptSearchUrl,
  openZillowSearch,
  cleanClientLocations,
} from '../../utils/zillow';
import { formatPriceRange, formatCurrency } from '../../utils/formatters';
import {
  Search,
  ExternalLink,
  Plus,
  X,
  Check,
  MapPin,
  DollarSign,
  Bed,
  Bath,
  Save,
  CheckCircle2,
  SlidersHorizontal,
  Star,
  AlertTriangle,
  Lock,
} from 'lucide-react';

interface ClientCriteriaTabProps {
  client: Client;
  onOpenCompose?: (client: Client, mode: 'sms' | 'email', prefilledBody?: string) => void;
}

// 2. Type of property: only core titles, NO ICONS, and high-contrast readable pills
const AVAILABLE_PROPERTY_TYPES = [
  { id: 'Single Family', label: 'Single Family' },
  { id: 'Townhouse', label: 'Townhouse' },
  { id: 'Condo', label: 'Condo' },
  { id: 'Multi-Family', label: 'Multi-Family' },
  { id: 'Mobile Home', label: 'Mobile Home' },
  { id: 'Land / Lot', label: 'Land / Lot' },
];

// 3. Orange County with only 6 popular cities
const POPULAR_ORANGE_COUNTY_CITIES = [
  'Irvine',
  'Newport Beach',
  'Anaheim',
  'Huntington Beach',
  'Laguna Beach',
  'Costa Mesa',
];

// 1. Presets requested by user: high-contrast, easily readable pills
const PRICE_PRESETS = [
  { label: '500-650', min: 500000, max: 650000 },
  { label: '650-800', min: 650000, max: 800000 },
  { label: '800-950', min: 800000, max: 950000 },
  { label: '950-1150', min: 950000, max: 1150000 },
  { label: '400-600', min: 400000, max: 600000 },
  { label: '1.2M-2.0M', min: 1200000, max: 2000000 },
];

export const ClientCriteriaTab: React.FC<ClientCriteriaTabProps> = ({
  client,
}) => {
  const {
    updateClient,
    setHasUnsavedCriteria,
    unsavedCriteriaWarningTick,
    triggerUnsavedCriteriaWarning,
  } = useCrm();
  const topBarRef = useRef<HTMLDivElement>(null);

  // Local draft state
  const [minPrice, setMinPrice] = useState<number>(
    typeof client.targetPriceMin === 'number' ? client.targetPriceMin : 500000
  );
  const [maxPrice, setMaxPrice] = useState<number>(client.targetPriceMax || 850000);

  // Clean client selected cities (filter out generic "Orange County")
  const initialLocations = cleanClientLocations(client.locations);
  const initialPrimary =
    client.primaryLocation && !/^(orange county|county)$/i.test(client.primaryLocation.trim())
      ? client.primaryLocation
      : initialLocations[0] || 'Irvine';

  const [locations, setLocations] = useState<string[]>(initialLocations);
  const [primaryLoc, setPrimaryLoc] = useState<string>(initialPrimary);
  const [newCityInput, setNewCityInput] = useState<string>('');

  const [selectedPropTypes, setSelectedPropTypes] = useState<string[]>(
    client.propertyTypes && client.propertyTypes.length > 0
      ? client.propertyTypes.filter((t) =>
          AVAILABLE_PROPERTY_TYPES.some((apt) => apt.id === t)
        )
      : ['Single Family']
  );

  const [bedsMin, setBedsMin] = useState<number>(client.bedsMin || 3);
  const [bathsMin, setBathsMin] = useState<number>(client.bathsMin || 2);
  // Default minimum sqft is 500 per user requirement
  const [minSqftInput, setMinSqftInput] = useState<string>(
    String(client.minSqft && client.minSqft > 0 ? client.minSqft : 500)
  );
  const [stories, setStories] = useState<string>(client.stories || 'Any');
  const [reasonForMove, setReasonForMove] = useState<string>(client.criteriaNotes || '');

  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [saveErrorMsg, setSaveErrorMsg] = useState<string | null>(null);
  const [unsavedWarningMsg, setUnsavedWarningMsg] = useState<string | null>(null);

  const resetDraftFromClient = () => {
    setMinPrice(typeof client.targetPriceMin === 'number' ? client.targetPriceMin : 500000);
    setMaxPrice(client.targetPriceMax || 850000);
    const locs = cleanClientLocations(client.locations);
    const prim =
      client.primaryLocation && !/^(orange county|county)$/i.test(client.primaryLocation.trim())
        ? client.primaryLocation
        : locs[0] || 'Irvine';
    setLocations(locs);
    setPrimaryLoc(prim);
    setSelectedPropTypes(
      client.propertyTypes && client.propertyTypes.length > 0
        ? client.propertyTypes.filter((t) =>
            AVAILABLE_PROPERTY_TYPES.some((apt) => apt.id === t)
          )
        : ['Single Family']
    );
    setBedsMin(client.bedsMin || 3);
    setBathsMin(client.bathsMin || 2);
    // Default to 500 sqft if undefined or 0
    setMinSqftInput(String(client.minSqft && client.minSqft > 0 ? client.minSqft : 500));
    setStories(client.stories || 'Any');
    setReasonForMove(client.criteriaNotes || '');
    setHasUnsavedChanges(false);
    setHasUnsavedCriteria(false);
    setUnsavedWarningMsg(null);
    setSaveErrorMsg(null);
  };

  // Sync if client prop changes
  useEffect(() => {
    resetDraftFromClient();
  }, [client.id]);

  // Clear global unsaved lock if component unmounts
  useEffect(() => {
    return () => {
      setHasUnsavedCriteria(false);
    };
  }, [setHasUnsavedCriteria]);

  // Warn browser tab close/refresh when edits are unsaved
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges]);

  // Highlight warning banner & scroll to top bar when a blocked navigation/search occurs
  useEffect(() => {
    if (unsavedCriteriaWarningTick > 0 && hasUnsavedChanges) {
      setUnsavedWarningMsg(
        'Save your search criteria before searching Zillow or ChatGPT or leaving this page.'
      );
      topBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [unsavedCriteriaWarningTick, hasUnsavedChanges]);

  const markDirty = () => {
    setHasUnsavedChanges(true);
    setHasUnsavedCriteria(true);
    setSaveSuccessMsg(null);
    setSaveErrorMsg(null);
  };

  // Save criteria changes to CRM context
  const handleSaveCriteria = async () => {
    if (isSaving) return;
    const cleanLocs = cleanClientLocations(locations);
    const safePrimary = cleanLocs.includes(primaryLoc) ? primaryLoc : cleanLocs[0] || 'Irvine';

    const safeMin = Math.max(0, minPrice);
    const safeMax = Math.max(safeMin, maxPrice);
    if (safeMin !== minPrice) setMinPrice(safeMin);
    if (safeMax !== maxPrice) setMaxPrice(safeMax);

    const parsedMinSqft = Number(minSqftInput.replace(/\D/g, ''));
    const safeMinSqft = parsedMinSqft > 0 ? parsedMinSqft : 500;
    if (String(safeMinSqft) !== minSqftInput) setMinSqftInput(String(safeMinSqft));

    setIsSaving(true);
    setSaveErrorMsg(null);
    const result = await updateClient(client.id, {
      targetPriceMin: safeMin,
      targetPriceMax: safeMax,
      locations: cleanLocs,
      primaryLocation: safePrimary,
      propertyTypes: selectedPropTypes.length > 0 ? selectedPropTypes : ['Single Family'],
      bedsMin,
      bathsMin,
      minSqft: safeMinSqft,
      stories,
      criteriaNotes: reasonForMove.trim(),
    });
    setIsSaving(false);

    if (!result.ok) {
      setSaveErrorMsg(result.error || 'Could not save search criteria to the cloud.');
      return;
    }

    setHasUnsavedChanges(false);
    setHasUnsavedCriteria(false);
    setUnsavedWarningMsg(null);
    setSaveSuccessMsg('Search criteria saved! You can now search Zillow or ChatGPT.');
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  // Toggle Property Type
  const handleTogglePropType = (typeId: string) => {
    markDirty();
    setSelectedPropTypes((prev) => {
      if (prev.includes(typeId)) {
        if (prev.length === 1) return prev; // Keep at least one
        return prev.filter((id) => id !== typeId);
      } else {
        return [...prev, typeId];
      }
    });
  };

  // Add Custom City
  const handleAddCity = (cityToAdd: string) => {
    const trimmed = cityToAdd.trim();
    if (!trimmed) return;
    markDirty();
    if (!locations.includes(trimmed)) {
      const next = [...locations, trimmed];
      setLocations(next);
      if (locations.length === 0) {
        setPrimaryLoc(trimmed);
      }
    }
    setNewCityInput('');
  };

  // Remove City
  const handleRemoveCity = (cityToRemove: string) => {
    markDirty();
    const nextLocations = locations.filter((c) => c !== cityToRemove);
    const cleaned = cleanClientLocations(nextLocations);
    setLocations(cleaned);
    if (primaryLoc === cityToRemove) {
      setPrimaryLoc(cleaned[0] || 'Irvine');
    }
  };

  // Set Primary City
  const handleSetPrimaryCity = (city: string) => {
    markDirty();
    setPrimaryLoc(city);
  };

  // Quick Preset Selection for Budget
  const handleSelectPreset = (presetMin: number, presetMax: number) => {
    markDirty();
    setMinPrice(presetMin);
    setMaxPrice(presetMax);
  };

  const buildCriteriaPayload = (targetCity?: string) => {
    const cleanLocs = cleanClientLocations(locations);
    const searchCity = targetCity || primaryLoc || cleanLocs[0] || 'Irvine';
    const parsedMinSqft = Number(minSqftInput.replace(/\D/g, ''));
    return {
      primaryLocation: searchCity,
      locations: cleanLocs,
      minPrice,
      maxPrice,
      propertyTypes: selectedPropTypes,
      bedsMin,
      bathsMin,
      minSqft: parsedMinSqft > 0 ? parsedMinSqft : 500,
      stories,
    };
  };

  const handleBlockedSearch = () => {
    setUnsavedWarningMsg(
      'Save your search criteria first before searching Zillow or ChatGPT.'
    );
    triggerUnsavedCriteriaWarning();
    topBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  // Open direct Zillow Search with active filters matching client criteria in selected city
  const handleOpenZillowSearch = (targetCity?: string) => {
    if (hasUnsavedChanges) {
      handleBlockedSearch();
      return;
    }
    openZillowSearch(buildCriteriaPayload(targetCity));
  };

  const getZillowSearchHref = (targetCity?: string) =>
    buildZillowSearchUrl(buildCriteriaPayload(targetCity));

  const getChatGptSearchHref = (targetCity?: string) =>
    buildChatGptSearchUrl(buildCriteriaPayload(targetCity));

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* TOP SEARCH & SAVE ACTION BAR (Directly under the tabs menu) */}
      <div
        ref={topBarRef}
        className={`p-3.5 sm:p-4 rounded-[9px] border transition-colors space-y-3 ${
          hasUnsavedChanges
            ? 'bg-amber-50/75 border-amber-500/45'
            : 'bg-cream border-[#E8E3D8]'
        }`}
      >
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-2 text-sm sm:text-xs font-medium">
            {hasUnsavedChanges ? (
              <>
                <AlertTriangle className="w-4 h-4 text-rust-600 shrink-0 mt-0.5 sm:mt-0" />
                <span className="text-olive-900">
                  <strong className="font-semibold text-rust-700">Unsaved changes</strong> — save search criteria to unlock Zillow, ChatGPT, and page navigation.
                </span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-olive-700 shrink-0 mt-0.5 sm:mt-0" />
                <span className="text-tan-600">
                  {saveSuccessMsg || 'All criteria settings are saved.'}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto shrink-0">
            <button
              type="button"
              onClick={handleSaveCriteria}
              disabled={isSaving}
              className={`min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl sm:rounded-lg text-sm sm:text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                hasUnsavedChanges
                  ? 'bg-olive-900 hover:bg-olive-800 text-cream ring-2 ring-amber-500/40 shadow-xs'
                  : 'bg-tan-100 hover:bg-tan-200 text-olive-900 border border-tan-300'
              }`}
            >
              <Save className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              <span>{isSaving ? 'Saving...' : 'Save Search Criteria'}</span>
            </button>

            {hasUnsavedChanges ? (
              <button
                type="button"
                onClick={handleBlockedSearch}
                aria-disabled="true"
                title="Save search criteria first to search Zillow"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-tan-100 text-tan-500 font-medium rounded-xl sm:rounded-lg text-sm sm:text-xs border border-tan-300 cursor-not-allowed"
              >
                <Lock className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                <span>Search Zillow</span>
              </button>
            ) : (
              <a
                href={getZillowSearchHref()}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-amber-700 hover:bg-amber-800 text-cream font-semibold rounded-xl sm:rounded-lg text-sm sm:text-xs shadow-xs transition-colors cursor-pointer group"
              >
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span>Search Zillow</span>
                <ExternalLink className="w-3.5 h-3.5 sm:w-3 sm:h-3 opacity-85 group-hover:opacity-100" />
              </a>
            )}

            {hasUnsavedChanges ? (
              <button
                type="button"
                onClick={handleBlockedSearch}
                aria-disabled="true"
                title="Save search criteria first to search ChatGPT"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-tan-100 text-tan-500 font-medium rounded-xl sm:rounded-lg text-sm sm:text-xs border border-tan-300 cursor-not-allowed"
              >
                <Lock className="w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0" />
                <span>Search ChatGPT</span>
              </button>
            ) : (
              <a
                href={getChatGptSearchHref()}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-olive-700 hover:bg-olive-800 text-cream font-semibold rounded-xl sm:rounded-lg text-sm sm:text-xs shadow-xs transition-colors cursor-pointer group"
              >
                <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                <span>Search ChatGPT</span>
                <ExternalLink className="w-3.5 h-3.5 sm:w-3 sm:h-3 opacity-85 group-hover:opacity-100" />
              </a>
            )}

            {hasUnsavedChanges && (
              <button
                type="button"
                onClick={resetDraftFromClient}
                className="min-h-[40px] sm:min-h-0 px-3 py-2 sm:py-2 text-xs font-medium text-tan-700 hover:text-olive-900 underline underline-offset-4 cursor-pointer text-center"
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
          <div className="bg-rust-50 border border-rust-200 text-rust-800 px-3.5 py-2 rounded-lg flex items-center justify-between gap-2 text-xs font-medium">
            <span>{saveErrorMsg}</span>
            <button
              type="button"
              onClick={() => setSaveErrorMsg(null)}
              className="text-rust-600 hover:text-rust-900 cursor-pointer px-1"
              aria-label="Dismiss error"
            >
              ✕
            </button>
          </div>
        )}
      </div>

      {/* THE REASON FOR THEIR MOVE */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D]">
              The reason for the move
            </div>
            <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B] mt-1">
              What matters to {client.firstName || client.name}
            </h3>
          </div>
          {hasUnsavedChanges && (
            <span className="text-xs font-medium text-rust-600">
              Unsaved changes
            </span>
          )}
        </div>
        <textarea
          rows={3}
          value={reasonForMove}
          onChange={(e) => {
            markDirty();
            setReasonForMove(e.target.value);
          }}
          placeholder="Why are they moving? (e.g. Outgrowing current home, closer to schools or family, relocating for work...)"
          className="w-full bg-tan-50/70 border border-tan-200 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 leading-relaxed focus:outline-none focus:border-olive-700"
        />
      </div>

      {/* SECTION 1: TARGET BUDGET & PRICE RANGE */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4 pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              Their home search
            </div>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-olive-50 text-[#2C484B] flex items-center justify-center shrink-0">
                <DollarSign className="w-4 h-4" />
              </div>
              <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
                1. Target Budget &amp; Price Range
              </h3>
            </div>
            <p className="text-sm sm:text-xs text-tan-500 mt-1">
              Select desired price range using presets, the slider, or manual Min / Max inputs.
            </p>
          </div>

          <div className="sm:text-right bg-tan-50 sm:bg-transparent p-3 sm:p-0 rounded-xl sm:rounded-none border border-tan-200 sm:border-0">
            <span className="text-xs sm:text-[11px] font-medium text-tan-500 block">
              Active Budget Range
            </span>
            <span className="text-lg sm:text-base font-semibold text-olive-800 tabular-nums block">
              {formatPriceRange(minPrice, maxPrice)}
            </span>
            <span className="text-xs sm:text-[11px] text-olive-700 font-medium tabular-nums block">
              Est. 2%: ~{formatCurrency(((minPrice + maxPrice) / 2) * 0.02)}
            </span>
          </div>
        </div>

        {/* Presets */}
        <div className="space-y-2 sm:space-y-1.5">
          <span className="text-sm sm:text-xs font-medium text-olive-900 block">Price Presets</span>
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
            {PRICE_PRESETS.map((preset) => {
              const isSelected = minPrice === preset.min && maxPrice === preset.max;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => handleSelectPreset(preset.min, preset.max)}
                  className={`min-h-[42px] sm:min-h-0 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium tabular-nums transition-colors border cursor-pointer select-none ${
                    isSelected
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300 hover:border-tan-400'
                  }`}
                >
                  ${preset.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Linear Range Slider */}
        <div className="pt-2 pb-1">
          <BudgetRangeSlider
            min={minPrice}
            max={maxPrice}
            showPresets={false}
            onChange={(newMin, newMax) => {
              markDirty();
              setMinPrice(newMin);
              setMaxPrice(newMax);
            }}
          />
        </div>
      </div>

      {/* SECTION 2: TYPE OF PROPERTY */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 sm:gap-4 flex-wrap pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              Property style
            </div>
            <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
              2. Type of Property
            </h3>
            <p className="text-sm sm:text-xs text-tan-500 mt-1">
              Select property types the client is looking for.
            </p>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-2">
            <span className="text-sm sm:text-xs font-medium text-tan-600 tabular-nums">
              {selectedPropTypes.length} selected
            </span>
            <span className="text-tan-300">·</span>
            <button
              type="button"
              onClick={() => {
                markDirty();
                setSelectedPropTypes(AVAILABLE_PROPERTY_TYPES.map((t) => t.id));
              }}
              className="text-sm sm:text-xs text-olive-700 hover:text-olive-900 font-medium cursor-pointer py-1"
            >
              Select All
            </button>
            <span className="text-tan-300">·</span>
            <button
              type="button"
              onClick={() => {
                markDirty();
                setSelectedPropTypes(['Single Family']);
              }}
              className="text-sm sm:text-xs text-tan-500 hover:text-olive-900 font-medium cursor-pointer py-1"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {AVAILABLE_PROPERTY_TYPES.map((type) => {
            const isSelected = selectedPropTypes.includes(type.id);
            return (
              <div
                key={type.id}
                onClick={() => handleTogglePropType(type.id)}
                className={`min-h-[46px] sm:min-h-0 px-3.5 py-3 sm:py-2.5 rounded-xl sm:rounded-lg border transition-colors cursor-pointer select-none flex items-center justify-between gap-2 ${
                  isSelected
                    ? 'border-olive-700 bg-olive-50'
                    : 'border-tan-300 bg-cream hover:border-tan-400 hover:bg-tan-50'
                }`}
              >
                <span className="text-sm sm:text-xs font-medium text-olive-900">
                  {type.label}
                </span>

                <div
                  className={`w-5 h-5 sm:w-4 sm:h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-olive-700 border-olive-700 text-cream'
                      : 'border-tan-400 bg-cream'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5 sm:w-3 sm:h-3 stroke-[2.5]" />}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* SECTION 3: CITIES & LOCATIONS */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-3 sm:gap-4 flex-wrap pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              Preferred markets
            </div>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-olive-50 text-[#2C484B] flex items-center justify-center shrink-0">
                <MapPin className="w-4 h-4" />
              </div>
              <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
                3. Cities &amp; Preferred Markets
              </h3>
            </div>
            <p className="text-sm sm:text-xs text-tan-500 mt-1">
              Tap the star to set the primary city, or tap Zillow on any city to search listings directly.
            </p>
          </div>

          <div className="text-sm sm:text-xs text-tan-600">
            Primary City: <strong className="text-olive-900 font-semibold">{primaryLoc || 'Irvine'}</strong>
          </div>
        </div>

        {/* Selected Locations */}
        <div className="space-y-2">
          <label className="block text-sm sm:text-xs font-medium text-olive-900">
            Selected Cities ({locations.length})
          </label>
          <div className="flex flex-wrap gap-2 min-h-[48px] p-3 sm:p-2.5 bg-tan-50 border border-tan-200 rounded-xl sm:rounded-lg">
            {locations.length === 0 ? (
              <span className="text-sm sm:text-xs text-tan-500 py-1">
                No cities selected (Tap a city below to add)
              </span>
            ) : (
              locations.map((city) => {
                const isPrimary = city === primaryLoc;
                return (
                  <div
                    key={city}
                    className={`inline-flex items-center gap-2 px-3 py-2 sm:py-1.5 rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium border transition-colors ${
                      isPrimary
                        ? 'bg-olive-700 text-cream border-olive-800'
                        : 'bg-cream text-olive-900 border-tan-300 hover:border-tan-400'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSetPrimaryCity(city)}
                      title={isPrimary ? 'Primary search city' : 'Click to make primary city'}
                      className={`p-1 sm:p-0.5 rounded hover:bg-black/10 transition-colors cursor-pointer ${
                        isPrimary ? 'text-tan-100' : 'text-tan-400 hover:text-olive-700'
                      }`}
                    >
                      <Star className={`w-4 h-4 sm:w-3.5 sm:h-3.5 ${isPrimary ? 'fill-tan-100' : ''}`} />
                    </button>
                    <span>{city}</span>
                    {isPrimary && (
                      <span className="text-xs sm:text-[10px] text-tan-100 font-medium">
                        (Primary)
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleOpenZillowSearch(city)}
                      aria-disabled={hasUnsavedChanges}
                      className={`inline-flex items-center gap-1 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded-md sm:rounded text-xs sm:text-[11px] font-medium transition-colors ${
                        hasUnsavedChanges
                          ? 'bg-tan-200/70 text-tan-600 cursor-not-allowed opacity-75'
                          : isPrimary
                          ? 'bg-amber-700 hover:bg-amber-800 text-cream cursor-pointer'
                          : 'bg-amber-50 hover:bg-amber-200/60 text-amber-800 border border-amber-200 cursor-pointer'
                      }`}
                      title={
                        hasUnsavedChanges
                          ? 'Save search criteria first to search Zillow'
                          : `Search Zillow listings in ${city}`
                      }
                    >
                      {hasUnsavedChanges ? (
                        <Lock className="w-3 h-3 sm:w-2.5 sm:h-2.5" />
                      ) : (
                        <Search className="w-3 h-3 sm:w-2.5 sm:h-2.5" />
                      )}
                      <span>Zillow</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveCity(city)}
                      className={`p-1 sm:p-0.5 rounded hover:bg-black/10 transition-colors cursor-pointer ${
                        isPrimary ? 'text-tan-200 hover:text-cream' : 'text-tan-500 hover:text-rust-600'
                      }`}
                      title={`Remove ${city}`}
                    >
                      <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Popular Orange County Cities */}
        <div className="space-y-2 sm:space-y-1.5 pt-1">
          <span className="text-sm sm:text-xs font-medium text-tan-600 block">
            Popular Cities
          </span>
          <div className="flex flex-wrap gap-2">
            {POPULAR_ORANGE_COUNTY_CITIES.map((city) => {
              const isAlreadyAdded = locations.includes(city);
              return (
                <button
                  key={city}
                  type="button"
                  onClick={() => {
                    if (isAlreadyAdded) {
                      handleRemoveCity(city);
                    } else {
                      handleAddCity(city);
                    }
                  }}
                  className={`min-h-[40px] sm:min-h-0 px-3.5 py-2 sm:px-3 sm:py-1.5 rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium transition-colors border cursor-pointer select-none ${
                    isAlreadyAdded
                      ? 'bg-olive-50 text-olive-900 border-olive-200 font-semibold'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300 hover:border-tan-400'
                  }`}
                >
                  {isAlreadyAdded ? `✓ ${city}` : `+ ${city}`}
                </button>
              );
            })}
          </div>
        </div>

        {/* Custom City / Zip Input */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
          <input
            type="text"
            placeholder="Add another city or zip code..."
            value={newCityInput}
            onChange={(e) => setNewCityInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddCity(newCityInput);
              }
            }}
            className="flex-1 min-h-[44px] sm:min-h-0 bg-cream border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 text-base sm:text-xs text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
          />
          <button
            type="button"
            onClick={() => handleAddCity(newCityInput)}
            className="min-h-[44px] sm:min-h-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:px-3.5 sm:py-2 bg-olive-700 hover:bg-olive-800 text-cream rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium transition-colors cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
            <span>Add City</span>
          </button>
        </div>
      </div>

      {/* SECTION 4: BEDROOMS, BATHROOMS, SQFT & STORIES */}
      <div className="bg-cream border border-[#E8E3D8] rounded-[9px] p-4 sm:p-5 space-y-4">
        <div className="flex items-start justify-between gap-4 flex-wrap pb-3 border-b border-[#EEE9DF]">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.16em] text-[#A27B4D] mb-1">
              Home specifications
            </div>
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-olive-50 text-[#2C484B] flex items-center justify-center shrink-0">
                <SlidersHorizontal className="w-4 h-4" />
              </div>
              <h3 className="font-display text-[17px] font-semibold tracking-[-0.02em] text-[#2C484B]">
                4. Bed, Bath, Sqft &amp; Stories
              </h3>
            </div>
            <p className="text-sm sm:text-xs text-tan-500 mt-1">
              Minimum bedrooms, bathrooms, square footage, and stories preference.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
          {/* Bedrooms */}
          <div>
            <label className="text-sm sm:text-xs font-medium text-olive-900 mb-2 sm:mb-1.5 flex items-center gap-1.5">
              <Bed className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-olive-700" />
              <span>Bedrooms</span>
            </label>
            <div className="grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setBedsMin(count);
                  }}
                  className={`min-h-[44px] sm:min-h-0 py-2.5 sm:py-2 rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium tabular-nums transition-colors border cursor-pointer ${
                    bedsMin === count
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300'
                  }`}
                >
                  {count}+
                </button>
              ))}
            </div>
          </div>

          {/* Bathrooms */}
          <div>
            <label className="text-sm sm:text-xs font-medium text-olive-900 mb-2 sm:mb-1.5 flex items-center gap-1.5">
              <Bath className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-olive-700" />
              <span>Bathrooms</span>
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {[1, 2, 3, 4].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => {
                    markDirty();
                    setBathsMin(count);
                  }}
                  className={`min-h-[44px] sm:min-h-0 py-2.5 sm:py-2 rounded-xl sm:rounded-lg text-sm sm:text-xs font-medium tabular-nums transition-colors border cursor-pointer ${
                    bathsMin === count
                      ? 'bg-olive-700 text-cream border-olive-800'
                      : 'bg-cream hover:bg-tan-50 text-olive-900 border-tan-300'
                  }`}
                >
                  {count}+
                </button>
              ))}
            </div>
          </div>

          {/* Min Sqft */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-2 sm:mb-1.5">
              Min Sqft
            </label>
            <div className="relative">
              <input
                type="text"
                inputMode="numeric"
                value={minSqftInput}
                placeholder="500"
                onChange={(e) => {
                  markDirty();
                  setMinSqftInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                }}
                className="w-full min-h-[44px] sm:min-h-0 bg-cream border border-tan-300 rounded-xl sm:rounded-lg px-3.5 py-2.5 sm:px-3 sm:py-2 pr-12 text-base sm:text-xs font-medium tabular-nums text-olive-900 placeholder:text-tan-400 focus:outline-none focus:border-olive-700"
              />
              <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-tan-500 text-sm sm:text-xs">
                sqft
              </span>
            </div>
          </div>

          {/* Stories */}
          <div>
            <label className="block text-sm sm:text-xs font-medium text-olive-900 mb-2 sm:mb-1.5">
              Stories
            </label>
            <select
              value={stories}
              onChange={(e) => {
                markDirty();
                setStories(e.target.value);
              }}
              className="w-full min-h-[44px] sm:min-h-0 bg-cream border border-tan-300 rounded-xl sm:rounded-lg px-3 py-2.5 sm:px-2.5 sm:py-2 text-base sm:text-xs font-medium text-olive-900 focus:outline-none focus:border-olive-700 cursor-pointer"
            >
              <option value="Any">Any Stories</option>
              <option value="1-Story">1-Story (Single Level)</option>
              <option value="2-Story">2-Story</option>
              <option value="3+ Stories">3+ Stories</option>
            </select>
          </div>
        </div>
      </div>

    </div>
  );
};
