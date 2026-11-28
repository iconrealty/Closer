import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, auth, GoogleSessionUser } from './firebaseAuth';
import { handleFirestoreError, OperationType } from './firestoreError';
import {
  Client,
  ClientStage,
  ClientType,
  LEAD_SOURCE_OPTIONS,
  Priority,
  SellerCmaComp,
  SellerPropertyInfo,
  formatClientDisplayName,
  normalizeLeadSource,
} from '../types/crm';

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

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

function clampStringArray(val: unknown, maxItems: number, maxItemLen = 160): string[] {
  if (!Array.isArray(val)) return [];
  return val
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => item.trim().slice(0, maxItemLen));
}

function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value
      .filter((item) => item !== undefined && !(typeof item === 'number' && !Number.isFinite(item)))
      .map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === undefined) continue;
      if (typeof v === 'number' && !Number.isFinite(v)) continue;
      out[k] = stripUndefined(v);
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

export function buildMutableClientFields(client: Client, userId: string): Record<string, unknown> {
  const safeId = sanitizeId(client.id);
  const firstName = clampString(client.firstName, 100).trim() || 'Client';
  const lastName = clampString(client.lastName, 100).trim();
  const formattedName =
    clampString(
      formatClientDisplayName({
        firstName,
        lastName,
        hasSecondaryContact: client.hasSecondaryContact,
        secondaryContact: client.secondaryContact,
        name: client.name,
      }),
      240,
      firstName
    ).trim() || firstName;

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
            .filter((item) => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
            .slice(0, 500)
        )
      : [],
    tags: clampStringArray(client.tags, 30),
  };

  if (client.hasSecondaryContact !== undefined) {
    payload.hasSecondaryContact = Boolean(client.hasSecondaryContact);
  }
  if (
    client.secondaryContact &&
    typeof client.secondaryContact === 'object' &&
    !Array.isArray(client.secondaryContact)
  ) {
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
  if (
    client.propertyOfInterest &&
    typeof client.propertyOfInterest === 'object' &&
    !Array.isArray(client.propertyOfInterest)
  ) {
    payload.propertyOfInterest = stripUndefined(client.propertyOfInterest);
  }
  if (
    client.sellerProperty &&
    typeof client.sellerProperty === 'object' &&
    !Array.isArray(client.sellerProperty)
  ) {
    const cleanSeller = sanitizeSellerProperty(client.sellerProperty);
    if (cleanSeller) {
      payload.sellerProperty = stripUndefined(cleanSeller);
    }
  }
  if (Array.isArray(client.sentProperties)) {
    payload.sentProperties = stripUndefined(
      client.sentProperties
        .filter((item) => Boolean(item && typeof item === 'object' && !Array.isArray(item)))
        .slice(0, 200)
    );
  }
  if (
    client.underContractDetails &&
    typeof client.underContractDetails === 'object' &&
    !Array.isArray(client.underContractDetails)
  ) {
    payload.underContractDetails = stripUndefined(client.underContractDetails);
  }
  if (typeof client.avatarUrl === 'string' && client.avatarUrl.trim()) {
    payload.avatarUrl = clampString(client.avatarUrl.trim(), 1000);
  }
  if (client.isUnread !== undefined) {
    payload.isUnread = Boolean(client.isUnread);
  }

  return stripUndefined(payload);
}

