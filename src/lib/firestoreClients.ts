import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, GoogleSessionUser } from './firebaseAuth';
import { handleFirestoreError, OperationType } from './firestoreError';
import {
  BuyerOfferEstimate,
  BuyerPropertyComp,
  BuyerPropertySource,
  Client,
  ClientStage,
  ClientType,
  ExpectedEscrowTimeline,
  Priority,
  SellerCmaComp,
  SellerPropertyInfo,
  SentProperty,
  SentPropertyStatus,
  formatClientDisplayName,
  normalizeLeadSource,
} from '../types/crm';
import { isValidExpectedEscrowTimeline } from '../utils/escrowTimeline';

const VALID_TYPES: readonly ClientType[] = ['buyer', 'seller', 'buyer_seller', 'investor'];
const VALID_STAGES: readonly ClientStage[] = [
  'new_lead',
  'contacted',
  'active_showing',
  'under_contract',
  'closed',
  'long_term_nurture',
];
const VALID_PRIORITIES: readonly Priority[] = ['hot', 'warm', 'cold'];

function sanitizeId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_\-]/g, '-').slice(0, 128);
  return cleaned || `c-${Date.now()}`;
}

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function clampString(val: unknown, maxBytes: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  if (maxBytes <= 0) return '';
  let bytes = 0;
  let endIdx = 0;
  for (let i = 0; i < val.length; i += 1) {
    const code = val.charCodeAt(i);
    let charBytes = 1;
    let step = 1;
    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = val.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        charBytes = 4;
        step = 2;
      } else {
        continue;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      continue;
    } else {
      charBytes = 3;
    }
    if (bytes + charBytes > maxBytes) break;
    bytes += charBytes;
    endIdx = i + step;
    if (step === 2) i += 1;
  }
  return val.slice(0, endIdx);
}

function clampStringArray(val: unknown, maxItems: number, maxItemBytes = 160): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => clampString(item.trim(), maxItemBytes));
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined)
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function finiteNumberOrUndefined(val: unknown): number | undefined {
  return typeof val === 'number' && Number.isFinite(val) ? val : undefined;
}

export function sanitizeSellerProperty(raw: unknown): SellerPropertyInfo | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const src = raw as Record<string, unknown>;
  const out: SellerPropertyInfo = {
    address: clampString(src.address, 240).trim(),
    city: clampString(src.city, 120).trim(),
    propertyType: clampString(src.propertyType, 60).trim() || 'Single Family',
    beds: finiteNumberOrUndefined(src.beds) ?? 3,
    baths: finiteNumberOrUndefined(src.baths) ?? 2,
    sqft: finiteNumberOrUndefined(src.sqft) ?? 1800,
  };

  const state = clampString(src.state, 40).trim();
  if (state) out.state = state;
  const zipCode = clampString(src.zipCode, 20).trim();
  if (zipCode) out.zipCode = zipCode;
  const lotSize = clampString(src.lotSize, 80).trim();
  if (lotSize) out.lotSize = lotSize;
  const yearBuilt = finiteNumberOrUndefined(src.yearBuilt);
  if (yearBuilt !== undefined && yearBuilt > 0) out.yearBuilt = yearBuilt;
  const stories = clampString(src.stories, 60).trim();
  if (stories) out.stories = stories;
  const garageSpaces = clampString(src.garageSpaces, 40).trim();
  if (garageSpaces) out.garageSpaces = garageSpaces;
  const condition = clampString(src.condition, 80).trim();
  if (condition) out.condition = condition;
  const upgrades = clampString(src.upgradesAndFeatures, 3000).trim();
  if (upgrades) out.upgradesAndFeatures = upgrades;
  const reason = clampString(src.reasonForSelling, 1500).trim();
  if (reason) out.reasonForSelling = reason;
  const timeline = clampString(src.desiredTimeline, 120).trim();
  if (timeline) out.desiredTimeline = timeline;
  const competitivePrice = finiteNumberOrUndefined(src.competitivePrice);
  if (competitivePrice !== undefined && competitivePrice >= 0) out.competitivePrice = competitivePrice;
  const marketPrice = finiteNumberOrUndefined(src.marketPrice);
  if (marketPrice !== undefined && marketPrice >= 0) out.marketPrice = marketPrice;
  const aspirationalPrice = finiteNumberOrUndefined(src.aspirationalPrice);
  if (aspirationalPrice !== undefined && aspirationalPrice >= 0) out.aspirationalPrice = aspirationalPrice;

  const cmaSummary = clampString(src.cmaSummary, 6000).trim();
  if (cmaSummary) out.cmaSummary = cmaSummary;

  if (Array.isArray(src.cmaTalkingPoints)) {
    const pts = clampStringArray(src.cmaTalkingPoints, 12, 400);
    if (pts.length > 0) out.cmaTalkingPoints = pts;
  }

  if (Array.isArray(src.cmaComps)) {
    const comps: SellerCmaComp[] = src.cmaComps
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .slice(0, 25)
      .map((item, idx) => {
        const rawStatus = typeof item.status === 'string' ? item.status.trim() : 'Sold';
        const status: SellerCmaComp['status'] =
          rawStatus === 'Active' || rawStatus === 'Pending' ? rawStatus : 'Sold';
        const comp: SellerCmaComp = {
          id: sanitizeId(typeof item.id === 'string' ? item.id : `comp-${idx}-${Date.now()}`),
          address: clampString(item.address, 200).trim() || 'Comparable Property',
          status,
          price: finiteNumberOrUndefined(item.price) ?? 0,
          included: item.included !== false,
        };
        const dist = clampString(item.distanceMiles, 30).trim();
        if (dist) comp.distanceMiles = dist;
        const dt = clampString(item.date, 40).trim();
        if (dt) comp.date = dt;
        const sqft = finiteNumberOrUndefined(item.sqft);
        if (sqft !== undefined && sqft > 0) comp.sqft = sqft;
        const beds = finiteNumberOrUndefined(item.beds);
        if (beds !== undefined && beds >= 0) comp.beds = beds;
        const baths = finiteNumberOrUndefined(item.baths);
        if (baths !== undefined && baths >= 0) comp.baths = baths;
        const lotSize = clampString(item.lotSize, 60).trim();
        if (lotSize) comp.lotSize = lotSize;
        const yearBuilt = finiteNumberOrUndefined(item.yearBuilt);
        if (yearBuilt !== undefined && yearBuilt > 0) comp.yearBuilt = yearBuilt;
        const dom = finiteNumberOrUndefined(item.dom);
        if (dom !== undefined && dom >= 0) comp.dom = dom;
        const notes = clampString(item.notes, 400).trim();
        if (notes) comp.notes = notes;
        const url = clampString(item.url, 500).trim();
        if (url) comp.url = url;
        return comp;
      });
    if (comps.length > 0) out.cmaComps = comps;
  }

  return out;
}

