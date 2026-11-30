/**
 * Firestore Security Rules Verification Spec ("Dirty Dozen" Payloads)
 * Covers /users/{userId}, /clients/{clientId}, and /sellerProperties/{clientId}.
 * Run against Firebase Emulator Suite (@firebase/rules-unit-testing) when testing locally.
 */

export const DIRTY_DOZEN_PAYLOAD_TESTS = [
  {
    name: '1. Unauthenticated read on /clients/{id} and /sellerProperties/{id}',
    auth: null,
    operation: 'get',
    path: 'sellerProperties/c-1',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '2. Cross-tenant get on another agent sellerProperty',
    auth: { uid: 'agent-b', email_verified: true },
    operation: 'get',
    path: 'sellerProperties/c-owned-by-a',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '3. Unfiltered list query on /sellerProperties',
    auth: { uid: 'agent-b', email_verified: true },
    operation: 'list',
    path: 'sellerProperties',
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '4. Owner spoofing on sellerProperties create',
    auth: { uid: 'agent-b', email_verified: true },
    operation: 'create',
    path: 'sellerProperties/c-spoof',
    payload: { clientId: 'c-spoof', ownerId: 'agent-a', address: '123 Main St' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '5. Unverified email write blocked',
    auth: { uid: 'agent-a', email_verified: false },
    operation: 'create',
    path: 'sellerProperties/c-unverified',
    payload: { clientId: 'c-unverified', ownerId: 'agent-a', address: '123 Main St' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '6. Shadow update injecting ghost key isAdmin on sellerProperties',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'update',
    path: 'sellerProperties/c-owned-by-a',
    payload: { isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '7. Reassigning ownerId or clientId on update blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'update',
    path: 'sellerProperties/c-owned-by-a',
    payload: { ownerId: 'agent-b' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '8. Client-spoofed createdAt timestamp blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'create',
    path: 'sellerProperties/c-bad-time',
    payload: { clientId: 'c-bad-time', ownerId: 'agent-a', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '9. Altering immutable createdAt on update blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'update',
    path: 'sellerProperties/c-owned-by-a',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '10. Invalid document ID character poisoning blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'create',
    path: 'sellerProperties/bad..id!!',
    payload: { clientId: 'bad..id!!', ownerId: 'agent-a' },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '11. Oversized cmaSummary > 6000 chars or criteriaNotes > 5000 chars blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'create',
    path: 'sellerProperties/c-huge-summary',
    payload: { clientId: 'c-huge-summary', ownerId: 'agent-a', cmaSummary: 'x'.repeat(6001) },
    expected: 'PERMISSION_DENIED',
  },
  {
    name: '12. Unbounded array > 25 cmaComps or > 20 locations blocked',
    auth: { uid: 'agent-a', email_verified: true },
    operation: 'create',
    path: 'sellerProperties/c-huge-comps',
    payload: {
      clientId: 'c-huge-comps',
      ownerId: 'agent-a',
      cmaComps: Array.from({ length: 30 }, (_, i) => ({ id: `comp-${i}`, address: '1 St', status: 'Sold', price: 100 })),
    },
    expected: 'PERMISSION_DENIED',
  },
];
