import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  Client,
  ClientStage,
  ActivityLog,
  ActivityType,
  DealMilestone,
  formatClientDisplayName,
  SellerPropertyInfo,
  SentProperty,
  SentPropertyStatus,
  normalizeLeadSource,
} from '../types/crm';
import {
  getEscrowTimelineMeta,
  isValidExpectedEscrowTimeline,
} from '../utils/escrowTimeline';
import { activeDatabaseId, auth, db } from '../lib/firebaseAuth';
import {
  batchImportClientsInFirestore,
  checkClientDocStatus,
  clearUserClientsInFirestore,
  createClientInFirestore,
  deleteClientInFirestore,
  getRecreateBackupPrefix,
  getSellerPropertyBackupPrefix,
  listUserSellerPdfClientIds,
  recreatingClientIds,
  saveSellerPropertyInFirestore,
  subscribeToUserClients,
  subscribeToUserSellerProperties,
  updateClientInFirestore,
} from '../lib/firestoreClients';
import { deleteClientPdfsFromCloud } from '../lib/firestorePdfs';

const getStorageKey = (userId: string) => `closer_crm_clients_v1_${userId}`;
const getMigratedKey = (userId: string) =>
  `closer_crm_migrated_v2_${activeDatabaseId}_${userId}`;

interface CrmContextType {
  clients: Client[];
  activeView: 'queue' | 'pipeline' | 'contacts';
  setActiveView: (view: 'queue' | 'pipeline' | 'contacts') => void;
  selectedClient: Client | null;
  setSelectedClient: (client: Client | null) => void;
  isAddModalOpen: boolean;
  setIsAddModalOpen: (open: boolean) => void;
  hasUnsavedCriteria: boolean;
  setHasUnsavedCriteria: (dirty: boolean) => void;
  unsavedCriteriaWarningTick: number;
  triggerUnsavedCriteriaWarning: () => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  brandColor: 'blue' | 'emerald' | 'indigo' | 'charcoal';
  setBrandColor: (color: 'blue' | 'emerald' | 'indigo' | 'charcoal') => void;

  // Actions
  addClient: (
    newClientData: Omit<Client, 'id' | 'createdAt' | 'activity' | 'lastContactedAt' | 'name'> & {
      name?: string;
      lastContactedAt?: string;
    }
  ) => Client;
  updateClient: (
    id: string,
    updates: Partial<Client>
  ) => Promise<{ ok: boolean; error?: string }>;
  saveSellerProperty: (
    id: string,
    sellerProperty: SellerPropertyInfo,
    clientUpdates?: Partial<Client>
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteClient: (id: string) => void;
  updateStage: (id: string, newStage: ClientStage) => Promise<{ ok: boolean; error?: string }>;
  logActivity: (
    id: string,
    type: ActivityType,
    summary: string,
    details?: string,
    outcome?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  rescheduleFollowUp: (
    id: string,
    newDate: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  quickSnoozeFollowUp: (id: string, daysToAdd: number, note?: string) => void;
  completeFollowUp: (
    id: string,
    completedNote?: string,
    nextDateOffsetDays?: number
  ) => Promise<{ ok: boolean; error?: string }>;
  toggleMilestone: (clientId: string, milestoneId: string) => void;
  toggleUnread: (clientId: string) => void;
  markAsRead: (clientId: string) => void;

  // Sent Properties Actions
  addSentProperty: (
    clientId: string,
    property: Omit<SentProperty, 'id' | 'sentAt'> & { sentAt?: string }
  ) => SentProperty;
  updateSentProperty: (clientId: string, property: SentProperty) => void;
  updateSentPropertyStatus: (
    clientId: string,
    propertyId: string,
    status: SentPropertyStatus
  ) => Promise<{ ok: boolean; error?: string }>;
  deleteSentProperty: (clientId: string, propertyId: string) => void;
  updateLastContactedDate: (
    clientId: string,
    dateIsoOrYmd: string,
    note?: string
  ) => Promise<{ ok: boolean; error?: string }>;

  // Data Tools
  clearAllClients: () => void;
  exportJSON: () => void;
  exportCSV: () => void;
  importJSON: (jsonString: string) => boolean;

  // Stats
  stats: {
    overdueCount: number;
    dueTodayCount: number;
    newLeadsCount: number;
    activeClientsCount: number;
    totalPipelineValue: number;
    estimatedCommission: number;
    underContractValue: number;
    underContractCount: number;
  };
}

const CrmContext = createContext<CrmContextType | undefined>(undefined);

function readCachedClients(storageKey: string): Client[] {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored) {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        return parsed.map((c: any) => {
          if (!c.firstName || !c.lastName) {
            const parts = (c.name || 'Client').trim().split(' ');
            c.firstName = c.firstName || parts[0] || 'Client';
            c.lastName = c.lastName || parts.slice(1).join(' ') || '';
          }
          c.name = formatClientDisplayName(c);

          const filteredLocations = Array.isArray(c.locations)
            ? c.locations
                .map((l: string) => (typeof l === 'string' ? l.trim() : ''))
                .filter(Boolean)
            : [];

          c.locations = filteredLocations;
          c.primaryLocation =
            typeof c.primaryLocation === 'string' && c.primaryLocation.trim()
              ? c.primaryLocation.trim()
              : filteredLocations[0] || '';

          if (!c.minSqft || c.minSqft <= 0) {
            c.minSqft = 500;
          }
          if (!c.propertyTypes || c.propertyTypes.length === 0) {
            c.propertyTypes = ['Single Family'];
          }
          if (c.isUnread === undefined) {
            c.isUnread = c.stage === 'new_lead';
          }
          c.source = normalizeLeadSource(c.source);
          c.expectedEscrowTimeline = isValidExpectedEscrowTimeline(c.expectedEscrowTimeline)
            ? c.expectedEscrowTimeline
            : undefined;
          return c as Client;
        });
      }
    }
  } catch {
    console.error('Failed to read from localStorage');
  }
  return [];
}