const VALID_SENT_STATUSES: readonly SentPropertyStatus[] = [
  'to_show',
  'showing_scheduled',
  'shown',
  'interested',
  'offer_submitted',
  'sent',
  'rejected',
];

function sanitizeSafeHttpUrl(raw: unknown, maxLen = 1000): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, maxLen);
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function sanitizeSentProperties(rawList: unknown): SentProperty[] {
  if (!Array.isArray(rawList)) return [];

  return rawList
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .slice(0, 200)
    .map((item, idx): SentProperty => {
      const statusRaw = typeof item.status === 'string' ? item.status : 'to_show';
      const status: SentPropertyStatus = VALID_SENT_STATUSES.includes(
        statusRaw as SentPropertyStatus
      )
        ? (statusRaw as SentPropertyStatus)
        : 'to_show';

      const prop: SentProperty = {
        id: sanitizeId(typeof item.id === 'string' ? item.id : `prop-${Date.now()}-${idx}`),
        address: clampString(item.address, 240).trim() || 'Property Address',
        sentAt: clampString(item.sentAt, 64) || new Date().toISOString(),
        status,
      };

      const safeUrl = sanitizeSafeHttpUrl(item.url, 1000);
      if (safeUrl) prop.url = safeUrl;

      const price = finiteNumberOrUndefined(item.price);
      if (price !== undefined && price > 0) prop.price = Math.round(price);

      const previousPrice = finiteNumberOrUndefined(item.previousPrice);
      if (previousPrice !== undefined && previousPrice > 0) {
        prop.previousPrice = Math.round(previousPrice);
      }

      const beds = finiteNumberOrUndefined(item.beds);
      if (beds !== undefined && beds >= 0) prop.beds = beds;

      const baths = finiteNumberOrUndefined(item.baths);
      if (baths !== undefined && baths >= 0) prop.baths = baths;

      const yearBuilt = finiteNumberOrUndefined(item.yearBuilt);
      if (yearBuilt !== undefined && yearBuilt >= 1600 && yearBuilt <= 2100) {
        prop.yearBuilt = Math.round(yearBuilt);
      }

      const lotSqft = clampString(item.lotSqft, 80).trim();
      if (lotSqft) prop.lotSqft = lotSqft;

      const constructionSqft = finiteNumberOrUndefined(item.constructionSqft);
      if (constructionSqft !== undefined && constructionSqft > 0) {
        prop.constructionSqft = Math.round(constructionSqft);
      }

      const hoa = clampString(item.hoa, 80).trim();
      if (hoa) prop.hoa = hoa;

      const garage = clampString(item.garage, 80).trim();
      if (garage) prop.garage = garage;

      const listingAgentName = clampString(item.listingAgentName, 120).trim();
      if (listingAgentName) prop.listingAgentName = listingAgentName;

      const listingAgentPhone = clampString(item.listingAgentPhone, 40).trim();
      if (listingAgentPhone) prop.listingAgentPhone = listingAgentPhone;

      const dom = finiteNumberOrUndefined(item.dom);
      if (dom !== undefined && dom >= 0) prop.dom = Math.round(dom);

      const notes = clampString(item.notes, 3000).trim();
      if (notes) prop.notes = notes;

      const showingDate = clampString(item.showingDate, 32).trim();
      if (showingDate) prop.showingDate = showingDate;

      const showingTime = clampString(item.showingTime, 40).trim();
      if (showingTime) prop.showingTime = showingTime;

      const lastResearchedAt = clampString(item.lastResearchedAt, 64).trim();
      if (lastResearchedAt) prop.lastResearchedAt = lastResearchedAt;

      if (Array.isArray(item.comps)) {
        const cleanComps: BuyerPropertyComp[] = item.comps
          .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
          .slice(0, 12)
          .map((c, cIdx): BuyerPropertyComp => {
            const rawCompStatus = typeof c.status === 'string' ? c.status.trim() : 'Sold';
            const compStatus: BuyerPropertyComp['status'] =
              rawCompStatus === 'Active' || rawCompStatus === 'Pending' ? rawCompStatus : 'Sold';
            const comp: BuyerPropertyComp = {
              id: sanitizeId(typeof c.id === 'string' ? c.id : `comp-${idx}-${cIdx}`),
              address: clampString(c.address, 220).trim() || 'Comparable Property',
              status: compStatus,
              price: Math.round(finiteNumberOrUndefined(c.price) ?? 0),
            };
            const dist = clampString(c.distanceMiles, 30).trim();
            if (dist) comp.distanceMiles = dist;
            const dt = clampString(c.soldOrListDate, 40).trim();
            if (dt) comp.soldOrListDate = dt;
            const cBeds = finiteNumberOrUndefined(c.beds);
            if (cBeds !== undefined && cBeds >= 0) comp.beds = cBeds;
            const cBaths = finiteNumberOrUndefined(c.baths);
            if (cBaths !== undefined && cBaths >= 0) comp.baths = cBaths;
            const cSqft = finiteNumberOrUndefined(c.sqft);
            if (cSqft !== undefined && cSqft > 0) comp.sqft = Math.round(cSqft);
            const cLot = clampString(c.lotSize, 60).trim();
            if (cLot) comp.lotSize = cLot;
            const cYear = finiteNumberOrUndefined(c.yearBuilt);
            if (cYear !== undefined && cYear > 0) comp.yearBuilt = Math.round(cYear);
            const cDom = finiteNumberOrUndefined(c.dom);
            if (cDom !== undefined && cDom >= 0) comp.dom = Math.round(cDom);
            const cNotes = clampString(c.notes, 400).trim();
            if (cNotes) comp.notes = cNotes;
            const cUrl = sanitizeSafeHttpUrl(c.url, 1000);
            if (cUrl) comp.url = cUrl;
            return comp;
          })
          .filter((c) => c.price > 0);

        if (cleanComps.length > 0) prop.comps = cleanComps;
      }

      if (item.offerEstimate && typeof item.offerEstimate === 'object') {
        const oe = item.offerEstimate as Record<string, unknown>;
        const recOffer = finiteNumberOrUndefined(oe.recommendedOfferPrice);
        if (recOffer !== undefined && recOffer > 0) {
          const cleanOffer: BuyerOfferEstimate = {
            recommendedOfferPrice: Math.round(recOffer),
          };
          const low = finiteNumberOrUndefined(oe.offerRangeLow);
          if (low !== undefined && low > 0) cleanOffer.offerRangeLow = Math.round(low);
          const high = finiteNumberOrUndefined(oe.offerRangeHigh);
          if (high !== undefined && high > 0) cleanOffer.offerRangeHigh = Math.round(high);
          const listP = finiteNumberOrUndefined(oe.listingPrice);
          if (listP !== undefined && listP > 0) cleanOffer.listingPrice = Math.round(listP);
          const diffAmt = finiteNumberOrUndefined(oe.differenceAmount);
          if (diffAmt !== undefined) cleanOffer.differenceAmount = Math.round(diffAmt);
          const diffPct = finiteNumberOrUndefined(oe.differencePercent);
          if (diffPct !== undefined) cleanOffer.differencePercent = Number(diffPct.toFixed(1));
          const cnt = finiteNumberOrUndefined(oe.recentSalesCount);
          if (cnt !== undefined && cnt >= 0) cleanOffer.recentSalesCount = Math.round(cnt);
          const ppsf = finiteNumberOrUndefined(oe.avgPricePerSqft3Mo);
          if (ppsf !== undefined && ppsf > 0) cleanOffer.avgPricePerSqft3Mo = Math.round(ppsf);
          const sum = clampString(oe.recentSalesSummary, 800).trim();
          if (sum) cleanOffer.recentSalesSummary = sum;
          const rat = clampString(oe.rationale, 1000).trim();
          if (rat) cleanOffer.rationale = rat;
          prop.offerEstimate = cleanOffer;
        }
      }

      if (Array.isArray(item.researchSources)) {
        const sources: BuyerPropertySource[] = item.researchSources
          .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
          .slice(0, 10)
          .map((s) => ({
            title: clampString(s.title, 140).trim() || 'Listing Source',
            url: sanitizeSafeHttpUrl(s.url, 1000) || '',
          }))
          .filter((s) => Boolean(s.url));
        if (sources.length > 0) prop.researchSources = sources;
      }

      return prop;
    });
}