const VALID_ID_REGEX = /^[a-zA-Z0-9_\-]+$/;
const ALLOWED_CLIENT_KEYS = new Set([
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

const REQUIRED_CLIENT_KEYS = [
  'id',
  'ownerId',
  'firstName',
  'lastName',
  'name',
  'phone',
  'email',
  'type',
  'stage',
  'priority',
  'source',
  'targetPriceMin',
  'targetPriceMax',
  'locations',
  'criteriaNotes',
  'preApproved',
  'lastContactedAt',
  'nextFollowUpDate',
  'activity',
  'tags',
];

function isPlainMap(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function isBoundedStringListForRules(val: unknown, maxItems: number, maxItemLen = 160): boolean {
  if (!Array.isArray(val) || val.length > maxItems) return false;
  if (val.length === 0) return true;
  return typeof val[0] === 'string' && val[0].length <= maxItemLen;
}

function buildDiagnosticSummary(
  payload: Record<string, unknown>,
  clientId: string,
  userId: string,
  existingData?: Record<string, unknown>,
  extraErr?: unknown
): Record<string, unknown> {
  const sp = isPlainMap(payload.sellerProperty) ? payload.sellerProperty : null;
  const existingKeys = existingData ? Object.keys(existingData).sort() : null;
  const unexpectedExistingKeys = existingKeys
    ? existingKeys.filter((k) => !ALLOWED_CLIENT_KEYS.has(k))
    : null;
  return {
    clientId,
    idMatches: payload.id === clientId,
    ownerMatchesParam: payload.ownerId === userId,
    ownerMatchesAuthUid: payload.ownerId === auth?.currentUser?.uid,
    emailVerified: auth?.currentUser?.emailVerified ?? null,
    keyCount: Object.keys(payload).length,
    keys: Object.keys(payload).sort(),
    type: payload.type,
    stage: payload.stage,
    priority: payload.priority,
    source: payload.source,
    locationsLen: Array.isArray(payload.locations) ? payload.locations.length : typeof payload.locations,
    tagsLen: Array.isArray(payload.tags) ? payload.tags.length : typeof payload.tags,
    activityLen: Array.isArray(payload.activity) ? payload.activity.length : typeof payload.activity,
    sellerPropertyKeys: sp ? Object.keys(sp).sort() : null,
    existingKeys,
    unexpectedExistingKeys,
    existingIdMatches: existingData ? existingData.id === clientId : null,
    existingOwnerMatches: existingData ? existingData.ownerId === userId : null,
    existingCreatedAtType: existingData
      ? existingData.createdAt instanceof Timestamp
        ? 'Timestamp'
        : typeof existingData.createdAt
      : null,
    priorError: extraErr instanceof Error ? extraErr.message : extraErr ? String(extraErr) : null,
  };
}

export function validateMutableClientForRules(
  payload: Record<string, unknown>,
  clientId: string,
  userId: string
): string | null {
  for (const reqKey of REQUIRED_CLIENT_KEYS) {
    if (!(reqKey in payload)) return `Missing required field: ${reqKey}`;
  }
  for (const key of Object.keys(payload)) {
    if (!ALLOWED_CLIENT_KEYS.has(key)) return `Unexpected field: ${key}`;
  }
  if (typeof payload.id !== 'string' || payload.id !== clientId || !VALID_ID_REGEX.test(payload.id)) {
    return 'Invalid client id format';
  }
  if (typeof payload.ownerId !== 'string' || payload.ownerId !== userId || !VALID_ID_REGEX.test(payload.ownerId)) {
    return 'Invalid ownerId';
  }
  if (typeof payload.firstName !== 'string' || payload.firstName.length < 1 || payload.firstName.length > 100) {
    return 'Invalid firstName';
  }
  if (typeof payload.lastName !== 'string' || payload.lastName.length > 100) {
    return 'Invalid lastName';
  }
  if (typeof payload.name !== 'string' || payload.name.length < 1 || payload.name.length > 240) {
    return 'Invalid display name';
  }
  if (typeof payload.phone !== 'string' || payload.phone.length > 40) {
    return 'Invalid phone';
  }
  if (typeof payload.email !== 'string' || payload.email.length > 254) {
    return 'Invalid email';
  }
  if (!VALID_TYPES.includes(payload.type as ClientType)) {
    return `Invalid type: ${String(payload.type)}`;
  }
  if (!VALID_STAGES.includes(payload.stage as ClientStage)) {
    return `Invalid stage: ${String(payload.stage)}`;
  }
  if (!VALID_PRIORITIES.includes(payload.priority as Priority)) {
    return `Invalid priority: ${String(payload.priority)}`;
  }
  if (!(LEAD_SOURCE_OPTIONS as readonly string[]).includes(String(payload.source))) {
    return `Invalid source: ${String(payload.source)}`;
  }
  if (typeof payload.targetPriceMin !== 'number' || !Number.isFinite(payload.targetPriceMin)) {
    return 'Invalid targetPriceMin';
  }
  if (typeof payload.targetPriceMax !== 'number' || !Number.isFinite(payload.targetPriceMax)) {
    return 'Invalid targetPriceMax';
  }
  if (!isBoundedStringListForRules(payload.locations, 20, 160)) {
    return 'Invalid locations list';
  }
  if (typeof payload.criteriaNotes !== 'string' || payload.criteriaNotes.length > 5000) {
    return 'Invalid criteriaNotes';
  }
  if (typeof payload.preApproved !== 'boolean') {
    return 'Invalid preApproved';
  }
  if (typeof payload.lastContactedAt !== 'string' || payload.lastContactedAt.length > 64) {
    return 'Invalid lastContactedAt';
  }
  if (typeof payload.nextFollowUpDate !== 'string' || payload.nextFollowUpDate.length > 32) {
    return 'Invalid nextFollowUpDate';
  }
  if (
    !Array.isArray(payload.activity) ||
    payload.activity.length > 500 ||
    (payload.activity.length > 0 && !isPlainMap(payload.activity[0]))
  ) {
    return 'Invalid activity list';
  }
  if (!isBoundedStringListForRules(payload.tags, 30, 160)) {
    return 'Invalid tags list';
  }
  if (payload.hasSecondaryContact !== undefined && typeof payload.hasSecondaryContact !== 'boolean') {
    return 'Invalid hasSecondaryContact';
  }
  if (payload.secondaryContact !== undefined && !isPlainMap(payload.secondaryContact)) {
    return 'Invalid secondaryContact';
  }
  if (payload.primaryLocation !== undefined && (typeof payload.primaryLocation !== 'string' || payload.primaryLocation.length > 120)) {
    return 'Invalid primaryLocation';
  }
  if (payload.propertyTypes !== undefined && !isBoundedStringListForRules(payload.propertyTypes, 15, 160)) {
    return 'Invalid propertyTypes';
  }
  if (payload.bedsMin !== undefined && (typeof payload.bedsMin !== 'number' || !Number.isFinite(payload.bedsMin))) {
    return 'Invalid bedsMin';
  }
  if (payload.bathsMin !== undefined && (typeof payload.bathsMin !== 'number' || !Number.isFinite(payload.bathsMin))) {
    return 'Invalid bathsMin';
  }
  if (payload.minSqft !== undefined && (typeof payload.minSqft !== 'number' || !Number.isFinite(payload.minSqft))) {
    return 'Invalid minSqft';
  }
  if (payload.stories !== undefined && (typeof payload.stories !== 'string' || payload.stories.length > 60)) {
    return 'Invalid stories';
  }
  if (payload.garageSpaces !== undefined && (typeof payload.garageSpaces !== 'number' || !Number.isFinite(payload.garageSpaces))) {
    return 'Invalid garageSpaces';
  }
  if (payload.mustHaves !== undefined && !isBoundedStringListForRules(payload.mustHaves, 30, 160)) {
    return 'Invalid mustHaves';
  }
  if (payload.timeframe !== undefined && (typeof payload.timeframe !== 'string' || payload.timeframe.length > 120)) {
    return 'Invalid timeframe';
  }
  if (payload.preApprovalAmount !== undefined && (typeof payload.preApprovalAmount !== 'number' || !Number.isFinite(payload.preApprovalAmount))) {
    return 'Invalid preApprovalAmount';
  }
  if (payload.lenderName !== undefined && (typeof payload.lenderName !== 'string' || payload.lenderName.length > 160)) {
    return 'Invalid lenderName';
  }
  if (payload.nextFollowUpNote !== undefined && (typeof payload.nextFollowUpNote !== 'string' || payload.nextFollowUpNote.length > 1000)) {
    return 'Invalid nextFollowUpNote';
  }
  if (payload.propertyOfInterest !== undefined && !isPlainMap(payload.propertyOfInterest)) {
    return 'Invalid propertyOfInterest';
  }
  if (
    payload.sentProperties !== undefined &&
    (!Array.isArray(payload.sentProperties) ||
      payload.sentProperties.length > 200 ||
      (payload.sentProperties.length > 0 && !isPlainMap(payload.sentProperties[0])))
  ) {
    return 'Invalid sentProperties';
  }
  if (payload.underContractDetails !== undefined && !isPlainMap(payload.underContractDetails)) {
    return 'Invalid underContractDetails';
  }
  if (payload.avatarUrl !== undefined && (typeof payload.avatarUrl !== 'string' || payload.avatarUrl.length > 1000)) {
    return 'Invalid avatarUrl';
  }
  if (payload.isUnread !== undefined && typeof payload.isUnread !== 'boolean') {
    return 'Invalid isUnread';
  }

  if (payload.sellerProperty !== undefined) {
    const sp = payload.sellerProperty;
    if (!isPlainMap(sp)) return 'Invalid sellerProperty object';
    const ALLOWED_SELLER_KEYS = new Set([
      'address', 'city', 'state', 'zipCode', 'propertyType', 'beds', 'baths',
      'sqft', 'lotSize', 'yearBuilt', 'stories', 'garageSpaces', 'condition',
      'upgradesAndFeatures', 'reasonForSelling', 'desiredTimeline',
      'competitivePrice', 'marketPrice', 'aspirationalPrice',
      'cmaSummary', 'cmaTalkingPoints', 'cmaComps',
    ]);
    for (const k of Object.keys(sp)) {
      if (!ALLOWED_SELLER_KEYS.has(k)) return `Unexpected sellerProperty field: ${k}`;
    }
    if (
      typeof sp.address !== 'string' || sp.address.length > 240 ||
      typeof sp.city !== 'string' || sp.city.length > 120 ||
      typeof sp.propertyType !== 'string' || sp.propertyType.length > 60 ||
      typeof sp.beds !== 'number' || !Number.isFinite(sp.beds) ||
      typeof sp.baths !== 'number' || !Number.isFinite(sp.baths) ||
      typeof sp.sqft !== 'number' || !Number.isFinite(sp.sqft)
    ) {
      return 'Invalid sellerProperty required fields';
    }
    if (sp.state !== undefined && (typeof sp.state !== 'string' || sp.state.length > 40)) return 'Invalid sellerProperty.state';
    if (sp.zipCode !== undefined && (typeof sp.zipCode !== 'string' || sp.zipCode.length > 20)) return 'Invalid sellerProperty.zipCode';
    if (sp.lotSize !== undefined && (typeof sp.lotSize !== 'string' || sp.lotSize.length > 80)) return 'Invalid sellerProperty.lotSize';
    if (sp.yearBuilt !== undefined && (typeof sp.yearBuilt !== 'number' || !Number.isFinite(sp.yearBuilt))) return 'Invalid sellerProperty.yearBuilt';
    if (sp.stories !== undefined && (typeof sp.stories !== 'string' || sp.stories.length > 60)) return 'Invalid sellerProperty.stories';
    if (sp.garageSpaces !== undefined && (typeof sp.garageSpaces !== 'string' || sp.garageSpaces.length > 40)) return 'Invalid sellerProperty.garageSpaces';
    if (sp.condition !== undefined && (typeof sp.condition !== 'string' || sp.condition.length > 80)) return 'Invalid sellerProperty.condition';
    if (sp.upgradesAndFeatures !== undefined && (typeof sp.upgradesAndFeatures !== 'string' || sp.upgradesAndFeatures.length > 3000)) return 'Invalid sellerProperty.upgradesAndFeatures';
    if (sp.reasonForSelling !== undefined && (typeof sp.reasonForSelling !== 'string' || sp.reasonForSelling.length > 1500)) return 'Invalid sellerProperty.reasonForSelling';
    if (sp.desiredTimeline !== undefined && (typeof sp.desiredTimeline !== 'string' || sp.desiredTimeline.length > 120)) return 'Invalid sellerProperty.desiredTimeline';
    if (sp.competitivePrice !== undefined && (typeof sp.competitivePrice !== 'number' || !Number.isFinite(sp.competitivePrice))) return 'Invalid sellerProperty.competitivePrice';
    if (sp.marketPrice !== undefined && (typeof sp.marketPrice !== 'number' || !Number.isFinite(sp.marketPrice))) return 'Invalid sellerProperty.marketPrice';
    if (sp.aspirationalPrice !== undefined && (typeof sp.aspirationalPrice !== 'number' || !Number.isFinite(sp.aspirationalPrice))) return 'Invalid sellerProperty.aspirationalPrice';
    if (sp.cmaSummary !== undefined && (typeof sp.cmaSummary !== 'string' || sp.cmaSummary.length > 6000)) return 'Invalid sellerProperty.cmaSummary';
    if (sp.cmaTalkingPoints !== undefined && !isBoundedStringListForRules(sp.cmaTalkingPoints, 12, 400)) return 'Invalid sellerProperty.cmaTalkingPoints';
    if (
      sp.cmaComps !== undefined &&
      (!Array.isArray(sp.cmaComps) || sp.cmaComps.length > 25 || (sp.cmaComps.length > 0 && !isPlainMap(sp.cmaComps[0])))
    ) {
      return 'Invalid sellerProperty.cmaComps';
    }
  }
  return null;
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
      ? (data.sentProperties as Client['sentProperties'])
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

export async function createClientInFirestore(
  client: Client,
  userId: string
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(client.id);
  const path = `clients/${safeId}`;
  const mutable = buildMutableClientFields({ ...client, id: safeId }, userId);
  const validationError = validateMutableClientForRules(mutable, safeId, userId);
  if (validationError) {
    handleFirestoreError(new Error(`Validation failed: ${validationError}`), OperationType.CREATE, path);
  }
  const payload = {
    ...mutable,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'clients', safeId), payload);
  } catch (error) {
    console.error('Firestore create diagnostic:', JSON.stringify(buildDiagnosticSummary(mutable, safeId, userId)));
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClientInFirestore(
  client: Client,
  userId: string
): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(client.id);
  const path = `clients/${safeId}`;
  const docRef = doc(db, 'clients', safeId);
  const fullMutable = buildMutableClientFields({ ...client, id: safeId }, userId);
  const validationError = validateMutableClientForRules(fullMutable, safeId, userId);
  if (validationError) {
    handleFirestoreError(new Error(`Validation failed: ${validationError}`), OperationType.UPDATE, path);
  }

  let snap;
  try {
    snap = await getDocFromServer(docRef);
  } catch (serverErr) {
    try {
      snap = await getDoc(docRef);
    } catch (getErr) {
      handleFirestoreError(getErr ?? serverErr, OperationType.GET, path);
    }
  }

  if (!snap.exists()) {
    try {
      await setDoc(docRef, {
        ...fullMutable,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (createErr) {
      console.error(
        'Firestore upsert-create diagnostic:',
        JSON.stringify(buildDiagnosticSummary(fullMutable, safeId, userId, undefined, createErr))
      );
      handleFirestoreError(createErr, OperationType.CREATE, path);
    }
  }

  const existingData = snap.data();
  const existingKeys = existingData ? Object.keys(existingData) : [];
  const hasUnexpectedExistingKeys = existingKeys.some((k) => !ALLOWED_CLIENT_KEYS.has(k));
  const isLegacyRepairNeeded =
    existingData?.id !== safeId ||
    !(existingData?.createdAt instanceof Timestamp) ||
    hasUnexpectedExistingKeys;

  if (isLegacyRepairNeeded && existingData?.ownerId === userId) {
    try {
      await setDoc(docRef, {
        ...fullMutable,
        createdAt:
          existingData?.createdAt instanceof Timestamp
            ? existingData.createdAt
            : serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return;
    } catch (repairErr) {
      console.error(
        'Firestore repair diagnostic:',
        JSON.stringify(buildDiagnosticSummary(fullMutable, safeId, userId, existingData, repairErr))
      );
      handleFirestoreError(repairErr, OperationType.UPDATE, path);
    }
  }

  const fields = { ...fullMutable };
  // Exclude immutable identity keys on update
  delete fields.id;
  delete fields.ownerId;

  try {
    await updateDoc(docRef, {
      ...fields,
      updatedAt: serverTimestamp(),
    });
  } catch (updateErr) {
    if (existingData?.ownerId === userId) {
      try {
        await setDoc(docRef, {
          ...fullMutable,
          createdAt:
            existingData?.createdAt instanceof Timestamp
              ? existingData.createdAt
              : serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return;
      } catch (recoveryErr) {
        console.error(
          'Firestore recovery diagnostic:',
          JSON.stringify(buildDiagnosticSummary(fullMutable, safeId, userId, existingData, updateErr))
        );
        handleFirestoreError(recoveryErr, OperationType.UPDATE, path);
      }
    }
    console.error(
      'Firestore update diagnostic:',
      JSON.stringify(buildDiagnosticSummary(fullMutable, safeId, userId, existingData, updateErr))
    );
    handleFirestoreError(updateErr, OperationType.UPDATE, path);
  }
}

export async function deleteClientInFirestore(clientId: string): Promise<void> {
  if (!db) return;
  const safeId = sanitizeId(clientId);
  const path = `clients/${safeId}`;
  try {
    await deleteDoc(doc(db, 'clients', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearUserClientsInFirestore(clientIds: string[]): Promise<void> {
  if (!db || clientIds.length === 0) return;
  try {
    for (let i = 0; i < clientIds.length; i += 450) {
      const batch = writeBatch(db);
      const chunk = clientIds.slice(i, i + 450);
      for (const id of chunk) {
        const safeId = sanitizeId(id);
        batch.delete(doc(db, 'clients', safeId));
      }
      await batch.commit();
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
    for (let i = 0; i < clientsToImport.length; i += 450) {
      const batch = writeBatch(db);
      const chunk = clientsToImport.slice(i, i + 450);
      for (const client of chunk) {
        const safeId = sanitizeId(client.id || `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
        const mutable = buildMutableClientFields({ ...client, id: safeId }, userId);
        const validationError = validateMutableClientForRules(mutable, safeId, userId);
        if (validationError) {
          handleFirestoreError(new Error(`Validation failed: ${validationError}`), OperationType.WRITE, `clients/${safeId}`);
        }
        const payload = {
          ...mutable,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        batch.set(doc(db, 'clients', safeId), payload);
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'clients');
  }
}
