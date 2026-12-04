/**
 * Real Estate Search URL generator (Zillow, Redfin & ChatGPT Search)
 * Grounded strictly in client's selected location cities:
 * 1. Target budget (min & max price)
 * 2. Property types (Single Family, Condo, Townhouse, Multi-Family, etc.)
 * 3. Specific Selected City / Cities (Irvine, Newport Beach, Anaheim, Huntington Beach, etc.)
 * 4. Room & spec criteria (beds, baths, min sqft, stories)
 */

export interface PropertySearchCriteria {
  locations?: string[];
  primaryLocation?: string;
  minPrice?: number;
  maxPrice?: number;
  propertyTypes?: string[];
  bedsMin?: number;
  bathsMin?: number;
  minSqft?: number;
  stories?: string;
}

/**
 * Filters and sanitizes client location list, ensuring only actual cities/zip codes are retained.
 * Discards generic region strings like "Orange County" or legacy out-of-state artifacts.
 */
export function cleanClientLocations(locations?: string[]): string[] {
  if (!locations || !Array.isArray(locations)) return ['Irvine'];
  const cleaned = locations
    .map((l) => l.trim())
    .filter((l) => l && !/^(orange county|county)$/i.test(l))
    .filter((l) => !/austin|travis|mueller|circle c|lost creek|steiner|cedar park|leander|texas|nevada/i.test(l));
  return cleaned.length > 0 ? cleaned : ['Irvine'];
}

/**
 * Resolves a selected city into Zillow canonical route and display search term.
 * Bases search strictly on the client's chosen city (e.g. Irvine, Newport Beach, etc.).
 */
export function resolveLocation(criteria: PropertySearchCriteria): {
  cityName: string;
  searchTerm: string;
  urlPath: string;
} {
  const primary = criteria.primaryLocation?.trim();
  const isPrimaryGeneric =
    !primary ||
    /^(orange county|county)$/i.test(primary) ||
    /austin|travis|texas|nevada/i.test(primary);

  const cleanLocs = cleanClientLocations(criteria.locations);
  const selectedCity = !isPrimaryGeneric && primary ? primary : cleanLocs[0];

  // Check if it's a 5-digit zip code
  if (/^\d{5}$/.test(selectedCity)) {
    return {
      cityName: selectedCity,
      searchTerm: selectedCity,
      urlPath: selectedCity,
    };
  }

  // Strip any trailing ", CA" or " CA" if present
  const baseCity = selectedCity.replace(/,?\s*CA$/i, '').trim();
  const slug = baseCity.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const urlPath = `${slug}-ca`;
  const searchTerm = `${baseCity}, CA`;

  return {
    cityName: baseCity,
    searchTerm,
    urlPath,
  };
}

/**
 * Builds a filtered Zillow search URL directly for the selected city and criteria
 */
export const buildZillowSearchUrl = (criteria: PropertySearchCriteria): string => {
  const { searchTerm, urlPath } = resolveLocation(criteria);

  const filterState: Record<string, any> = {
    sort: { value: 'days' }, // Newest first
    ah: { value: true },    // Active agent and MLS listings for sale
  };

  // 1. Budget Range
  const min = criteria.minPrice && criteria.minPrice > 0 ? criteria.minPrice : undefined;
  const max = criteria.maxPrice && criteria.maxPrice > 0 ? criteria.maxPrice : undefined;

  if (min !== undefined || max !== undefined) {
    const priceObj: { min?: number; max?: number } = {};
    if (min !== undefined) priceObj.min = min;
    if (max !== undefined) priceObj.max = max;
    filterState.price = priceObj;
  }

  // 2. Bedrooms Min
  if (criteria.bedsMin && criteria.bedsMin > 0) {
    filterState.beds = { min: criteria.bedsMin };
  }

  // 3. Bathrooms Min
  if (criteria.bathsMin && criteria.bathsMin > 0) {
    filterState.baths = { min: criteria.bathsMin };
  }

  // 4. Square Footage (default 500 sqft)
  const effectiveMinSqft = criteria.minSqft && criteria.minSqft > 0 ? criteria.minSqft : 500;
  filterState.sqft = { min: effectiveMinSqft };

  // 5. Property Types
  if (criteria.propertyTypes && criteria.propertyTypes.length > 0) {
    const types = criteria.propertyTypes.map((t) => t.toLowerCase());
    if (types.some((t) => t.includes('single') || t.includes('house'))) {
      filterState.sf = { value: true };
    }
    if (types.some((t) => t.includes('condo'))) {
      filterState.con = { value: true };
    }
    if (types.some((t) => t.includes('townhouse') || t.includes('townhome'))) {
      filterState.tow = { value: true };
    }
    if (types.some((t) => t.includes('multi'))) {
      filterState.mf = { value: true };
    }
    if (types.some((t) => t.includes('mobile') || t.includes('manufactured'))) {
      filterState.manu = { value: true };
    }
    if (types.some((t) => t.includes('land') || t.includes('lot'))) {
      filterState.land = { value: true };
    }
  }

  // 6. Single Story filter
  if (criteria.stories && criteria.stories.includes('1')) {
    filterState.singlestory = { value: true };
  }

  const searchQueryState = {
    pagination: {},
    usersSearchTerm: searchTerm,
    filterState,
  };

  return `https://www.zillow.com/${urlPath}/?searchQueryState=${encodeURIComponent(JSON.stringify(searchQueryState))}`;
};