function buildMutableClientFields(client: Client, userId: string): Record<string, unknown> {
  const safeId = sanitizeId(client.id);
  const firstName = clampString(client.firstName, 100).trim() || 'Client';
  const lastName = clampString(client.lastName, 100).trim();
  const rawFormattedName = formatClientDisplayName({
    firstName,
    lastName,
    hasSecondaryContact: client.hasSecondaryContact,
    secondaryContact: client.secondaryContact,
    name: client.name,
  });
  const formattedName =
    clampString(rawFormattedName, 240, firstName).trim() || firstName;

  const type = VALID_TYPES.includes(client.type) ? client.type : 'buyer';
  const stage = VALID_STAGES.includes(client.stage) ? client.stage : 'new_lead';
  const priority = VALID_PRIORITIES.includes(client.priority) ? client.priority : 'warm';
  const source = normalizeLeadSource(client.source);

  const payload: Record<string, unknown> = {
    id: safeId,
    ownerId: userId,
    firstName,
    lastName,
    name: formattedName,
    phone: clampString(client.phone, 40),
    email: clampString(client.email, 254),
    type,
    stage,
    priority,
    source,
    targetPriceMin:
      typeof client.targetPriceMin === 'number' && Number.isFinite(client.targetPriceMin)
        ? client.targetPriceMin
        : 0,
    targetPriceMax:
      typeof client.targetPriceMax === 'number' && Number.isFinite(client.targetPriceMax)
        ? client.targetPriceMax
        : 0,
    locations: clampStringArray(client.locations, 20),
    criteriaNotes: clampString(client.criteriaNotes, 5000),
    preApproved: Boolean(client.preApproved),
    lastContactedAt: clampString(client.lastContactedAt, 64) || new Date().toISOString(),
    nextFollowUpDate:
      clampString(client.nextFollowUpDate, 32) || new Date().toISOString().split('T')[0],
    activity: Array.isArray(client.activity)
      ? stripUndefined(
          client.activity
            .filter((item): item is Client['activity'][number] =>
              Boolean(item && typeof item === 'object' && !Array.isArray(item))
            )
            .slice(0, 500)
        )
      : [],
    tags: clampStringArray(client.tags, 30),
  };

  if (isValidExpectedEscrowTimeline(client.expectedEscrowTimeline)) {
    payload.expectedEscrowTimeline = client.expectedEscrowTimeline;
  }
  if (client.hasSecondaryContact !== undefined) {
    payload.hasSecondaryContact = Boolean(client.hasSecondaryContact);
  }
  if (client.secondaryContact && typeof client.secondaryContact === 'object') {
    payload.secondaryContact = stripUndefined(client.secondaryContact);
  }
  if (typeof client.primaryLocation === 'string' && client.primaryLocation.trim()) {
    payload.primaryLocation = clampString(client.primaryLocation.trim(), 120);
  }
  if (Array.isArray(client.propertyTypes)) {
    payload.propertyTypes = clampStringArray(client.propertyTypes, 15);
  }
  if (typeof client.bedsMin === 'number' && Number.isFinite(client.bedsMin)) {
    payload.bedsMin = client.bedsMin;
  }
  if (typeof client.bathsMin === 'number' && Number.isFinite(client.bathsMin)) {
    payload.bathsMin = client.bathsMin;
  }
  if (typeof client.minSqft === 'number' && Number.isFinite(client.minSqft)) {
    payload.minSqft = client.minSqft;
  }
  if (typeof client.stories === 'string' && client.stories.trim()) {
    payload.stories = clampString(client.stories.trim(), 60);
  }
  if (typeof client.garageSpaces === 'number' && Number.isFinite(client.garageSpaces)) {
    payload.garageSpaces = client.garageSpaces;
  }
  if (Array.isArray(client.mustHaves)) {
    payload.mustHaves = clampStringArray(client.mustHaves, 30);
  }
  if (typeof client.timeframe === 'string' && client.timeframe.trim()) {
    payload.timeframe = clampString(client.timeframe.trim(), 120);
  }
  if (
    typeof client.preApprovalAmount === 'number' &&
    Number.isFinite(client.preApprovalAmount)
  ) {
    payload.preApprovalAmount = client.preApprovalAmount;
  }
  if (typeof client.lenderName === 'string' && client.lenderName.trim()) {
    payload.lenderName = clampString(client.lenderName.trim(), 160);
  }
  if (typeof client.nextFollowUpNote === 'string') {
    payload.nextFollowUpNote = clampString(client.nextFollowUpNote, 1000);
  }
  if (client.propertyOfInterest && typeof client.propertyOfInterest === 'object') {
    payload.propertyOfInterest = stripUndefined(client.propertyOfInterest);
  }
  if (client.sellerProperty && typeof client.sellerProperty === 'object') {
    const cleanSeller = sanitizeSellerProperty(client.sellerProperty);
    if (cleanSeller) {
      payload.sellerProperty = stripUndefined(cleanSeller);
    }
  }
  if (Array.isArray(client.sentProperties)) {
    payload.sentProperties = stripUndefined(sanitizeSentProperties(client.sentProperties));
  }
  if (client.underContractDetails && typeof client.underContractDetails === 'object') {
    payload.underContractDetails = stripUndefined(client.underContractDetails);
  }
  if (typeof client.avatarUrl === 'string' && client.avatarUrl.trim()) {
    payload.avatarUrl = clampString(client.avatarUrl.trim(), 1000);
  }
  if (client.isUnread !== undefined) {
    payload.isUnread = Boolean(client.isUnread);
  }

  return payload;
}