export const CrmProvider: React.FC<{ userId: string; children: React.ReactNode }> = ({
  userId,
  children,
}) => {
  const storageKey = getStorageKey(userId);
  const migratedKey = getMigratedKey(userId);

  const [clients, setClients] = useState<Client[]>(() => readCachedClients(storageKey));
  const clientsRef = useRef<Client[]>(clients);
  clientsRef.current = clients;

  const [activeView, setActiveView] = useState<'queue' | 'pipeline' | 'contacts'>(
    'queue'
  );
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [isAddModalOpen, setIsAddModalOpenState] = useState(false);
  const [hasUnsavedCriteria, setHasUnsavedCriteria] = useState(false);
  const [unsavedCriteriaWarningTick, setUnsavedCriteriaWarningTick] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [brandColor, setBrandColorState] = useState<'blue' | 'emerald' | 'indigo' | 'charcoal'>(
    'blue'
  );
  const [isCloudReady, setIsCloudReady] = useState<boolean>(
    () => Boolean(db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified)
  );
  const hasMigratedLocalRef = useRef<boolean>(false);
  const remoteClientsRef = useRef<Client[]>([]);
  const remoteSellerPropsRef = useRef<Record<string, SellerPropertyInfo>>({});
  const pendingClientCreatesRef = useRef<Record<string, Promise<void>>>({});
  const pendingClientUpdatesRef = useRef<Record<string, Promise<unknown>>>({});
  const deletedClientIdsRef = useRef<Set<string>>(new Set());
  const recoveredOrphanIdsRef = useRef<Set<string>>(new Set());
  const hasLoadedClientsSnapshotRef = useRef<boolean>(false);
  const hasLoadedSellerPropsSnapshotRef = useRef<boolean>(false);
  const hasLoadedPdfIdsRef = useRef<boolean>(false);
  const pdfClientIdsRef = useRef<string[]>([]);

  const triggerUnsavedCriteriaWarning = () => {
    setUnsavedCriteriaWarningTick((prev) => prev + 1);
  };

  const setIsAddModalOpen = (open: boolean) => {
    if (open && selectedClientId && hasUnsavedCriteria) {
      triggerUnsavedCriteriaWarning();
      return;
    }
    setIsAddModalOpenState(open);
  };

  const setBrandColor = (color: 'blue' | 'emerald' | 'indigo' | 'charcoal') => {
    setBrandColorState(color);
  };

  // Watch Firebase Auth readiness for this userId before attaching Firestore listeners
  useEffect(() => {
    if (!auth || !db) {
      setIsCloudReady(false);
      return;
    }
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      setIsCloudReady(Boolean(fbUser && fbUser.uid === userId && fbUser.emailVerified));
    });
    return unsubAuth;
  }, [userId]);

  // Real-time Firestore listeners (clients + sellerProperties cross-device sync)
  useEffect(() => {
    if (!isCloudReady || !db) return;

    hasLoadedClientsSnapshotRef.current = false;
    hasLoadedSellerPropsSnapshotRef.current = false;
    hasLoadedPdfIdsRef.current = false;
    remoteClientsRef.current = [];
    remoteSellerPropsRef.current = {};
    pdfClientIdsRef.current = [];
    recoveredOrphanIdsRef.current.clear();

    const mergeSellerProps = (
      baseList: Client[],
      sellerMap: Record<string, SellerPropertyInfo>
    ): Client[] =>
      baseList.map((client) =>
        sellerMap[client.id]
          ? { ...client, sellerProperty: sellerMap[client.id] }
          : client
      );

    const readLocalRecreateBackups = (): { key: string; client: Client }[] => {
      const results: { key: string; client: Client }[] = [];
      try {
        const backupPrefix = getRecreateBackupPrefix(userId);
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith(backupPrefix)) {
            const raw = localStorage.getItem(k);
            if (!raw) continue;
            try {
              const parsed = JSON.parse(raw) as Client;
              if (parsed?.id) {
                results.push({ key: k, client: parsed });
              }
            } catch {
              // Ignore malformed backup entry
            }
          }
        }
      } catch {
        // Ignore storage errors
      }
      return results;
    };

    const recoverMissingClientsIfNeeded = () => {
      if (!hasLoadedClientsSnapshotRef.current) {
        return;
      }

      const remoteIds = new Set(remoteClientsRef.current.map((c) => c.id));

      // 1. Recover any interrupted recreate backups stored locally right away
      const backups = readLocalRecreateBackups();
      backups.forEach(({ key: k, client: parsed }) => {
        if (
          remoteIds.has(parsed.id) ||
          deletedClientIdsRef.current.has(parsed.id)
        ) {
          try {
            localStorage.removeItem(k);
          } catch {
            // Ignore storage errors
          }
          return;
        }
        if (
          recreatingClientIds.has(parsed.id) ||
          recoveredOrphanIdsRef.current.has(parsed.id)
        ) {
          return;
        }
        recoveredOrphanIdsRef.current.add(parsed.id);
        void checkClientDocStatus(parsed.id).then(async (status) => {
          if (status === 'owned') {
            try {
              localStorage.removeItem(k);
            } catch {
              // Ignore storage errors
            }
            return;
          }
          const targetId =
            status === 'foreign'
              ? `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
              : parsed.id;
          try {
            await createClientInFirestore({ ...parsed, id: targetId }, userId);
            try {
              localStorage.removeItem(k);
            } catch {
              // Ignore storage errors
            }
          } catch (firstErr) {
            try {
              const fallbackId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              const { sellerProperty: _sp, sentProperties: _sent, ...minimalBackup } = parsed;
              await createClientInFirestore(
                { ...minimalBackup, id: fallbackId, sellerProperty: undefined },
                userId
              );
              try {
                localStorage.removeItem(k);
              } catch {
                // Ignore storage errors
              }
            } catch (err) {
              console.error('Failed to recover client backup:', firstErr, err);
            }
          }
        });
      });

      // 1b. Recover any interrupted seller property backups stored locally
      try {
        const spPrefix = getSellerPropertyBackupPrefix(userId);
        for (let i = 0; i < localStorage.length; i += 1) {
          const k = localStorage.key(i);
          if (k && k.startsWith(spPrefix)) {
            const targetCid = k.slice(spPrefix.length);
            if (!targetCid || deletedClientIdsRef.current.has(targetCid)) continue;
            const rawSp = localStorage.getItem(k);
            if (!rawSp) continue;
            try {
              const parsedSp = JSON.parse(rawSp) as SellerPropertyInfo;
              if (parsedSp && typeof parsedSp === 'object' && !remoteSellerPropsRef.current[targetCid]) {
                void saveSellerPropertyInFirestore(targetCid, parsedSp, userId).catch(() => {});
              }
            } catch {
              // Ignore malformed backup entry
            }
          }
        }
      } catch {
        // Ignore storage errors
      }

      // 2. Recover any orphaned sellerProperties or sellerPdfDocs whose client doc is missing
      if (!hasLoadedSellerPropsSnapshotRef.current || !hasLoadedPdfIdsRef.current) {
        return;
      }

      const candidateIds = new Set<string>([
        ...Object.keys(remoteSellerPropsRef.current),
        ...pdfClientIdsRef.current,
      ]);
      const claimedFallbackIds = new Set<string>();

      candidateIds.forEach((cid) => {
        const orphanMigratedKey = `closer_crm_orphan_migrated_${userId}_${cid}`;
        let alreadyMigratedOrphan = false;
        try {
          alreadyMigratedOrphan = localStorage.getItem(orphanMigratedKey) === '1';
        } catch {
          alreadyMigratedOrphan = false;
        }
        if (
          !cid ||
          remoteIds.has(cid) ||
          deletedClientIdsRef.current.has(cid) ||
          recreatingClientIds.has(cid) ||
          recoveredOrphanIdsRef.current.has(cid)
        ) {
          return;
        }

        const sp = remoteSellerPropsRef.current[cid];
        const spAddressLower = sp?.address?.trim().toLowerCase() || '';

        // Find any earlier fallback stub created for this orphaned client so we preserve user edits
        const fallbackMatch = remoteClientsRef.current.find((c) => {
          if (c.id === cid || claimedFallbackIds.has(c.id)) return false;
          const hasRecoveredMarker =
            c.tags.includes('Recovered') ||
            c.activity.some((a) => a.summary === 'Client record recovered from cloud property data');
          if (!hasRecoveredMarker) return false;

          if (spAddressLower) {
            const cSpAddr =
              (c.sellerProperty?.address || remoteSellerPropsRef.current[c.id]?.address || '')
                .trim()
                .toLowerCase();
            if (cSpAddr && cSpAddr === spAddressLower) return true;
            if (c.firstName.trim().toLowerCase() === spAddressLower) return true;
            if (
              c.activity.some((a) =>
                Boolean(a.details && a.details.toLowerCase().includes(spAddressLower))
              )
            ) {
              return true;
            }
            return false;
          }

          return (
            !remoteSellerPropsRef.current[c.id] &&
            !c.sellerProperty &&
            c.activity.some((a) =>
              Boolean(a.details?.includes('Linked uploaded property documents preserved.'))
            )
          );
        });
        if (fallbackMatch) {
          claimedFallbackIds.add(fallbackMatch.id);
        }

        recoveredOrphanIdsRef.current.add(cid);
        const nowIso = new Date().toISOString();
        const todayStr = nowIso.split('T')[0];
        const firstName = sp?.address?.trim() || 'Recovered';
        const lastName = sp?.city?.trim() || 'Seller';
        const baseRecoveredClient: Client = {
          id: cid,
          firstName,
          lastName,
          name: `${firstName} ${lastName}`.trim(),
          phone: '',
          email: '',
          type: 'buyer_seller',
          stage: 'contacted',
          priority: 'warm',
          source: 'Other',
          targetPriceMin: sp?.competitivePrice || sp?.marketPrice || 0,
          targetPriceMax: sp?.aspirationalPrice || sp?.marketPrice || 0,
          locations: sp?.city ? [sp.city] : [],
          primaryLocation: sp?.city || undefined,
          propertyTypes: sp?.propertyType ? [sp.propertyType] : ['Single Family'],
          bedsMin: sp?.beds,
          bathsMin: sp?.baths,
          minSqft: sp?.sqft,
          criteriaNotes:
            sp?.reasonForSelling ||
            'Recovered from cloud property & PDF records. Click Edit profile to update client name and contact details.',
          preApproved: false,
          lastContactedAt: nowIso,
          nextFollowUpDate: todayStr,
          nextFollowUpNote: 'Verify recovered client contact details',
          sellerProperty: sp,
          activity: [
            {
              id: `act-${Date.now()}`,
              timestamp: nowIso,
              type: 'note',
              summary: 'Client record recovered from cloud property data',
              details: sp?.address
                ? `Linked property: ${sp.address}${sp.city ? `, ${sp.city}` : ''}`
                : 'Linked uploaded property documents preserved.',
            },
          ],
          tags: ['Recovered'],
          isUnread: false,
          createdAt: nowIso,
        };

        const mergedRecoveredClient: Client = fallbackMatch
          ? {
              ...fallbackMatch,
              id: cid,
              sellerProperty: fallbackMatch.sellerProperty || sp,
              tags:
                fallbackMatch.firstName.trim() !== firstName &&
                fallbackMatch.firstName.trim() !== 'Recovered'
                  ? fallbackMatch.tags.filter((t) => t !== 'Recovered')
                  : fallbackMatch.tags,
            }
          : baseRecoveredClient;

        void checkClientDocStatus(cid).then(async (status) => {
          if (status === 'owned') {
            try {
              localStorage.removeItem(orphanMigratedKey);
            } catch {
              // Ignore storage errors
            }
            return;
          }
          if (status === 'foreign' && alreadyMigratedOrphan) {
            return;
          }
          const targetId =
            status === 'foreign'
              ? `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
              : cid;
          try {
            await createClientInFirestore({ ...mergedRecoveredClient, id: targetId }, userId);
            if (status === 'foreign') {
              try {
                localStorage.setItem(orphanMigratedKey, '1');
              } catch {
                // Ignore storage errors
              }
            } else {
              try {
                localStorage.removeItem(orphanMigratedKey);
              } catch {
                // Ignore storage errors
              }
              if (
                fallbackMatch &&
                fallbackMatch.id !== cid &&
                !pdfClientIdsRef.current.includes(fallbackMatch.id)
              ) {
                setSelectedClientId((prev) => (prev === fallbackMatch.id ? cid : prev));
                deletedClientIdsRef.current.add(fallbackMatch.id);
                try {
                  await deleteClientInFirestore(fallbackMatch.id);
                } catch {
                  // Non-fatal cleanup error
                }
              }
            }
          } catch (err) {
            recoveredOrphanIdsRef.current.delete(cid);
            console.error('Failed to recover orphaned seller client:', err);
          }
        });
      });
    };

    const unsubClients = subscribeToUserClients(userId, (remoteClients) => {
      hasLoadedClientsSnapshotRef.current = true;
      if (remoteClients.length === 0 && !hasMigratedLocalRef.current) {
        hasMigratedLocalRef.current = true;
        let alreadyMigrated = false;
        try {
          alreadyMigrated = localStorage.getItem(migratedKey) === '1';
        } catch {
          alreadyMigrated = false;
        }
        const localSeed = readCachedClients(storageKey);
        if (!alreadyMigrated && localSeed.length > 0) {
          void batchImportClientsInFirestore(localSeed, userId)
            .then(() => {
              try {
                localStorage.setItem(migratedKey, '1');
              } catch {
                // Ignore storage errors
              }
            })
            .catch((err) => {
              console.error('Local-to-cloud migration error:', err);
            });
          return;
        }
      } else if (remoteClients.length > 0) {
        hasMigratedLocalRef.current = true;
        try {
          localStorage.setItem(migratedKey, '1');
        } catch {
          // Ignore storage errors
        }
      }

      const remoteIdSet = new Set(remoteClients.map((r) => r.id));
      const preservedFromRecreate =
        recreatingClientIds.size > 0
          ? clientsRef.current.filter(
              (c) => recreatingClientIds.has(c.id) && !remoteIdSet.has(c.id)
            )
          : [];
      const preservedIds = new Set(preservedFromRecreate.map((c) => c.id));
      const preservedFromBackups = readLocalRecreateBackups()
        .map((b) => b.client)
        .filter(
          (c) =>
            !remoteIdSet.has(c.id) &&
            !preservedIds.has(c.id) &&
            !deletedClientIdsRef.current.has(c.id)
        );
      const preserved = [...preservedFromRecreate, ...preservedFromBackups];
      const baseRemote =
        preserved.length > 0 ? [...preserved, ...remoteClients] : remoteClients;

      remoteClientsRef.current = baseRemote;
      const merged = mergeSellerProps(baseRemote, remoteSellerPropsRef.current);
      clientsRef.current = merged;
      setClients(merged);
      recoverMissingClientsIfNeeded();
    });

    const unsubSellerProperties = subscribeToUserSellerProperties(
      userId,
      (sellerMap) => {
        hasLoadedSellerPropsSnapshotRef.current = true;
        remoteSellerPropsRef.current = sellerMap;
        const baseList =
          remoteClientsRef.current.length > 0
            ? remoteClientsRef.current
            : clientsRef.current;
        if (baseList.length > 0) {
          const merged = mergeSellerProps(baseList, sellerMap);
          clientsRef.current = merged;
          setClients(merged);
        }
        recoverMissingClientsIfNeeded();
      },
      (err) => {
        console.error('Seller properties listener error:', err);
        hasLoadedSellerPropsSnapshotRef.current = true;
        recoverMissingClientsIfNeeded();
      }
    );

    void listUserSellerPdfClientIds(userId)
      .then((pdfIds) => {
        pdfClientIdsRef.current = pdfIds;
      })
      .finally(() => {
        hasLoadedPdfIdsRef.current = true;
        recoverMissingClientsIfNeeded();
      });

    return () => {
      unsubClients();
      unsubSellerProperties();
    };
  }, [isCloudReady, userId, storageKey, migratedKey]);

  // Keep localStorage cache synchronized
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(clients));
    } catch {
      console.error('Failed to write to localStorage');
    }
  }, [clients, storageKey]);

  const selectedClient = clients.find((c) => c.id === selectedClientId) || null;
  const setSelectedClient = (client: Client | null) => {
    setSelectedClientId(client ? client.id : null);
  };

  const handleMigratedClientId = (oldId: string, nextId: string) => {
    if (!nextId || oldId === nextId) return;
    const migratedList = clientsRef.current.map((c) =>
      c.id === oldId ? { ...c, id: nextId } : c
    );
    clientsRef.current = migratedList;
    remoteClientsRef.current = remoteClientsRef.current.map((c) =>
      c.id === oldId ? { ...c, id: nextId } : c
    );
    if (remoteSellerPropsRef.current[oldId]) {
      const nextSellerMap = { ...remoteSellerPropsRef.current };
      nextSellerMap[nextId] = nextSellerMap[oldId];
      delete nextSellerMap[oldId];
      remoteSellerPropsRef.current = nextSellerMap;
    }
    setClients(migratedList);
    setSelectedClientId((prev) => (prev === oldId ? nextId : prev));
    try {
      localStorage.setItem(storageKey, JSON.stringify(migratedList));
    } catch {
      console.error('Failed to write to localStorage');
    }
  };

  const applyAndSyncClientUpdate = async (
    id: string,
    updater: (current: Client) => Client
  ): Promise<{ ok: boolean; error?: string }> => {
    let updatedClient: Client | null = null;
    const nextClients = clientsRef.current.map((c) => {
      if (c.id === id) {
        updatedClient = updater(c);
        return updatedClient;
      }
      return c;
    });
    if (!updatedClient) {
      return { ok: false, error: 'Client record not found.' };
    }

    clientsRef.current = nextClients;
    setClients(nextClients);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextClients));
    } catch {
      console.error('Failed to write to localStorage');
    }

    const canSyncCloud = Boolean(
      db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
    );
    if (!canSyncCloud) {
      return {
        ok: false,
        error:
          'Cloud sync is not connected for this session. Please sign out and sign back in to save to the cloud.',
      };
    }

    const runSync = async (): Promise<{ ok: boolean; error?: string }> => {
      try {
        const pendingCreate = pendingClientCreatesRef.current[id];
        if (pendingCreate) {
          await pendingCreate.catch(() => {});
        }
        const latestClient =
          clientsRef.current.find((c) => c.id === id) || updatedClient!;
        const syncResult = await updateClientInFirestore(
          latestClient,
          userId,
          (nextId) => handleMigratedClientId(id, nextId)
        );
        if (syncResult?.migratedClientId && clientsRef.current.some((c) => c.id === id)) {
          handleMigratedClientId(id, syncResult.migratedClientId);
        }
        return { ok: true };
      } catch (err) {
        console.error('Firestore update failed:', err);
        const rawMsg = err instanceof Error ? err.message : String(err);
        let cleanMsg = rawMsg;
        try {
          const parsed = JSON.parse(rawMsg) as { error?: string };
          if (parsed?.error) cleanMsg = parsed.error;
        } catch {
          // keep rawMsg
        }
        return { ok: false, error: cleanMsg };
      }
    };

    const previousUpdate = pendingClientUpdatesRef.current[id];
    const chained = (previousUpdate ? previousUpdate.catch(() => {}) : Promise.resolve()).then(
      runSync
    );
    pendingClientUpdatesRef.current[id] = chained;
    try {
      return await chained;
    } finally {
      if (pendingClientUpdatesRef.current[id] === chained) {
        delete pendingClientUpdatesRef.current[id];
      }
    }
  };

  const addClient = (
    data: Omit<Client, 'id' | 'createdAt' | 'activity' | 'lastContactedAt' | 'name'> & {
      name?: string;
      lastContactedAt?: string;
    }
  ): Client => {
    const nowIso = new Date().toISOString();
    const formattedName = formatClientDisplayName(data);
    const newClient: Client = {
      ...data,
      minSqft: data.minSqft && data.minSqft > 0 ? data.minSqft : 500,
      name: formattedName,
      id: `c-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      isUnread: data.isUnread ?? data.stage === 'new_lead',
      createdAt: nowIso,
      lastContactedAt: data.lastContactedAt || nowIso,
      activity: [
        {
          id: `act-${Date.now()}`,
          timestamp: nowIso,
          type: 'note',
          summary: 'Client created in CRM',
          details: `Source: ${data.source}. Criteria: ${data.criteriaNotes || 'Standard inquiry'}`,
        },
      ],
    };

    const nextClients = [newClient, ...clientsRef.current];
    clientsRef.current = nextClients;
    setClients(nextClients);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextClients));
    } catch {
      console.error('Failed to write to localStorage');
    }

    const canSyncCloud = Boolean(
      db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
    );
    if (canSyncCloud) {
      const createPromise = createClientInFirestore(newClient, userId)
        .catch((err) => {
          console.error('Firestore create failed:', err);
        })
        .finally(() => {
          delete pendingClientCreatesRef.current[newClient.id];
        });
      pendingClientCreatesRef.current[newClient.id] = createPromise;
    }

    return newClient;
  };

  const updateClient = (
    id: string,
    updates: Partial<Client>
  ): Promise<{ ok: boolean; error?: string }> => {
    return applyAndSyncClientUpdate(id, (client) => {
      const merged = { ...client, ...updates };
      return { ...merged, name: formatClientDisplayName(merged) };
    });
  };

  const saveSellerProperty = async (
    id: string,
    sellerProperty: SellerPropertyInfo,
    clientUpdates?: Partial<Client>
  ): Promise<{ ok: boolean; error?: string }> => {
    let updatedClient: Client | null = null;
    const nextClients = clientsRef.current.map((c) => {
      if (c.id === id) {
        const merged = {
          ...c,
          ...(clientUpdates || {}),
          sellerProperty,
        };
        updatedClient = { ...merged, name: formatClientDisplayName(merged) };
        return updatedClient;
      }
      return c;
    });

    if (!updatedClient) {
      return { ok: false, error: 'Client record not found.' };
    }

    remoteSellerPropsRef.current = {
      ...remoteSellerPropsRef.current,
      [id]: sellerProperty,
    };
    clientsRef.current = nextClients;
    setClients(nextClients);
    try {
      localStorage.setItem(storageKey, JSON.stringify(nextClients));
    } catch {
      console.error('Failed to write to localStorage');
    }

    const canSyncCloud = Boolean(
      db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
    );
    if (!canSyncCloud) {
      return {
        ok: false,
        error:
          'Cloud sync is not connected for this session. Please sign out and sign back in to save to the cloud.',
      };
    }

    try {
      const pendingCreate = pendingClientCreatesRef.current[id];
      if (pendingCreate) {
        await pendingCreate.catch(() => {});
      }
      await saveSellerPropertyInFirestore(id, sellerProperty, userId);
      const syncResult = await updateClientInFirestore(
        updatedClient,
        userId,
        (nextId) => handleMigratedClientId(id, nextId)
      );
      if (syncResult?.migratedClientId && clientsRef.current.some((c) => c.id === id)) {
        handleMigratedClientId(id, syncResult.migratedClientId);
      }
      return { ok: true };
    } catch (err) {
      console.error('Firestore seller property save failed:', err);
      const rawMsg = err instanceof Error ? err.message : String(err);
      let cleanMsg = rawMsg;
      try {
        const parsed = JSON.parse(rawMsg) as { error?: string };
        if (parsed?.error) cleanMsg = parsed.error;
      } catch {
        // keep rawMsg
      }
      return { ok: false, error: cleanMsg };
    }
  };

  const deleteClient = (id: string) => {
    deletedClientIdsRef.current.add(id);
    try {
      localStorage.removeItem(`${getRecreateBackupPrefix(userId)}${id}`);
    } catch {
      // Ignore storage errors
    }
    const nextClients = clientsRef.current.filter((c) => c.id !== id);
    clientsRef.current = nextClients;
    setClients(nextClients);
    if (selectedClientId === id) {
      setHasUnsavedCriteria(false);
      setSelectedClientId(null);
    }

    const canSyncCloud = Boolean(
      db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
    );
    if (canSyncCloud) {
      void deleteClientPdfsFromCloud(id, userId).catch((err) => {
        console.error('Firestore PDF delete failed:', err);
      });
      void deleteClientInFirestore(id).catch((err) => {
        console.error('Firestore delete failed:', err);
      });
    }
  };

  const updateStage = (
    id: string,
    newStage: ClientStage
  ): Promise<{ ok: boolean; error?: string }> => {
    const stageNames: Record<ClientStage, string> = {
      new_lead: 'New Lead',
      contacted: 'Contacted / Engaged',
      active_showing: 'Active Showing',
      under_contract: 'Under Contract',
      closed: 'Closed Deal',
      long_term_nurture: 'Long Term Nurture',
    };

    const nowIso = new Date().toISOString();
    return applyAndSyncClientUpdate(id, (c) => {
      const oldStage = c.stage;
      const updatedActivity: ActivityLog[] = [
        {
          id: `act-${Date.now()}`,
          timestamp: nowIso,
          type: 'status_change',
          summary: `Pipeline stage moved to ${stageNames[newStage]}`,
          details: `Prior stage was: ${stageNames[oldStage]}`,
        },
        ...c.activity,
      ];

      return {
        ...c,
        stage: newStage,
        activity: updatedActivity,
      };
    });
  };

  const getTodayYmd = () => new Date().toISOString().split('T')[0];

  const getFutureYmd = (daysAhead = 7) => {
    const target = new Date();
    target.setDate(target.getDate() + daysAhead);
    return target.toISOString().split('T')[0];
  };

  const resolveCaughtUpFollowUpDate = (
    currentNextFollowUpDate?: string,
    daysAhead = 7
  ) => {
    const todayStr = getTodayYmd();
    if (!currentNextFollowUpDate || currentNextFollowUpDate < todayStr) {
      return getFutureYmd(daysAhead);
    }
    return currentNextFollowUpDate;
  };

  const logActivity = (
    id: string,
    type: ActivityType,
    summary: string,
    details?: string,
    outcome?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const nowIso = new Date().toISOString();
    const newEntry: ActivityLog = {
      id: `act-${Date.now()}`,
      timestamp: nowIso,
      type,
      summary,
      details,
      outcome,
    };

    return applyAndSyncClientUpdate(id, (c) => ({
      ...c,
      isUnread: false,
      lastContactedAt: nowIso,
      nextFollowUpDate: resolveCaughtUpFollowUpDate(c.nextFollowUpDate, 7),
      activity: [newEntry, ...c.activity],
    }));
  };

  const rescheduleFollowUp = (
    id: string,
    newDate: string,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const todayStr = getTodayYmd();
    const requestedDate = (newDate || '').trim();
    const safeDate =
      !requestedDate || requestedDate < todayStr
        ? getFutureYmd(7)
        : requestedDate;
    const trimmedNote = note !== undefined ? note.trim() : undefined;
    const nowIso = new Date().toISOString();

    return applyAndSyncClientUpdate(id, (c) => {
      const resolvedNote =
        trimmedNote !== undefined ? trimmedNote : c.nextFollowUpNote;
      const newActivity: ActivityLog = {
        id: `act-${Date.now()}`,
        timestamp: nowIso,
        type: 'note',
        summary: resolvedNote
          ? `Next step scheduled: ${resolvedNote}`
          : `Follow-up scheduled for ${safeDate}`,
        details: `Due date: ${safeDate}`,
        outcome: 'Scheduled',
      };

      return {
        ...c,
        isUnread: false,
        lastContactedAt: nowIso,
        nextFollowUpDate: safeDate,
        nextFollowUpNote: resolvedNote,
        activity: [newActivity, ...c.activity],
      };
    });
  };

  const quickSnoozeFollowUp = (id: string, daysToAdd: number, note?: string) => {
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + daysToAdd);
    const dateStr = targetDate.toISOString().split('T')[0];
    const nowIso = new Date().toISOString();

    applyAndSyncClientUpdate(id, (c) => {
      const updatedActivity: ActivityLog[] = [
        {
          id: `act-${Date.now()}`,
          timestamp: nowIso,
          type: 'note',
          summary: `Follow-up postponed by ${daysToAdd} day${daysToAdd > 1 ? 's' : ''}`,
          details: note || `Next touch scheduled for ${dateStr}`,
        },
        ...c.activity,
      ];

      return {
        ...c,
        nextFollowUpDate: dateStr,
        nextFollowUpNote: note || c.nextFollowUpNote,
        activity: updatedActivity,
      };
    });
  };

  const completeFollowUp = (
    id: string,
    completedNote?: string,
    nextDateOffsetDays?: number
  ): Promise<{ ok: boolean; error?: string }> => {
    const nowIso = new Date().toISOString();
    const nextDate = new Date();
    nextDate.setDate(nextDate.getDate() + (nextDateOffsetDays ?? 7));
    const nextDateStr = nextDate.toISOString().split('T')[0];

    return applyAndSyncClientUpdate(id, (c) => {
      const newActivity: ActivityLog = {
        id: `act-${Date.now()}`,
        timestamp: nowIso,
        type: 'note',
        summary: 'Completed scheduled follow-up',
        details: completedNote || c.nextFollowUpNote || 'Follow-up marked done',
      };

      return {
        ...c,
        isUnread: false,
        lastContactedAt: nowIso,
        nextFollowUpDate: nextDateStr,
        nextFollowUpNote: 'Regular check-in',
        activity: [newActivity, ...c.activity],
      };
    });
  };

  const toggleMilestone = (clientId: string, milestoneId: string) => {
    applyAndSyncClientUpdate(clientId, (c) => {
      if (!c.underContractDetails) return c;
      const updatedMilestones: DealMilestone[] = c.underContractDetails.milestones.map((m) =>
        m.id === milestoneId ? { ...m, completed: !m.completed } : m
      );

      const changedMilestone = c.underContractDetails.milestones.find(
        (m) => m.id === milestoneId
      );
      const nowIso = new Date().toISOString();
      const activityItem: ActivityLog = {
        id: `act-${Date.now()}`,
        timestamp: nowIso,
        type: 'note',
        summary: `Milestone ${changedMilestone?.completed ? 'unchecked' : 'completed'}: ${changedMilestone?.label}`,
      };

      return {
        ...c,
        underContractDetails: {
          ...c.underContractDetails,
          milestones: updatedMilestones,
        },
        activity: [activityItem, ...c.activity],
      };
    });
  };

  const toggleUnread = (clientId: string) => {
    applyAndSyncClientUpdate(clientId, (c) => ({ ...c, isUnread: !c.isUnread }));
  };

  const markAsRead = (clientId: string) => {
    const target = clientsRef.current.find((c) => c.id === clientId);
    if (!target || !target.isUnread) return;
    applyAndSyncClientUpdate(clientId, (c) => ({ ...c, isUnread: false }));
  };

  const addSentProperty = (
    clientId: string,
    property: Omit<SentProperty, 'id' | 'sentAt'> & { sentAt?: string }
  ): SentProperty => {
    const nowIso = new Date().toISOString();
    const sentAtIso = property.sentAt || nowIso;
    const newProperty: SentProperty = {
      id: `prop-${Date.now()}`,
      address: property.address.trim(),
      url: property.url?.trim(),
      price: property.price,
      previousPrice: property.previousPrice,
      beds: property.beds,
      baths: property.baths,
      yearBuilt: property.yearBuilt,
      lotSqft: property.lotSqft?.trim(),
      constructionSqft: property.constructionSqft,
      hoa: property.hoa?.trim(),
      garage: property.garage?.trim(),
      listingAgentName: property.listingAgentName?.trim(),
      listingAgentPhone: property.listingAgentPhone?.trim(),
      dom: property.dom,
      notes: property.notes?.trim(),
      comps: property.comps,
      offerEstimate: property.offerEstimate,
      researchSources: property.researchSources,
      lastResearchedAt: property.lastResearchedAt,
      showingDate: property.showingDate,
      showingTime: property.showingTime,
      sentAt: sentAtIso,
      status: property.status || 'to_show',
    };

    const shouldCatchUpProperty =
      newProperty.status === 'sent' ||
      newProperty.status === 'showing_scheduled' ||
      newProperty.status === 'shown' ||
      newProperty.status === 'offer_submitted';

    applyAndSyncClientUpdate(clientId, (c) => {
      const currentSent = c.sentProperties || [];
      const activityLog: ActivityLog = {
        id: `act-${Date.now()}`,
        timestamp: nowIso,
        type: 'showing',
        summary:
          newProperty.status === 'sent'
            ? `Sent property: ${newProperty.address}`
            : `Added property to show: ${newProperty.address}`,
        details: `Specs: ${newProperty.beds || '?'}bd/${newProperty.baths || '?'}ba · ${newProperty.price ? `$${newProperty.price.toLocaleString()}` : 'Price TBD'} · Agent: ${newProperty.listingAgentName || 'N/A'}`,
        outcome:
          newProperty.status === 'sent'
            ? 'Property sent to client'
            : 'Property card created for client tour',
      };

      return {
        ...c,
        isUnread: false,
        lastContactedAt: sentAtIso,
        nextFollowUpDate: shouldCatchUpProperty
          ? resolveCaughtUpFollowUpDate(c.nextFollowUpDate, 7)
          : c.nextFollowUpDate,
        sentProperties: [newProperty, ...currentSent],
        activity: [activityLog, ...c.activity],
      };
    });

    return newProperty;
  };

  const updateSentProperty = (clientId: string, updatedProperty: SentProperty) => {
    const nowIso = new Date().toISOString();
    applyAndSyncClientUpdate(clientId, (c) => {
      const currentSent = c.sentProperties || [];
      const existing = currentSent.find((p) => p.id === updatedProperty.id);
      const transitionedToSent =
        updatedProperty.status === 'sent' && existing?.status !== 'sent';
      const isSendingUpdate = updatedProperty.status === 'sent';
      const actItem: ActivityLog | null = transitionedToSent
        ? {
            id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
            timestamp: nowIso,
            type: 'note',
            summary: 'Property status updated: sent',
            details: `Address: ${updatedProperty.address}`,
          }
        : null;

      return {
        ...c,
        isUnread: isSendingUpdate ? false : c.isUnread,
        lastContactedAt: isSendingUpdate ? nowIso : c.lastContactedAt,
        nextFollowUpDate: isSendingUpdate
          ? resolveCaughtUpFollowUpDate(c.nextFollowUpDate, 7)
          : c.nextFollowUpDate,
        sentProperties: existing
          ? currentSent.map((p) => (p.id === updatedProperty.id ? updatedProperty : p))
          : [updatedProperty, ...currentSent],
        activity: actItem ? [actItem, ...c.activity] : c.activity,
      };
    });
  };

  const updateSentPropertyStatus = (
    clientId: string,
    propertyId: string,
    status: SentPropertyStatus
  ): Promise<{ ok: boolean; error?: string }> => {
    const nowIso = new Date().toISOString();
    const shouldCatchUp =
      status === 'sent' ||
      status === 'showing_scheduled' ||
      status === 'shown' ||
      status === 'offer_submitted';

    return applyAndSyncClientUpdate(clientId, (c) => {
      if (!c.sentProperties) return c;
      const target = c.sentProperties.find((p) => p.id === propertyId);
      if (!target) return c;

      const needsOverdueCatchUp =
        shouldCatchUp && (c.nextFollowUpDate < getTodayYmd() || c.isUnread);
      if (target.status === status && !needsOverdueCatchUp) return c;

      const updatedProps = c.sentProperties.map((p) =>
        p.id === propertyId ? { ...p, status } : p
      );
      const actItem: ActivityLog = {
        id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: nowIso,
        type: 'note',
        summary:
          target.status === status
            ? `Sent property: ${target.address}`
            : `Property status updated: ${status.replace('_', ' ')}`,
        details: `Address: ${target.address}`,
      };
      return {
        ...c,
        isUnread: shouldCatchUp ? false : c.isUnread,
        lastContactedAt: shouldCatchUp ? nowIso : c.lastContactedAt,
        nextFollowUpDate: shouldCatchUp
          ? resolveCaughtUpFollowUpDate(c.nextFollowUpDate, 7)
          : c.nextFollowUpDate,
        sentProperties: updatedProps,
        activity: [actItem, ...c.activity],
      };
    });
  };

  const deleteSentProperty = (clientId: string, propertyId: string) => {
    applyAndSyncClientUpdate(clientId, (c) => {
      if (!c.sentProperties) return c;
      return {
        ...c,
        sentProperties: c.sentProperties.filter((p) => p.id !== propertyId),
      };
    });
  };

  const updateLastContactedDate = (
    clientId: string,
    dateIsoOrYmd: string,
    note?: string
  ): Promise<{ ok: boolean; error?: string }> => {
    const nowIso = new Date().toISOString();
    const touchedYmd = (dateIsoOrYmd || '').split('T')[0];
    const isTouchedTodayOrLater = Boolean(touchedYmd && touchedYmd >= getTodayYmd());
    let isoValue = dateIsoOrYmd;
    if (dateIsoOrYmd && !dateIsoOrYmd.includes('T')) {
      isoValue = new Date(`${dateIsoOrYmd}T12:00:00`).toISOString();
    }

    return applyAndSyncClientUpdate(clientId, (c) => {
      const actItem: ActivityLog = {
        id: `act-${Date.now()}`,
        timestamp: nowIso,
        type: 'note',
        summary: 'Last communication date updated',
        details: note || `Set communication date to ${touchedYmd}`,
      };
      return {
        ...c,
        isUnread: isTouchedTodayOrLater ? false : c.isUnread,
        lastContactedAt: isoValue,
        nextFollowUpDate: isTouchedTodayOrLater
          ? resolveCaughtUpFollowUpDate(c.nextFollowUpDate, 7)
          : c.nextFollowUpDate,
        activity: [actItem, ...c.activity],
      };
    });
  };

  const clearAllClients = () => {
    const idsToDelete = clientsRef.current.map((c) => c.id);
    idsToDelete.forEach((cid) => deletedClientIdsRef.current.add(cid));
    clientsRef.current = [];
    setClients([]);
    try {
      localStorage.setItem(storageKey, JSON.stringify([]));
      localStorage.setItem(migratedKey, '1');
      const backupPrefix = getRecreateBackupPrefix(userId);
      for (let i = localStorage.length - 1; i >= 0; i -= 1) {
        const k = localStorage.key(i);
        if (k && k.startsWith(backupPrefix)) {
          localStorage.removeItem(k);
        }
      }
    } catch {
      console.error('Failed to write to localStorage');
    }
    setHasUnsavedCriteria(false);
    setSelectedClientId(null);

    const canSyncCloud = Boolean(
      db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
    );
    if (canSyncCloud && idsToDelete.length > 0) {
      for (const cid of idsToDelete) {
        void deleteClientPdfsFromCloud(cid, userId).catch((err) => {
          console.error('Firestore PDF clear failed:', err);
        });
      }
      void clearUserClientsInFirestore(idsToDelete).catch((err) => {
        console.error('Firestore clear failed:', err);
      });
    }
  };

  const exportJSON = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(clients, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute(
      'download',
      `closer_crm_export_${new Date().toISOString().split('T')[0]}.json`
    );
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  const exportCSV = () => {
    const headers = [
      'First Name',
      'Last Name',
      'Full Name',
      'Phone',
      'Email',
      'Has 2nd Client',
      '2nd Client First Name',
      '2nd Client Last Name',
      '2nd Client Phone',
      '2nd Client Email',
      '2nd Client Relationship',
      'Type',
      'Stage',
      'Priority',
      'Expected Escrow Timeline',
      'Budget Min',
      'Budget Max',
      'Locations',
      'Next Follow Up',
      'Source',
    ];
    const rows = clients.map((c) => [
      `"${c.firstName || ''}"`,
      `"${c.lastName || ''}"`,
      `"${c.name}"`,
      `"${c.phone}"`,
      `"${c.email}"`,
      c.hasSecondaryContact ? 'Yes' : 'No',
      `"${c.secondaryContact?.firstName || ''}"`,
      `"${c.secondaryContact?.lastName || ''}"`,
      `"${c.secondaryContact?.phone || ''}"`,
      `"${c.secondaryContact?.email || ''}"`,
      `"${c.secondaryContact?.relationship || ''}"`,
      `"${c.type}"`,
      `"${c.stage}"`,
      `"${c.priority}"`,
      `"${getEscrowTimelineMeta(c.expectedEscrowTimeline)?.label || ''}"`,
      c.targetPriceMin,
      c.targetPriceMax,
      `"${c.locations.join(', ')}"`,
      `"${c.nextFollowUpDate}"`,
      `"${c.source}"`,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,' +
      [headers.join(','), ...rows.map((e) => e.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `closer_crm_contacts_${new Date().toISOString().split('T')[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const importJSON = (jsonString: string): boolean => {
    try {
      const parsed = JSON.parse(jsonString);
      if (Array.isArray(parsed)) {
        const validated: Client[] = parsed.map((c: any, idx: number) => {
          if (!c.firstName || !c.lastName) {
            const parts = (c.name || 'Client').trim().split(' ');
            c.firstName = c.firstName || parts[0] || 'Client';
            c.lastName = c.lastName || parts.slice(1).join(' ') || '';
          }
          c.id =
            typeof c.id === 'string' && /^[a-zA-Z0-9_\-]+$/.test(c.id)
              ? c.id
              : `c-${Date.now()}-${idx}`;
          c.name = formatClientDisplayName(c);
          c.source = normalizeLeadSource(c.source);
          c.expectedEscrowTimeline = isValidExpectedEscrowTimeline(c.expectedEscrowTimeline)
            ? c.expectedEscrowTimeline
            : undefined;
          c.locations = Array.isArray(c.locations) ? c.locations : [];
          c.activity = Array.isArray(c.activity) ? c.activity : [];
          c.tags = Array.isArray(c.tags) ? c.tags : [];
          c.targetPriceMin = typeof c.targetPriceMin === 'number' ? c.targetPriceMin : 0;
          c.targetPriceMax = typeof c.targetPriceMax === 'number' ? c.targetPriceMax : 0;
          c.preApproved = Boolean(c.preApproved);
          c.lastContactedAt = c.lastContactedAt || new Date().toISOString();
          c.nextFollowUpDate =
            c.nextFollowUpDate || new Date().toISOString().split('T')[0];
          c.createdAt = c.createdAt || new Date().toISOString();
          return c as Client;
        });

        clientsRef.current = validated;
        setClients(validated);
        localStorage.setItem(storageKey, JSON.stringify(validated));
        localStorage.setItem(migratedKey, '1');

        const canSyncCloud = Boolean(
          db && auth?.currentUser?.uid === userId && auth.currentUser.emailVerified
        );
        if (canSyncCloud) {
          void batchImportClientsInFirestore(validated, userId).catch((err) => {
            console.error('Firestore import failed:', err);
          });
        }
        return true;
      }
    } catch (e) {
      console.error('Import parse error:', e);
    }
    return false;
  };

  // Compute stats
  const todayStr = new Date().toISOString().split('T')[0];
  let overdueCount = 0;
  let dueTodayCount = 0;
  let newLeadsCount = 0;
  let activeClientsCount = 0;
  let totalPipelineValue = 0;
  let underContractValue = 0;
  let underContractCount = 0;

  clients.forEach((c) => {
    if (c.stage !== 'closed' && c.stage !== 'long_term_nurture') {
      activeClientsCount += 1;
      const avgPrice = (c.targetPriceMin + c.targetPriceMax) / 2;
      totalPipelineValue += avgPrice;
    }

    if (c.stage === 'new_lead') {
      newLeadsCount += 1;
    }

    if (c.stage === 'under_contract') {
      underContractCount += 1;
      underContractValue +=
        c.underContractDetails?.contractPrice ||
        (c.targetPriceMin + c.targetPriceMax) / 2;
    }

    if (c.stage !== 'closed') {
      if (c.nextFollowUpDate < todayStr) {
        overdueCount += 1;
      } else if (c.nextFollowUpDate === todayStr) {
        dueTodayCount += 1;
      }
    }
  });

  return (
    <CrmContext.Provider
      value={{
        clients,
        activeView,
        setActiveView,
        selectedClient,
        setSelectedClient,
        isAddModalOpen,
        setIsAddModalOpen,
        hasUnsavedCriteria,
        setHasUnsavedCriteria,
        unsavedCriteriaWarningTick,
        triggerUnsavedCriteriaWarning,
        searchQuery,
        setSearchQuery,
        brandColor,
        setBrandColor,
        addClient,
        updateClient,
        saveSellerProperty,
        deleteClient,
        updateStage,
        logActivity,
        rescheduleFollowUp,
        quickSnoozeFollowUp,
        completeFollowUp,
        toggleMilestone,
        toggleUnread,
        markAsRead,
        addSentProperty,
        updateSentProperty,
        updateSentPropertyStatus,
        deleteSentProperty,
        updateLastContactedDate,
        clearAllClients,
        exportJSON,
        exportCSV,
        importJSON,
        stats: {
          overdueCount,
          dueTodayCount,
          newLeadsCount,
          activeClientsCount,
          totalPipelineValue,
          estimatedCommission: totalPipelineValue * 0.02,
          underContractValue,
          underContractCount,
        },
      }}
    >
      {children}
    </CrmContext.Provider>
  );
};

export const useCrm = () => {
  const context = useContext(CrmContext);
  if (!context) {
    throw new Error('useCrm must be used within a CrmProvider');
  }
  return context;
};