/**
 * Open Zillow search for listings matching client criteria in a new tab
 */
export const openZillowSearch = (criteria: PropertySearchCriteria): void => {
  const url = buildZillowSearchUrl(criteria);
  window.open(url, '_blank', 'noopener,noreferrer');
};

const REDFIN_CA_CITY_IDS: Record<string, { id: number; slug: string }> = {
  irvine: { id: 10134, slug: 'Irvine' },
  'newport beach': { id: 13444, slug: 'Newport-Beach' },
  anaheim: { id: 543, slug: 'Anaheim' },
  'huntington beach': { id: 9338, slug: 'Huntington-Beach' },
  'laguna beach': { id: 10543, slug: 'Laguna-Beach' },
  'costa mesa': { id: 4507, slug: 'Costa-Mesa' },
  tustin: { id: 19597, slug: 'Tustin' },
  'mission viejo': { id: 12204, slug: 'Mission-Viejo' },
  'lake forest': { id: 10390, slug: 'Lake-Forest' },
  fullerton: { id: 6753, slug: 'Fullerton' },
  'dana point': { id: 5181, slug: 'Dana-Point' },
  'san clemente': { id: 17594, slug: 'San-Clemente' },
  'aliso viejo': { id: 374, slug: 'Aliso-Viejo' },
  'laguna niguel': { id: 10255, slug: 'Laguna-Niguel' },
};

/**
 * Builds a filtered Redfin search URL directly for the selected city/zip and client criteria
 */
export const buildRedfinSearchUrl = (criteria: PropertySearchCriteria): string => {
  const { cityName } = resolveLocation(criteria);

  // Build Redfin filter segments
  const filters: string[] = [];

  const min = criteria.minPrice && criteria.minPrice > 0 ? criteria.minPrice : undefined;
  const max =
    criteria.maxPrice && criteria.maxPrice > 0 ? criteria.maxPrice : undefined;

  if (min !== undefined) {
    filters.push(`min-price=${Math.round(min)}`);
  }
  if (max !== undefined) {
    filters.push(`max-price=${Math.round(max)}`);
  }

  if (criteria.bedsMin && criteria.bedsMin > 0) {
    filters.push(`min-beds=${criteria.bedsMin}`);
  }
  if (criteria.bathsMin && criteria.bathsMin > 0) {
    filters.push(`min-baths=${criteria.bathsMin}`);
  }
  const effectiveMinSqft = criteria.minSqft && criteria.minSqft > 0 ? criteria.minSqft : 500;
  filters.push(`min-sqft=${effectiveMinSqft}`);

  if (criteria.propertyTypes && criteria.propertyTypes.length > 0) {
    const redfinTypes: string[] = [];
    const lowerTypes = criteria.propertyTypes.map((t) => t.toLowerCase());
    if (lowerTypes.some((t) => t.includes('single') || t.includes('house'))) {
      redfinTypes.push('house');
    }
    if (lowerTypes.some((t) => t.includes('condo'))) {
      redfinTypes.push('condo');
    }
    if (lowerTypes.some((t) => t.includes('townhouse') || t.includes('townhome'))) {
      redfinTypes.push('townhouse');
    }
    if (lowerTypes.some((t) => t.includes('multi'))) {
      redfinTypes.push('multifamily');
    }
    if (lowerTypes.some((t) => t.includes('mobile') || t.includes('manufactured'))) {
      redfinTypes.push('mobile');
    }
    if (lowerTypes.some((t) => t.includes('land') || t.includes('lot'))) {
      redfinTypes.push('land');
    }
    if (redfinTypes.length > 0) {
      filters.push(`property-type=${redfinTypes.join('+')}`);
    }
  }

  if (criteria.stories && criteria.stories.includes('1')) {
    filters.push('min-stories=1', 'max-stories=1');
  } else if (criteria.stories && criteria.stories.includes('2')) {
    filters.push('min-stories=2');
  }

  const filterSegment = filters.length > 0 ? `/filter/${filters.join(',')}` : '';

  // Zipcode route
  if (/^\d{5}$/.test(cityName)) {
    return `https://www.redfin.com/zipcode/${cityName}${filterSegment}`;
  }

  // City route (use exact region ID when known, otherwise CA city slug)
  const key = cityName.toLowerCase();
  const known = REDFIN_CA_CITY_IDS[key];
  if (known) {
    return `https://www.redfin.com/city/${known.id}/CA/${known.slug}${filterSegment}`;
  }

  const titleSlug = cityName
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join('-');

  return `https://www.redfin.com/city/CA/${encodeURIComponent(titleSlug)}${filterSegment}`;
};