export function fromFirestoreClient(data: Record<string, unknown>): Client {
  const firstName = typeof data.firstName === 'string' ? data.firstName : 'Client';
  const lastName = typeof data.lastName === 'string' ? data.lastName : '';
  const createdAtVal = data.createdAt;
  const createdAtIso =
    createdAtVal instanceof Timestamp
      ? createdAtVal.toDate().toISOString()
      : typeof createdAtVal === 'string'
      ? createdAtVal
      : new Date().toISOString();

  const client: Client = {
    id: String(data.id || ''),
    firstName,
    lastName,
    phone: typeof data.phone === 'string' ? data.phone : '',
    email: typeof data.email === 'string' ? data.email : '',
    hasSecondaryContact:
      typeof data.hasSecondaryContact === 'boolean' ? data.hasSecondaryContact : undefined,
    secondaryContact:
      data.secondaryContact && typeof data.secondaryContact === 'object'
        ? (data.secondaryContact as Client['secondaryContact'])
        : undefined,
    name: typeof data.name === 'string' ? data.name : `${firstName} ${lastName}`.trim(),
    type: VALID_TYPES.includes(data.type as ClientType) ? (data.type as ClientType) : 'buyer',
    stage: VALID_STAGES.includes(data.stage as ClientStage)
      ? (data.stage as ClientStage)
      : 'new_lead',
    priority: VALID_PRIORITIES.includes(data.priority as Priority)
      ? (data.priority as Priority)
      : 'warm',
    expectedEscrowTimeline: isValidExpectedEscrowTimeline(data.expectedEscrowTimeline)
      ? (data.expectedEscrowTimeline as ExpectedEscrowTimeline)
      : undefined,
    source: normalizeLeadSource(typeof data.source === 'string' ? data.source : undefined),
    targetPriceMin: typeof data.targetPriceMin === 'number' ? data.targetPriceMin : 0,
    targetPriceMax: typeof data.targetPriceMax === 'number' ? data.targetPriceMax : 0,
    locations: Array.isArray(data.locations)
      ? data.locations.filter((l): l is string => typeof l === 'string')
      : [],
    primaryLocation:
      typeof data.primaryLocation === 'string' ? data.primaryLocation : undefined,
    propertyTypes: Array.isArray(data.propertyTypes)
      ? data.propertyTypes.filter((p): p is string => typeof p === 'string')
      : ['Single Family'],
    bedsMin: typeof data.bedsMin === 'number' ? data.bedsMin : undefined,
    bathsMin: typeof data.bathsMin === 'number' ? data.bathsMin : undefined,
    minSqft: typeof data.minSqft === 'number' && data.minSqft > 0 ? data.minSqft : 500,
    stories: typeof data.stories === 'string' ? data.stories : undefined,
    garageSpaces: typeof data.garageSpaces === 'number' ? data.garageSpaces : undefined,
    mustHaves: Array.isArray(data.mustHaves)
      ? data.mustHaves.filter((m): m is string => typeof m === 'string')
      : undefined,
    timeframe: typeof data.timeframe === 'string' ? data.timeframe : undefined,
    preApprovalAmount:
      typeof data.preApprovalAmount === 'number' ? data.preApprovalAmount : undefined,
    criteriaNotes: typeof data.criteriaNotes === 'string' ? data.criteriaNotes : '',
    preApproved: Boolean(data.preApproved),
    lenderName: typeof data.lenderName === 'string' ? data.lenderName : undefined,
    lastContactedAt:
      typeof data.lastContactedAt === 'string' ? data.lastContactedAt : createdAtIso,
    nextFollowUpDate:
      typeof data.nextFollowUpDate === 'string'
        ? data.nextFollowUpDate
        : new Date().toISOString().split('T')[0],
    nextFollowUpNote:
      typeof data.nextFollowUpNote === 'string' ? data.nextFollowUpNote : undefined,
    propertyOfInterest:
      data.propertyOfInterest && typeof data.propertyOfInterest === 'object'
        ? (data.propertyOfInterest as Client['propertyOfInterest'])
        : undefined,
    sellerProperty:
      data.sellerProperty && typeof data.sellerProperty === 'object'
        ? sanitizeSellerProperty(data.sellerProperty)
        : undefined,
    sentProperties: Array.isArray(data.sentProperties)
      ? sanitizeSentProperties(data.sentProperties)
      : undefined,
    underContractDetails:
      data.underContractDetails && typeof data.underContractDetails === 'object'
        ? (data.underContractDetails as Client['underContractDetails'])
        : undefined,
    activity: Array.isArray(data.activity) ? (data.activity as Client['activity']) : [],
    avatarUrl: typeof data.avatarUrl === 'string' ? data.avatarUrl : undefined,
    tags: Array.isArray(data.tags)
      ? data.tags.filter((t): t is string => typeof t === 'string')
      : [],
    isUnread: typeof data.isUnread === 'boolean' ? data.isUnread : false,
    createdAt: createdAtIso,
  };

  client.name = formatClientDisplayName(client);
  return client;
}

