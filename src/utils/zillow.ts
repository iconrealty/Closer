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

  const prompt =
    details.length > 0
      ? `${parts.join(' ')} matching: ${details.join(', ')}. Please use the show map option to display these properties on a map and include current Zillow or Redfin listing links.`
      : `${parts.join(' ')}. Please use the show map option to display these properties on a map and include current Zillow or Redfin listing links.`;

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
 * returning 3 pricing tiers (Competitive/Quick Sale, Fair Market, Aspirational),
 * formatted cleanly, and including a branded PDF using the app's exact colors and fonts.
 */
export const buildSellerCmaPrompt = (property: SellerCmaPromptInput): string => {
  const locationParts = [
    property.address?.trim(),
    property.city?.trim(),
    [property.state?.trim(), property.zipCode?.trim()].filter(Boolean).join(' '),
  ].filter(Boolean);

  const subjectAddress =
    locationParts.length > 0 ? locationParts.join(', ') : 'the subject property';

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
    property.sqft && property.sqft > 0 ? `${minSqftMatch}–${maxSqftMatch} sq ft (±15%)` : 'similar sq ft';

  return [
    `Prepare a Comparative Market Analysis (CMA) for ${subjectAddress}.`,
    ``,
    `MANDATORY ACCURACY & STRICT STANDARDIZATION RULES (DO NOT VIOLATE):`,
    `1. NO FAKE OR INVENTED INFORMATION: Use ONLY real, verified listings and public records from live web search. NEVER fabricate addresses, prices, dates, DOM, year built, square footage, or URLs. If a data point or link cannot be verified, write "N/A" rather than guessing.`,
    `2. DO NOT ADD ANYTHING NOT ASKED FOR: Follow the EXACT 4-section structure below in this exact order for EVERY report. Do NOT change the layout, do NOT add extra sections, do NOT add a cover letter, agent bio, "Seller Objective", "Timeline", or "Notes" section on the main page.`,
    `3. NO INVENTED BRANDING: Do NOT add any company, brokerage, team, or partner name (such as "Icon Realty Partners" or any other agency name), logo, or footer branding anywhere in the response or PDF. Use ONLY the title "Comparative Market Analysis" and the property address in the header.`,
    ``,
    `SUBJECT PROPERTY SPECS:`,
    `- Address / Location: ${subjectAddress}`,
    specs.length > 0 ? specs.map((s) => `- ${s}`).join('\n') : `- Standard residential property`,
    ``,
    `COMPARABLE SELECTION RULES:`,
    `- Radius: Strictly within a 2-mile radius of ${subjectAddress}.`,
    `- Timeframe: Closed/Sold comps within the last 4 months ONLY (most recent first), plus current Active and Pending competing listings within 2 miles.`,
    `- Criteria: Same property type (${property.propertyType || 'same property type'}), similar beds/baths, similar living area (${sqftWindow}), lot size, and condition.`,
    ``,
    `MANDATORY COMPREHENSIVE SEARCH & COMPLETENESS PROTOCOL:`,
    `1. Exhaustive Search: Identify ALL available qualifying Closed/Sold, Pending, Active Under Contract, Contingent, and Active properties within the specified radius. Do not arbitrarily limit the number of comparable properties or stop after finding a small sample.`,
    `2. Multiple Sources: Independently search Zillow, Redfin, Realtor.com, Trulia, Homes.com, and publicly accessible MLS listing data. Do not rely on a single website or search query.`,
    `3. Same Community Priority: For mobile homes, manufactured homes, condominiums, and townhouses, first conduct a comprehensive search of the entire subject community, park, complex, or subdivision before expanding to the specified radius.`,
    `4. Address Variations: Search all variations of the property address, including street abbreviations, directional prefixes, community name, ZIP code, and unit identifiers such as Unit, Space, Lot, SPC, and #.`,
    `5. Independent Status Searches: Conduct separate searches for:`,
    `   - All Active listings, regardless of original listing date.`,
    `   - All Pending, Contingent, and Active Under Contract listings.`,
    `   - All Closed/Sold properties within the specified timeframe.`,
    `6. Search Before Filtering: Initially search without restrictive bedroom, bathroom, or square footage filters to avoid overlooking incorrectly categorized or incompletely indexed listings. Then manually apply the required comparable selection criteria.`,
    `7. Missing Information: Do not exclude an otherwise qualifying comparable solely because DOM, year built, lot size, or another secondary data point is unavailable. Mark unavailable information as N/A. If a mandatory eligibility criterion cannot be verified, identify the property as unverified and exclude it from valuation calculations.`,
    `8. Cross-Verification: Verify listing status, current price, sale date, physical specifications, and MLS number using multiple sources whenever possible. Identify duplicate listings and relisted properties. Use the most recent reliable information.`,
    `9. Final Completeness Audit: Before calculating market statistics or recommended listing prices, repeat the search using the community name, full street address without unit numbers, address variations, and each listing status independently. Confirm that no identified qualifying property has been omitted.`,
    `10. Valuation Integrity: Include every verified qualifying comparable in Section 2. Calculate valuation metrics using the complete verified dataset. Give greater valuation weight to properties most similar to the subject rather than selectively omitting less favorable comparable properties.`,
    `11. Search Transparency: If public listing coverage is incomplete, sources conflict, or qualifying properties cannot be verified, disclose these limitations briefly within Section 2. Never claim that the search is exhaustive unless completeness can be established.`,
    `12. Preserve Report Structure: Perform this research and validation before generating the CMA. Maintain the exact four-section report structure, original comparable table columns, colors, typography, and branding restrictions. Do not create additional report sections.`,
    ``,
    `EXACT STANDARD REPORT FORMAT (USE THIS IDENTICAL STRUCTURE IN BOTH CHAT & PDF):`,
    `- Header: "Comparative Market Analysis" + Subject Property Address ONLY.`,
    `- Section 1 — Subject Property Summary: Clean specs table with ONLY the physical property facts above (Address, Property Type, Beds, Baths, Sq Ft, Lot Size, Year Built, Stories, Garage, Condition). NO Seller Objective and NO Notes.`,
    `- Section 2 — Comparable Properties Table (Closed/Sold in last 4 months + Pending + Active within 2 miles) with these EXACT columns:`,
    `  Address | Status | Distance | Date | Price | $/Sq Ft | Beds/Baths | Sq Ft | Year | DOM | Link`,
    `  (Include the Year Built and a real clickable Zillow/Redfin listing Link for every Closed, Pending, and Active property.)`,
    `- Section 3 — Market & Valuation Breakdown: Verified median & average $/Sq Ft, average DOM, and brief condition/lot/size valuation notes.`,
    `- Section 4 — Three Recommended Listing Prices (3 side-by-side cards with exact price, $/Sq Ft, expected DOM, and 1–2 sentence rationale):`,
    `  1. Competitive / Quick-Sale Price`,
    `  2. Fair Market Price`,
    `  3. Aspirational Price`,
    ``,
    `DELIVERABLE — STANDARDIZED PDF REPORT:`,
    `- Generate and provide a downloadable PDF report matching the EXACT 4-section format above (zero extra pages, zero invented company names, zero Seller Objective/Notes on page 1):`,
    `  * Colors: Deep Slate-Teal #244B52 (header banner & table headers), Dark Ink #203B40 (primary text), Warm Paper-Cream #FFFDF8 & Linen #F7F4EC (backgrounds), Soft Sage #E9EDE4 (Fair Market card & subtle row highlight), Warm Amber-Gold #C48C4E / #A27B4D (section kickers & Competitive card), Linen Borders #E8E3D8, Muted Slate #5E706E (captions).`,
    `  * Fonts: Manrope (bold/semibold) for headings and price callouts, and DM Sans (regular/medium with aligned numerals) for body text and tables.`,
    `  * Layout: Clean 2-page editorial layout with generous margins, the exact 4 sections above, clickable listing links in Section 2, and nothing else.`,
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
 * properties table (last 3 months, same criteria) + a branded PDF document.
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
    `STRICT RULES: Use ONLY real, verified data and links (NEVER fabricate or guess any numbers, dates, years, or URLs—write "N/A" if unverified). Do NOT add any brokerage/company name, extra commentary, or unrequested sections. ONLY return the 3 minimalistic tables below in this exact format and generate a downloadable PDF document containing ONLY these 3 tables.`,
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
    `- Comparable Active / Pending listings within a 2-mile radius matching the same property criteria (type, similar beds/baths & sq ft) from the last 3 months.`,
    `- Columns: Address | Approx. Distance | DOM (Days on Market) | Price | Sq Ft | Year | Link`,
    ``,
    `TABLE 3 — 2-MILE CLOSED PROPERTIES (LAST 3 MONTHS, SAME CRITERIA):`,
    `- Closed / Sold properties within a 2-mile radius matching the same property criteria from the last 3 months.`,
    `- Columns: Address | Approx. Distance | DOM (Days on Market) | Price | Sq Ft | Year | Link`,
    ``,
    `DELIVERABLE — MINIMALISTIC PDF DOCUMENT:`,
    `- Generate and provide a downloadable 1–2 page PDF file with ONLY these 3 clean tables (no invented company/brokerage names, no extra sections), styled with our app's exact palette and typography:`,
    `  * Colors: Deep Slate-Teal #244B52 (header bar & table headers), Dark Ink #203B40 (primary text), Warm Paper-Cream #FFFDF8 & Linen #F7F4EC (backgrounds), Soft Sage #E9EDE4 (subtle highlight/alternating rows), Warm Amber-Gold #C48C4E / #A27B4D (section kickers & accent rules), Linen Borders #E8E3D8 (thin table dividers), Muted Slate #5E706E (labels & small previous price).`,
    `  * Fonts: Manrope (semibold/bold) for headings and prices, and DM Sans (regular/medium with aligned numerals) for table cells and labels.`,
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