/**
 * Open Redfin search for listings matching client criteria in a new tab
 */
export const openRedfinSearch = (criteria: PropertySearchCriteria): void => {
  const url = buildRedfinSearchUrl(criteria);
  window.open(url, '_blank', 'noopener,noreferrer');
};

const formatPromptPrice = (amount: number): string => {
  if (amount >= 1000000) {
    const millions = Number((amount / 1000000).toFixed(3));
    return `$${millions}M`;
  }
  return `$${Math.round(amount / 1000)}k`;
};

/**
 * Builds a pre-filled ChatGPT search URL with the client's exact criteria and city
 */
export const buildChatGptSearchUrl = (criteria: PropertySearchCriteria): string => {
  const { searchTerm } = resolveLocation(criteria);
  const cleanLocs = cleanClientLocations(criteria.locations);

  const parts: string[] = [`Find active homes for sale in ${searchTerm}`];
  if (cleanLocs.length > 1) {
    parts.push(`(also check ${cleanLocs.join(', ')})`);
  }

  const details: string[] = [];
  if (criteria.propertyTypes && criteria.propertyTypes.length > 0) {
    details.push(criteria.propertyTypes.join(' or '));
  }

  const min = criteria.minPrice && criteria.minPrice > 0 ? criteria.minPrice : undefined;
  const max =
    criteria.maxPrice && criteria.maxPrice > 0 ? criteria.maxPrice : undefined;
  if (min && max) {
    details.push(`price ${formatPromptPrice(min)} to ${formatPromptPrice(max)}`);
  } else if (min) {
    details.push(`over ${formatPromptPrice(min)}`);
  } else if (max) {
    details.push(`under ${formatPromptPrice(max)}`);
  }

  if (criteria.bedsMin && criteria.bedsMin > 0) {
    details.push(`${criteria.bedsMin}+ beds`);
  }
  if (criteria.bathsMin && criteria.bathsMin > 0) {
    details.push(`${criteria.bathsMin}+ baths`);
  }
  const effectiveMinSqft = criteria.minSqft && criteria.minSqft > 0 ? criteria.minSqft : 500;
  details.push(`${effectiveMinSqft}+ sq ft`);
  if (criteria.stories && criteria.stories !== 'Any') {
    details.push(criteria.stories);
  }

  const criteriaText =
    details.length > 0
      ? `${parts.join(' ')} matching: ${details.join(', ')}.`
      : `${parts.join(' ')}.`;

  const prompt = [
    `Search Zillow and Redfin for ${criteriaText.replace(/^Find /, '')}`,
    `Display results in a Zillow-style real estate format (interactive Zillow property map and listing cards if available; otherwise a clean list with direct clickable Zillow and Redfin links).`,
    `Show ONLY real, verified currently active listings with exact street address, listing price, beds, baths, sq ft, days on market, and a verified Zillow or Redfin listing URL.`,
    `Do NOT generate a custom map, chart map, or generic places map, and NEVER include unverified, placeholder, or fabricated property information.`,
  ].join(' ');

  return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
};

/**
 * Open ChatGPT search for listings matching client criteria in a new tab
 */