export async function ensureUserProfile(user: GoogleSessionUser): Promise<void> {
  if (!db) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    const baseData: Record<string, unknown> = {
      uid: sanitizeId(user.uid),
      email: clampString(user.email || '', 254),
      displayName: clampString(user.displayName || user.email?.split('@')[0] || 'Agent', 120),
      updatedAt: serverTimestamp(),
    };
    if (user.photoURL) {
      baseData.photoURL = clampString(user.photoURL, 1000);
    }

    if (!snap.exists()) {
      await setDoc(ref, {
        ...baseData,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, baseData);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeToUserClients(
  userId: string,
  onData: (clients: Client[]) => void
): () => void {
  if (!db) return () => {};

  const q = query(collection(db, 'clients'), where('ownerId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const loaded = snapshot.docs.map((docSnap) =>
        fromFirestoreClient({ ...docSnap.data(), id: docSnap.id })
      );
      loaded.sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      onData(loaded);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'clients');
    }
  );
}

const SELLER_PROPERTY_OPTIONAL_KEYS = [
  'state',
  'zipCode',
  'lotSize',
  'yearBuilt',
  'stories',
  'garageSpaces',
  'condition',
  'upgradesAndFeatures',
  'reasonForSelling',
  'desiredTimeline',
  'competitivePrice',
  'marketPrice',
  'aspirationalPrice',
  'cmaSummary',
  'cmaTalkingPoints',
  'cmaComps',
] as const;

export function subscribeToUserSellerProperties(
  userId: string,
  onData: (sellerPropertiesByClientId: Record<string, SellerPropertyInfo>) => void,
  onError?: (error: Error) => void
): () => void {
  if (!db) return () => {};

  const q = query(collection(db, 'sellerProperties'), where('ownerId', '==', userId));
  return onSnapshot(
    q,
    (snapshot) => {
      const map: Record<string, SellerPropertyInfo> = {};
      snapshot.docs.forEach((docSnap) => {
        const data = docSnap.data() as Record<string, unknown>;
        const targetClientId =
          typeof data.clientId === 'string' && data.clientId.trim()
            ? data.clientId.trim()
            : docSnap.id;
        const sanitized = sanitizeSellerProperty(data);
        if (sanitized) {
          map[targetClientId] = sanitized;
        }
      });
      onData(map);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, 'sellerProperties');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export const recreatingClientIds = new Set<string>();

const CLIENT_ALLOWED_KEYS = new Set([
  'id',
  'ownerId',
  'firstName',
  'lastName',
  'name',
  'phone',
  'email',
  'hasSecondaryContact',
  'secondaryContact',
  'type',
  'stage',
  'priority',
  'expectedEscrowTimeline',
  'source',
  'targetPriceMin',
  'targetPriceMax',
  'locations',
  'primaryLocation',
  'propertyTypes',
  'bedsMin',
  'bathsMin',
  'minSqft',
  'stories',
  'garageSpaces',
  'mustHaves',
  'timeframe',
  'preApprovalAmount',
  'criteriaNotes',
  'preApproved',
  'lenderName',
  'lastContactedAt',
  'nextFollowUpDate',
  'nextFollowUpNote',
  'propertyOfInterest',
  'sellerProperty',
  'sentProperties',
  'underContractDetails',
  'activity',
  'avatarUrl',
  'tags',
  'isUnread',
  'createdAt',
  'updatedAt',
]);

const SELLER_PROPERTY_ALLOWED_KEYS = new Set([
  'clientId',
  'ownerId',
  'address',
  'city',
  'state',
  'zipCode',
  'propertyType',
  'beds',
  'baths',
  'sqft',
  'lotSize',
  'yearBuilt',
  'stories',
  'garageSpaces',
  'condition',
  'upgradesAndFeatures',
  'reasonForSelling',
  'desiredTimeline',
  'competitivePrice',
  'marketPrice',
  'aspirationalPrice',
  'cmaSummary',
  'cmaTalkingPoints',
  'cmaComps',
  'createdAt',
  'updatedAt',
]);

function hasLegacyIdentityOrTimestampMismatch(
  data: Record<string, unknown>,
  expectedIdKey: 'id' | 'clientId',
  expectedIdValue: string
): boolean {
  if (data[expectedIdKey] !== expectedIdValue) return true;
  if (!(data.createdAt instanceof Timestamp)) return true;
  return false;
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const VALID_LEAD_SOURCES = new Set(['Tiktok', 'IG', 'Self', 'Zillow', 'Facebook', 'Other']);

export function diagnoseClientRuleViolations(
  docData: Record<string, unknown>,
  clientId: string,
  userId: string
): string[] {
  const issues: string[] = [];
  if (!VALID_ID_REGEX.test(clientId) || clientId.length < 1 || clientId.length > 128) {
    issues.push('docId:invalid');
  }
  const required = [
    'id', 'ownerId', 'firstName', 'lastName', 'name', 'phone', 'email',
    'type', 'stage', 'priority', 'source', 'targetPriceMin', 'targetPriceMax',
    'locations', 'criteriaNotes', 'preApproved', 'lastContactedAt',
    'nextFollowUpDate', 'activity', 'tags',
  ];
  for (const k of required) {
    if (!(k in docData)) issues.push(`missing:${k}`);
  }
  for (const k of Object.keys(docData)) {
    if (!CLIENT_ALLOWED_KEYS.has(k)) issues.push(`unexpectedKey:${k}`);
  }
  if (docData.id !== clientId) issues.push('id:mismatch');
  if (docData.ownerId !== userId) issues.push('ownerId:mismatch');
  const checkStr = (field: string, minBytes: number, maxBytes: number, optional = false) => {
    if (!(field in docData)) {
      if (!optional) issues.push(`${field}:missing`);
      return;
    }
    const v = docData[field];
    if (typeof v !== 'string') {
      issues.push(`${field}:notString`);
      return;
    }
    const bytes = utf8ByteLength(v);
    if (bytes < minBytes || bytes > maxBytes) {
      issues.push(`${field}:bytes=${bytes} (limit ${minBytes}..${maxBytes})`);
    }
  };
  checkStr('firstName', 1, 100);
  checkStr('lastName', 0, 100);
  checkStr('name', 1, 240);
  checkStr('phone', 0, 40);
  checkStr('email', 0, 254);
  checkStr('criteriaNotes', 0, 5000);
  checkStr('lastContactedAt', 0, 64);
  checkStr('nextFollowUpDate', 0, 32);
  checkStr('primaryLocation', 0, 120, true);
  checkStr('stories', 0, 60, true);
  checkStr('timeframe', 0, 120, true);
  checkStr('lenderName', 0, 160, true);
  checkStr('nextFollowUpNote', 0, 1000, true);
  checkStr('avatarUrl', 0, 1000, true);

  if (typeof docData.type !== 'string' || !VALID_TYPES.includes(docData.type as ClientType)) {
    issues.push('type:invalid');
  }
  if (typeof docData.stage !== 'string' || !VALID_STAGES.includes(docData.stage as ClientStage)) {
    issues.push('stage:invalid');
  }
  if (typeof docData.priority !== 'string' || !VALID_PRIORITIES.includes(docData.priority as Priority)) {
    issues.push('priority:invalid');
  }
  if (
    'expectedEscrowTimeline' in docData &&
    !isValidExpectedEscrowTimeline(docData.expectedEscrowTimeline)
  ) {
    issues.push('expectedEscrowTimeline:invalid');
  }
  if (typeof docData.source !== 'string' || !VALID_LEAD_SOURCES.has(docData.source)) {
    issues.push('source:invalid');
  }
  if (typeof docData.targetPriceMin !== 'number' || !Number.isFinite(docData.targetPriceMin)) {
    issues.push('targetPriceMin:invalid');
  }
  if (typeof docData.targetPriceMax !== 'number' || !Number.isFinite(docData.targetPriceMax)) {
    issues.push('targetPriceMax:invalid');
  }
  if (typeof docData.preApproved !== 'boolean') {
    issues.push('preApproved:notBool');
  }
  if (
    'sellerProperty' in docData &&
    (typeof docData.sellerProperty !== 'object' ||
      docData.sellerProperty === null ||
      Array.isArray(docData.sellerProperty) ||
      Object.keys(docData.sellerProperty as Record<string, unknown>).length > 25)
  ) {
    issues.push('sellerProperty:invalidShape');
  }
  if (
    'sentProperties' in docData &&
    (!Array.isArray(docData.sentProperties) || docData.sentProperties.length > 200)
  ) {
    issues.push('sentProperties:invalid');
  }
  if (!Array.isArray(docData.activity) || docData.activity.length > 500) {
    issues.push('activity:invalid');
  }
  return issues;
}

export function diagnoseSellerPropertyRuleViolations(
  docData: Record<string, unknown>,
  clientId: string,
  userId: string
): string[] {
  const issues: string[] = [];
  if (!VALID_ID_REGEX.test(clientId) || clientId.length < 1 || clientId.length > 128) {
    issues.push('docId:invalid');
  }
  const required = ['clientId', 'ownerId', 'address', 'city', 'propertyType', 'beds', 'baths', 'sqft'];
  for (const k of required) {
    if (!(k in docData)) issues.push(`missing:${k}`);
  }
  for (const k of Object.keys(docData)) {
    if (!SELLER_PROPERTY_ALLOWED_KEYS.has(k)) issues.push(`unexpectedKey:${k}`);
  }
  if (docData.clientId !== clientId) issues.push('clientId:mismatch');
  if (docData.ownerId !== userId) issues.push('ownerId:mismatch');
  const checkStr = (field: string, maxBytes: number, optional = false) => {
    if (!(field in docData)) {
      if (!optional) issues.push(`${field}:missing`);
      return;
    }
    const v = docData[field];
    if (typeof v !== 'string') {
      issues.push(`${field}:notString`);
      return;
    }
    const bytes = utf8ByteLength(v);
    if (bytes > maxBytes) issues.push(`${field}:bytes=${bytes} (limit ${maxBytes})`);
  };
  checkStr('address', 240);
  checkStr('city', 120);
  checkStr('state', 40, true);
  checkStr('zipCode', 20, true);
  checkStr('propertyType', 60);
  checkStr('lotSize', 80, true);
  checkStr('stories', 60, true);
  checkStr('garageSpaces', 40, true);
  checkStr('condition', 80, true);
  checkStr('upgradesAndFeatures', 3000, true);
  checkStr('reasonForSelling', 1500, true);
  checkStr('desiredTimeline', 120, true);
  checkStr('cmaSummary', 6000, true);
  return issues;
}

export function getSellerPropertyBackupPrefix(userId: string): string {
  return `closer_crm_seller_prop_backup_${userId}_`;
}

export async function saveSellerPropertyInFirestore(
  clientId: string,
  sellerProperty: SellerPropertyInfo,
  userId: string
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(clientId);
  const path = `sellerProperties/${safeId}`;
  const cleanSeller = sanitizeSellerProperty(sellerProperty);
  if (!cleanSeller) return;

  const ref = doc(db, 'sellerProperties', safeId);
  const spBackupKey = `${getSellerPropertyBackupPrefix(userId)}${safeId}`;
  const createSellerPayload = {
    clientId: safeId,
    ownerId: userId,
    ...stripUndefined(cleanSeller),
  };
  const createSellerDoc = async () => {
    await setDoc(ref, {
      ...createSellerPayload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    try {
      localStorage.removeItem(spBackupKey);
    } catch {
      // Ignore storage errors
    }
  };

  let existingSnapData: Record<string, unknown> | null = null;
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await createSellerDoc();
      return;
    }

    existingSnapData = snap.data() as Record<string, unknown>;
    if (
      existingSnapData.ownerId === userId &&
      hasLegacyIdentityOrTimestampMismatch(existingSnapData, 'clientId', safeId)
    ) {
      try {
        localStorage.setItem(spBackupKey, JSON.stringify(cleanSeller));
      } catch {
        // Ignore storage errors
      }
      await deleteDoc(ref);
      await createSellerDoc();
      return;
    }

    const updatePayload: Record<string, unknown> = {
      ...stripUndefined(cleanSeller),
      updatedAt: serverTimestamp(),
    };

    for (const key of SELLER_PROPERTY_OPTIONAL_KEYS) {
      if (cleanSeller[key] === undefined && existingSnapData && key in existingSnapData) {
        updatePayload[key] = deleteField();
      }
    }
    if (existingSnapData) {
      for (const existingKey of Object.keys(existingSnapData)) {
        if (!SELLER_PROPERTY_ALLOWED_KEYS.has(existingKey)) {
          updatePayload[existingKey] = deleteField();
        }
      }
    }

    await updateDoc(ref, updatePayload);
    try {
      localStorage.removeItem(spBackupKey);
    } catch {
      // Ignore storage errors
    }
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    const msg = error instanceof Error ? error.message : String(error);
    const isPermDenied =
      code === 'permission-denied' || msg.includes('Missing or insufficient permissions');

    if (isPermDenied) {
      const ruleIssues = diagnoseSellerPropertyRuleViolations(createSellerPayload, safeId, userId);
      if (ruleIssues.length > 0) {
        console.error('Firestore sellerProperty rule diagnostic:', { path, ruleIssues });
      }
    }

    if (existingSnapData?.ownerId === userId && isPermDenied) {
      try {
        try {
          localStorage.setItem(spBackupKey, JSON.stringify(cleanSeller));
        } catch {
          // Ignore storage errors
        }
        await deleteDoc(ref);
        await createSellerDoc();
        return;
      } catch (recreateErr) {
        handleFirestoreError(recreateErr, OperationType.WRITE, path);
      }
    }
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function checkClientDocStatus(
  clientId: string
): Promise<'missing' | 'owned' | 'foreign'> {
  if (!db) return 'missing';
  const safeId = sanitizeId(clientId);
  try {
    const snap = await getDoc(doc(db, 'clients', safeId));
    return snap.exists() ? 'owned' : 'missing';
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: string }).code)
        : '';
    const msg = err instanceof Error ? err.message : String(err);
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      return 'foreign';
    }
    return 'missing';
  }
}

export async function createClientInFirestore(
  client: Client,
  userId: string
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(client.id);
  const path = `clients/${safeId}`;
  const mutableFields = buildMutableClientFields({ ...client, id: safeId }, userId);
  const payload = {
    ...mutableFields,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'clients', safeId), payload);
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    const msg = error instanceof Error ? error.message : String(error);
    if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
      const ruleIssues = diagnoseClientRuleViolations(mutableFields, safeId, userId);
      if (ruleIssues.length > 0) {
        console.error('Firestore client create rule diagnostic:', { path, ruleIssues });
      }
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  if (client.sellerProperty) {
    await saveSellerPropertyInFirestore(safeId, client.sellerProperty, userId);
  }
}

export function getRecreateBackupPrefix(userId: string): string {
  return `closer_crm_recreate_backup_${userId}_`;
}

export async function listUserSellerPdfClientIds(userId: string): Promise<string[]> {
  if (!db || !userId) return [];
  try {
    const q = query(collection(db, 'sellerPdfDocs'), where('ownerId', '==', userId));
    const snap = await getDocs(q);
    const ids = new Set<string>();
    snap.docs.forEach((d) => {
      const data = d.data() as Record<string, unknown>;
      if (typeof data.clientId === 'string' && data.clientId.trim()) {
        ids.add(data.clientId.trim());
      }
    });
    return Array.from(ids);
  } catch {
    return [];
  }
}

const CLIENT_OPTIONAL_KEYS = [
  'hasSecondaryContact',
  'secondaryContact',
  'expectedEscrowTimeline',
  'primaryLocation',
  'propertyTypes',
  'bedsMin',
  'bathsMin',
  'minSqft',
  'stories',
  'garageSpaces',
  'mustHaves',
  'timeframe',
  'preApprovalAmount',
  'lenderName',
  'nextFollowUpNote',
  'propertyOfInterest',
  'sellerProperty',
  'sentProperties',
  'underContractDetails',
  'avatarUrl',
  'isUnread',
] as const;

type ClientOptionalKey = (typeof CLIENT_OPTIONAL_KEYS)[number];

function isValidExistingOptionalClientValue(key: ClientOptionalKey, val: unknown): boolean {
  if (val === null || val === undefined) return false;
  switch (key) {
    case 'expectedEscrowTimeline':
      return isValidExpectedEscrowTimeline(val);
    case 'hasSecondaryContact':
    case 'isUnread':
      return typeof val === 'boolean';
    case 'bedsMin':
    case 'bathsMin':
    case 'minSqft':
    case 'garageSpaces':
    case 'preApprovalAmount':
      return typeof val === 'number' && Number.isFinite(val);
    case 'primaryLocation':
    case 'timeframe':
      return typeof val === 'string' && utf8ByteLength(val) <= 120;
    case 'stories':
      return typeof val === 'string' && utf8ByteLength(val) <= 60;
    case 'lenderName':
      return typeof val === 'string' && utf8ByteLength(val) <= 160;
    case 'nextFollowUpNote':
    case 'avatarUrl':
      return typeof val === 'string' && utf8ByteLength(val) <= 1000;
    case 'propertyTypes':
      return (
        Array.isArray(val) &&
        val.length <= 15 &&
        val.every((item) => typeof item === 'string' && utf8ByteLength(item) <= 160)
      );
    case 'mustHaves':
      return (
        Array.isArray(val) &&
        val.length <= 30 &&
        val.every((item) => typeof item === 'string' && utf8ByteLength(item) <= 160)
      );
    case 'sentProperties':
      return (
        Array.isArray(val) &&
        val.length <= 200 &&
        val.every((item) => typeof item === 'object' && item !== null && !Array.isArray(item))
      );
    case 'sellerProperty':
      return (
        typeof val === 'object' &&
        !Array.isArray(val) &&
        Object.keys(val as Record<string, unknown>).length <= 25
      );
    case 'secondaryContact':
    case 'propertyOfInterest':
    case 'underContractDetails':
      return typeof val === 'object' && !Array.isArray(val);
    default:
      return true;
  }
}

export async function updateClientInFirestore(
  client: Client,
  userId: string,
  onMigratedId?: (newClientId: string) => void
): Promise<{ migratedClientId?: string }> {
  if (!db) return {};
  const firestore = db;
  const safeId = sanitizeId(client.id);
  const path = `clients/${safeId}`;
  const ref = doc(firestore, 'clients', safeId);
  const fields = buildMutableClientFields({ ...client, id: safeId }, userId);
  // Exclude immutable identity keys on update
  delete fields.id;
  delete fields.ownerId;

  const backupKey = `${getRecreateBackupPrefix(userId)}${safeId}`;

  // Safe create-first migration: NEVER delete the existing client doc before a verified
  // replacement document has been successfully created in Firestore.
  const migrateOrRefreshClientDoc = async (): Promise<{ migratedClientId?: string }> => {
    try {
      localStorage.setItem(backupKey, JSON.stringify({ ...client, id: safeId }));
    } catch {
      // Ignore storage errors
    }

    const freshId = sanitizeId(
      `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    );

    // 1. Write the full record under a fresh ID FIRST. If this fails, the original
    // document at `clients/${safeId}` remains 100% intact and untouched.
    await createClientInFirestore({ ...client, id: freshId }, userId);

    // 2. Check if uploaded cloud PDFs depend on `safeId`
    const pdfClientIds = await listUserSellerPdfClientIds(userId);
    const hasPinnedPdfs = pdfClientIds.includes(safeId);

    if (!hasPinnedPdfs) {
      // Notify UI state before removing old doc so selectedClient never flashes null
      onMigratedId?.(freshId);
      try {
        await deleteDoc(ref);
      } catch {
        // Non-fatal if old legacy doc couldn't be removed
      }
      try {
        const oldSpRef = doc(firestore, 'sellerProperties', safeId);
        const oldSpSnap = await getDoc(oldSpRef);
        if (oldSpSnap.exists()) {
          await deleteDoc(oldSpRef);
        }
      } catch {
        // Ignore cleanup errors
      }
      try {
        localStorage.removeItem(backupKey);
      } catch {
        // Ignore storage errors
      }
      return { migratedClientId: freshId };
    }

    // 3. Pinned PDFs exist for `safeId`: now that `createClientInFirestore` has been
    // proven to succeed against live rules, refresh `safeId` in place and clean up `freshId`.
    recreatingClientIds.add(safeId);
    try {
      await deleteDoc(ref);
      await setDoc(ref, {
        ...buildMutableClientFields({ ...client, id: safeId }, userId),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      try {
        await deleteDoc(doc(firestore, 'clients', freshId));
      } catch {
        // Ignore cleanup errors
      }
      try {
        const tempSpRef = doc(firestore, 'sellerProperties', freshId);
        const tempSpSnap = await getDoc(tempSpRef);
        if (tempSpSnap.exists()) {
          await deleteDoc(tempSpRef);
        }
      } catch {
        // Ignore cleanup errors
      }
      try {
        localStorage.removeItem(backupKey);
      } catch {
        // Ignore storage errors
      }
      return {};
    } catch {
      // Keeping `freshId` ensures zero data loss even if re-writing `safeId` failed
      onMigratedId?.(freshId);
      try {
        localStorage.removeItem(backupKey);
      } catch {
        // Ignore storage errors
      }
      return { migratedClientId: freshId };
    } finally {
      recreatingClientIds.delete(safeId);
    }
  };

  let existingSnapData: Record<string, unknown> | null = null;
  let readAttempted = false;
  try {
    const snap = await getDoc(ref);
    readAttempted = true;
    if (!snap.exists()) {
      await createClientInFirestore({ ...client, id: safeId }, userId);
      return {};
    }

    existingSnapData = snap.data() as Record<string, unknown>;
    if (
      existingSnapData.ownerId === userId &&
      hasLegacyIdentityOrTimestampMismatch(existingSnapData, 'id', safeId)
    ) {
      return await migrateOrRefreshClientDoc();
    }

    const updatePayload: Record<string, unknown> = {
      ...fields,
      updatedAt: serverTimestamp(),
    };
    for (const optKey of CLIENT_OPTIONAL_KEYS) {
      if (
        fields[optKey] === undefined &&
        existingSnapData &&
        optKey in existingSnapData &&
        (optKey === 'expectedEscrowTimeline' ||
          !isValidExistingOptionalClientValue(optKey, existingSnapData[optKey]))
      ) {
        updatePayload[optKey] = deleteField();
      }
    }
    if (existingSnapData) {
      for (const existingKey of Object.keys(existingSnapData)) {
        if (!CLIENT_ALLOWED_KEYS.has(existingKey)) {
          updatePayload[existingKey] = deleteField();
        }
      }
    }

    await updateDoc(ref, updatePayload);
    return {};
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: string }).code)
        : '';
    const msg = error instanceof Error ? error.message : String(error);
    const isPermDenied =
      code === 'permission-denied' || msg.includes('Missing or insufficient permissions');

    if (isPermDenied) {
      const ruleIssues = diagnoseClientRuleViolations(
        { id: safeId, ownerId: userId, ...fields },
        safeId,
        userId
      );
      if (ruleIssues.length > 0) {
        console.error('Firestore client update rule diagnostic:', { path, ruleIssues });
      }
    }

    if (code === 'not-found' || msg.includes('No document to update')) {
      await createClientInFirestore({ ...client, id: safeId }, userId);
      return {};
    }

    // If getDoc itself failed with permission-denied, the remote doc ID belongs to a
    // legacy/unowned or other-user record; preserve user's data under a fresh owner-scoped ID.
    if (!readAttempted && isPermDenied) {
      const freshId = sanitizeId(
        `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      await createClientInFirestore({ ...client, id: freshId }, userId);
      onMigratedId?.(freshId);
      return { migratedClientId: freshId };
    }

    if (existingSnapData?.ownerId === userId && isPermDenied) {
      try {
        return await migrateOrRefreshClientDoc();
      } catch (migrateErr) {
        handleFirestoreError(migrateErr, OperationType.UPDATE, path);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClientInFirestore(clientId: string): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(clientId);
  const path = `clients/${safeId}`;
  try {
    const clientRef = doc(db, 'clients', safeId);
    const clientSnap = await getDoc(clientRef);
    if (clientSnap.exists()) {
      await deleteDoc(clientRef);
    }
    const spRef = doc(db, 'sellerProperties', safeId);
    const spSnap = await getDoc(spRef);
    if (spSnap.exists()) {
      await deleteDoc(spRef);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearUserClientsInFirestore(clientIds: string[]): Promise<void> {
  if (!db || clientIds.length === 0) return;
  try {
    for (let i = 0; i < clientIds.length; i += 200) {
      const batch = writeBatch(db);
      const chunk = clientIds.slice(i, i + 200);
      let ops = 0;
      for (const id of chunk) {
        const safeId = sanitizeId(id);
        const clientRef = doc(db, 'clients', safeId);
        const clientSnap = await getDoc(clientRef);
        if (clientSnap.exists()) {
          batch.delete(clientRef);
          ops += 1;
        }
        const spRef = doc(db, 'sellerProperties', safeId);
        const spSnap = await getDoc(spRef);
        if (spSnap.exists()) {
          batch.delete(spRef);
          ops += 1;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'clients');
  }
}

export async function batchImportClientsInFirestore(
  clientsToImport: Client[],
  userId: string
): Promise<void> {
  if (!db || clientsToImport.length === 0) return;
  try {
    for (const client of clientsToImport) {
      let targetId = sanitizeId(
        client.id || `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      const ref = doc(db, 'clients', targetId);

      try {
        const snap = await getDoc(ref);
        if (snap.exists()) {
          const existingData = snap.data() as Record<string, unknown>;
          if (existingData.ownerId === userId) {
            await updateClientInFirestore({ ...client, id: targetId }, userId);
            continue;
          }
          targetId = sanitizeId(
            `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          );
        }
      } catch (readErr) {
        const code =
          typeof readErr === 'object' && readErr !== null && 'code' in readErr
            ? String((readErr as { code?: string }).code)
            : '';
        const msg = readErr instanceof Error ? readErr.message : String(readErr);
        if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
          targetId = sanitizeId(
            `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          );
        } else {
          throw readErr;
        }
      }

      await createClientInFirestore({ ...client, id: targetId }, userId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clients');
  }
}
