// Security rules tests. Run: npm run test:rules (needs Java for the Firestore emulator).
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';

let env;
const as = (uid, name = uid) => env.authenticatedContext(uid, { name }).firestore();
const g = (db, ...path) => doc(db, 'groups', 'ireland', ...path);
const member = (name, role, code) => ({ name, initials: 'XX', role, color: '#000', ...(code && { code }) });
const proposal = (uid, extra = {}) => ({
  type: 'rerate', targetPlayerName: 'A', pos: 10, currentValue: 80, proposedValue: 85, rationale: 'r',
  proposerId: uid, proposerName: uid, quorum: 3, createdAt: serverTimestamp(), ...extra,
});
const vote = (uid, extra = {}) => ({ proposalId: 'p1', memberId: uid, memberName: uid, choice: 'support', at: serverTimestamp(), ...extra });

before(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-depth15', firestore: { rules: readFileSync('firestore.rules', 'utf8') } });
  await env.withSecurityRulesDisabled(async (ctx) => setDoc(doc(ctx.firestore(), 'admins', 'owner'), {}));
});
after(() => env.cleanup());

test('only an admin can set up the group', async () => {
  await assertFails(setDoc(g(as('eve')), { ownerUid: 'eve', quorum: 3 }));
  await assertFails(setDoc(doc(as('eve'), 'admins', 'eve'), {}));
  await assertSucceeds(setDoc(g(as('owner')), { ownerUid: 'owner', quorum: 3 }));
  await assertSucceeds(setDoc(g(as('owner'), 'private', 'invite'), { code: 'GOOD-CODE' }));
  await assertSucceeds(setDoc(g(as('owner'), 'members', 'owner'), member('owner', 'owner')));
});

test('joining needs the right code, your own name and the member role', async () => {
  await assertFails(setDoc(g(as('ann'), 'members', 'ann'), member('ann', 'member', 'WRONG')));
  await assertFails(setDoc(g(as('ann'), 'members', 'ann'), member('ann', 'owner', 'GOOD-CODE')));
  await assertFails(setDoc(g(as('ann'), 'members', 'ann'), member('owner', 'member', 'GOOD-CODE')));
  await assertSucceeds(setDoc(g(as('ann'), 'members', 'ann'), member('ann', 'member', 'GOOD-CODE')));
});

test('outsiders read nothing and members cannot see the invite code', async () => {
  await assertFails(getDoc(g(as('eve'), 'players', 'x')));
  await assertFails(getDoc(g(env.unauthenticatedContext().firestore())));
  await assertFails(getDoc(g(as('ann'), 'private', 'invite')));
});

test('only the owner writes the squad, selection, history and quorum', async () => {
  for (const path of [['players', 'x'], ['state', 'selection'], ['snapshots', 's']]) {
    await assertFails(setDoc(g(as('ann'), ...path), { rating: 99 }));
    await assertSucceeds(setDoc(g(as('owner'), ...path), { rating: 80 }));
  }
  await assertFails(updateDoc(g(as('ann')), { quorum: 1 }));
  await assertFails(updateDoc(g(as('owner')), { ownerUid: 'ann' }));
});

test('debates are signed as yourself with the group quorum', async () => {
  await assertFails(setDoc(g(as('ann'), 'proposals', 'bad'), proposal('ann', { quorum: 1 })));
  await assertFails(setDoc(g(as('ann'), 'proposals', 'bad'), proposal('owner')));
  const db = as('ann');
  const batch = writeBatch(db);
  batch.set(g(db, 'proposals', 'p1'), proposal('ann'));
  batch.set(g(db, 'votes', 'v1'), vote('ann'));
  await assertSucceeds(batch.commit());
});

test('votes cannot be forged, backdated, edited or deleted', async () => {
  await assertFails(setDoc(g(as('ann'), 'votes', 'v2'), vote('owner')));
  await assertFails(setDoc(g(as('ann'), 'votes', 'v2'), vote('ann', { at: new Date(0) })));
  await assertFails(setDoc(g(as('ann'), 'votes', 'v2'), vote('ann', { counterValue: 500 })));
  await assertFails(updateDoc(g(as('ann'), 'votes', 'v1'), { choice: 'challenge' }));
  await assertFails(deleteDoc(g(as('owner'), 'votes', 'v1')));
  await assertFails(setDoc(g(as('eve'), 'votes', 'v3'), vote('eve')));
});

test('only the owner closes a debate, and only once', async () => {
  await assertFails(updateDoc(g(as('ann'), 'proposals', 'p1'), { closedAt: serverTimestamp() }));
  await assertSucceeds(updateDoc(g(as('owner'), 'proposals', 'p1'), { closedAt: serverTimestamp() }));
  await assertFails(updateDoc(g(as('owner'), 'proposals', 'p1'), { closedAt: serverTimestamp() }));
});

test('a removed member loses access', async () => {
  await assertSucceeds(deleteDoc(g(as('owner'), 'members', 'ann')));
  await assertFails(getDoc(g(as('ann'), 'players', 'x')));
});