export const openChatGptSearch = (criteria: PropertySearchCriteria): void => {
  const url = buildChatGptSearchUrl(criteria);
  window.open(url, '_blank', 'noopener,noreferrer');
};

export interface SellerCmaPromptInput {
  address?: string;
  city?: string;
  state?: string;
  zipCode?: string;
  propertyType?: string;
  beds?: number;
  baths?: number;
  sqft?: number;
  lotSize?: string;
  yearBuilt?: number;
  stories?: string;
  garageSpaces?: string;
  condition?: string;
  upgradesAndFeatures?: string;
  reasonForSelling?: string;
  desiredTimeline?: string;
}

/**
 * Generates an expert Real Estate Comparative Market Analysis (CMA) prompt
 * strictly anchored to comps within a 2-mile radius from the last 4 months,
 * returning 3 pricing tiers (Competitive/Quick Sale, Fair Market, Aspirational).
 */
export const buildSellerCmaPrompt = (property: SellerCmaPromptInput): string => {
  const locationParts = [
    property.address?.trim(),
    property.city?.trim(),
    [property.state?.trim(), property.zipCode?.trim()].filter(Boolean).join(' '),
  ].filter(Boolean);

  const subjectAddress =
    locationParts.length > 0 ? locationParts.join(', ') : 'the subject property (or specified market area)';

  const pTypeLower = (property.propertyType || '').toLowerCase();
  const isMobileHome = pTypeLower.includes('mobile') || pTypeLower.includes('manufactured');
  const isCondoOrTown = pTypeLower.includes('condo') || pTypeLower.includes('townhouse') || pTypeLower.includes('townhome');

  const specs: string[] = [];
  if (property.propertyType) specs.push(`Property Type: ${property.propertyType}`);
  if (property.beds !== undefined && property.beds > 0) specs.push(`Bedrooms: ${property.beds}`);
  if (property.baths !== undefined && property.baths > 0) specs.push(`Bathrooms: ${property.baths}`);
  if (property.sqft !== undefined && property.sqft > 0) {
    specs.push(`Living Area: ${property.sqft.toLocaleString()} sq ft`);
  }
  if (property.lotSize?.trim()) specs.push(`Lot Size: ${property.lotSize.trim()}`);
  if (property.yearBuilt && property.yearBuilt > 0) specs.push(`Year Built: ${property.yearBuilt}`);
  if (property.stories && property.stories !== 'Any') specs.push(`Stories: ${property.stories}`);
  if (property.garageSpaces?.trim()) specs.push(`Garage / Parking: ${property.garageSpaces.trim()}`);
  if (property.condition?.trim()) specs.push(`Condition: ${property.condition.trim()}`);

  const minSqftMatch =
    property.sqft && property.sqft > 0 ? Math.round(property.sqft * 0.85).toLocaleString() : 'similar';
  const maxSqftMatch =
    property.sqft && property.sqft > 0 ? Math.round(property.sqft * 1.15).toLocaleString() : 'similar';
  const sqftWindow =
    property.sqft && property.sqft > 0 ? `${minSqftMatch}–${maxSqftMatch} sq ft (±15%)` : 'similar living area';

  const communityPriorityRule = isMobileHome
    ? `3. Same Community Priority: First search the entire subject mobile/manufactured home community or park and match comparable monthly space rent / land-lease costs before expanding to the 2-mile radius.`
    : isCondoOrTown
    ? `3. Same Community / Complex Priority: First conduct a comprehensive search of the subject condominium complex, townhome community, or subdivision before expanding to the 2-mile radius.`
    : `3. Immediate Neighborhood Priority: Search the subject neighborhood or subdivision first, then include all qualifying comparables within the 2-mile radius.`;

  return [
    `Prepare a Comparative Market Analysis (CMA) for ${subjectAddress}.`,
    ``,
    `MANDATORY ACCURACY & STRICT STANDARDIZATION RULES (DO NOT VIOLATE):`,
    `1. NO FAKE OR INVENTED INFORMATION: Use ONLY real, verified listings and public records from live web search. NEVER fabricate addresses, prices, dates, DOM, year built, square footage, or URLs. If a data point or link cannot be verified, write "N/A" rather than guessing.`,
    `2. STRICT REPORT STRUCTURE: Follow the EXACT 4-section structure below in this exact order for EVERY report. Do NOT change the layout, do NOT add a cover letter, agent bio, "Seller Objective", "Timeline", or "Notes" section on the main page.`,
    `3. NO INVENTED BRANDING: Do NOT add any company, brokerage, team, or partner name, logo, or footer branding anywhere in the response or PDF. Use ONLY the title "Comparative Market Analysis" and the property address in the header.`,
    ``,
    `SUBJECT PROPERTY SPECS:`,
    `- Address / Location: ${subjectAddress}`,
    specs.length > 0 ? specs.map((s) => `- ${s}`).join('\n') : `- Standard residential property`,
    ``,
    `COMPARABLE SELECTION RULES:`,
    `- Radius: Strictly within a 2-mile radius of ${subjectAddress} (ONLY expand slightly if fewer than 3 true comps exist, and clearly disclose the exact distance).`,
    `- Timeframe: Closed/Sold comps within the last 4 months ONLY (most recent first), plus current Active and Pending competing listings within 2 miles.`,
    `- Criteria: Same property type (${property.propertyType || 'exact match'}), similar beds/baths, living area (${sqftWindow}), lot size, and condition.`,
    ``,
    `MANDATORY COMPREHENSIVE SEARCH & COMPLETENESS PROTOCOL:`,
    `1. Exhaustive Search: Identify ALL available qualifying Closed/Sold, Pending, Active Under Contract, Contingent, and Active properties within the 2-mile radius. Do not arbitrarily limit the number of comparable properties.`,
    `2. Multiple Sources: Cross-reference Zillow, Redfin, Realtor.com, MLS/public property portals, and county records so no active, pending, or recently closed comps are missed.`,
    communityPriorityRule,
    `4. Address Variations: Search street abbreviations, directional prefixes, ZIP code, and unit identifiers when applicable.`,
    `5. Independent Status Searches: Conduct separate searches for Active listings, Pending/Under-Contract listings, and Closed/Sold properties in the last 4 months.`,
    `6. Verification & Completeness: If live search results are partial or uncertain, explicitly note any limitations rather than guessing or omitting comps.`,
    ``,
    `EXACT STANDARD REPORT FORMAT (USE THIS IDENTICAL STRUCTURE IN BOTH CHAT & PDF):`,
    `- Header: "Comparative Market Analysis" + Subject Property Address ONLY.`,
    `- Section 1 — Subject Property Summary: Clean specs table with physical property facts (Address, Property Type, Beds, Baths, Sq Ft, Lot Size, Year Built, Stories, Garage, Condition). NO Seller Objective and NO Notes.`,
    `- Section 2 — Comparable Properties Table (Closed/Sold in last 4 months + Pending + Active within 2 miles) with these EXACT columns:`,
    `  Address | Status | Distance | Date | Price | $/Sq Ft | Beds/Baths | Sq Ft | Year | DOM | Link`,
    `- Section 3 — Market & Valuation Breakdown: Verified median & average $/Sq Ft, average DOM, and brief condition/lot/size valuation notes.`,
    `- Section 4 — Three Recommended Listing Prices (3 side-by-side cards with exact price, $/Sq Ft, expected DOM, and 1–2 sentence rationale):`,
    `  1. Competitive / Quick-Sale Price`,
    `  2. Fair Market Price`,
    `  3. Aspirational Price`,
    ``,
    `DELIVERABLE — STANDARDIZED PDF REPORT:`,
    `- Generate and provide a downloadable PDF report matching the EXACT 4-section format above (zero invented company names, zero Seller Objective/Notes on page 1):`,
    `  * Colors: Deep Slate-Teal #244B52, Dark Ink #203B40, Warm Paper-Cream #FFFDF8 & Linen #F7F4EC, Soft Sage #E9EDE4, Warm Amber-Gold #C48C4E / #A27B4D, Linen Borders #E8E3D8, Muted Slate #5E706E.`,
    `  * Fonts: SF Pro Display / -apple-system (bold/semibold) for headings/metrics and SF Pro Text / Helvetica Neue (regular/medium with aligned numerals) for tables and body text.`,
  ].join('\n');
};

/**
 * Builds a pre-filled ChatGPT CMA Search URL for a seller's subject property
 */
export const buildSellerCmaChatGptUrl = (property: SellerCmaPromptInput): string => {
  const prompt = buildSellerCmaPrompt(property);
  return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
};

export interface BuyerPropertyPromptInput {
  address?: string;
  url?: string;
  price?: number;
  beds?: number;
  baths?: number;
  sqft?: number;
  propertyTypes?: string[];
  notes?: string;
}

/**
 * Generates a clean ChatGPT prompt returning the property information table,
 * a 2-mile comps table (last 3 months, same criteria), and a 2-mile closed
 * properties table (last 3 months, same criteria), plus a minimalistic PDF.
 */
export const buildBuyerPropertyPrompt = (input: BuyerPropertyPromptInput): string => {
  const target = input.address?.trim() || input.url?.trim() || 'this property';
  const hints: string[] = [];
  if (input.address?.trim()) hints.push(`- Address: ${input.address.trim()}`);
  if (input.url?.trim()) hints.push(`- Listing Link: ${input.url.trim()}`);
  if (input.price && input.price > 0) hints.push(`- Current Price: $${input.price.toLocaleString()}`);
  if (input.beds) hints.push(`- Beds: ${input.beds}`);
  if (input.baths) hints.push(`- Baths: ${input.baths}`);
  if (input.sqft) hints.push(`- Sq Ft: ${input.sqft.toLocaleString()}`);
  if (input.propertyTypes && input.propertyTypes.length > 0) {
    hints.push(`- Property Criteria: ${input.propertyTypes.join(', ')}`);
  }

  return [
    `Search live listings and public records for ${target}.`,
    `STRICT RULES: Use ONLY real, verified data and links (NEVER fabricate or guess any numbers, dates, years, or URLs—write "N/A" if unverified). Do NOT add any brokerage/company name, extra commentary, or unrequested sections. ONLY return the 3 clean tables below in this exact format and generate a downloadable PDF document containing ONLY these 3 tables.`,
    ``,
    hints.length > 0 ? `KNOWN DETAILS:\n${hints.join('\n')}\n` : '',
    `TABLE 1 — PROPERTY INFORMATION (2-column table: Field | Details):`,
    `- Address`,
    `- Listing Agent Name & Phone Number`,
    `- Beds / Baths`,
    `- Sq Ft (Living Area)`,
    `- Lot Size`,
    `- Year Built`,
    `- Days on Market (DOM)`,
    `- Price (if lowered, show a downward arrow ↓ and the previous price next to it in smaller muted text)`,
    `- Important Notes (number of units / ADU, HOA fee & details, solar panels owned/leased, key disclosures)`,
    `- Listing Link`,
    ``,
    `TABLE 2 — 2-MILE COMPS (LAST 3 MONTHS, SAME CRITERIA):`,
    `- Comparable Active / Pending listings within a 2-mile radius matching the same property type and similar beds, baths, and sq ft from the last 3 months.`,
    `- Columns: Address | Approx. Distance | DOM (Days on Market) | Price | Sq Ft | Year | Link`,
    ``,
    `TABLE 3 — 2-MILE CLOSED PROPERTIES (LAST 3 MONTHS, SAME CRITERIA):`,
    `- Closed / Sold properties within a 2-mile radius matching the same property type and criteria from the last 3 months.`,
    `- Columns: Address | Approx. Distance | DOM (Days on Market) | Price | Sq Ft | Year | Link`,
    ``,
    `DELIVERABLE — MINIMALISTIC PDF DOCUMENT:`,
    `- Generate and provide a downloadable PDF file with ONLY these 3 clean tables (no invented company/brokerage names, no extra unrequested commentary), styled with our app's exact palette and typography:`,
    `  * Colors: Deep Slate-Teal #244B52 (header bar & table headers), Dark Ink #203B40 (primary text), Warm Paper-Cream #FFFDF8 & Linen #F7F4EC (backgrounds), Soft Sage #E9EDE4 (subtle highlight/alternating rows), Warm Amber-Gold #C48C4E / #A27B4D (section kickers & accent rules), Linen Borders #E8E3D8 (thin table dividers), Muted Slate #5E706E (labels & small previous price).`,
    `  * Fonts: SF Pro Display / -apple-system (semibold/bold) for headings and prices, and SF Pro Text / Helvetica Neue (regular/medium with aligned numerals) for table cells and labels.`,
    `  * Layout: Minimalistic editorial tables with generous margins, thin #E8E3D8 dividers, clickable listing links, and zero clutter.`,
  ]
    .filter(Boolean)
    .join('\n');
};

export const buildBuyerPropertyChatGptUrl = (input: BuyerPropertyPromptInput): string => {
  const prompt = buildBuyerPropertyPrompt(input);
  return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
};

export type RedfinCriteria = PropertySearchCriteria;
export const buildRedfinSearchQueryUrl = buildRedfinSearchUrl;
