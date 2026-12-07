/** Group set-up, joining and owner administration. */
import { User } from 'firebase/auth';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { Member } from '../../types/depth';
import { BASELINE_PLAYERS, IMMUTABLE_2025_SNAPSHOT } from '../../data/baseline2025';
import { cloud, GROUP_ID } from './firebase';

const COLOURS = ['#0D6938', '#1E3A5F', '#0369A1', '#047857', '#B45309', '#4338CA', '#9F1239'];

export const groupDoc = (...path: string[]) => doc(cloud().db, 'groups', GROUP_ID, ...path);
export const groupCollection = (name: string) => collection(cloud().db, 'groups', GROUP_ID, name);

function profile(user: User, role: Member['role']) {
  const name = user.displayName || user.email || 'Member';
  const initials = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const hash = [...user.uid].reduce((n, c) => n + c.charCodeAt(0), 0);
  return { name, initials, role, color: COLOURS[hash % COLOURS.length]!, joinedAt: serverTimestamp() };
}

export function newInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

export const isAdmin = async (uid: string) => (await getDoc(doc(cloud().db, 'admins', uid))).exists();

export const joinGroup = (user: User, code: string) =>
  setDoc(groupDoc('members', user.uid), { ...profile(user, 'member'), code: code.trim().toUpperCase() });

/** Safe to run again if an earlier attempt stopped part-way. */
export async function createGroup(user: User) {
  const group = await getDoc(groupDoc());
  if (!group.exists()) await setDoc(groupDoc(), { ownerUid: user.uid, quorum: 3 });

  const existing = await getDocs(query(groupCollection('players'), limit(1)));
  if (existing.empty) {
    const batch = writeBatch(cloud().db);
    BASELINE_PLAYERS.forEach((p) => batch.set(groupDoc('players', p.id), { ...p, updatedAt: 0 }));
    batch.set(groupDoc('snapshots', IMMUTABLE_2025_SNAPSHOT.id), IMMUTABLE_2025_SNAPSHOT);
    batch.set(groupDoc('private', 'invite'), { code: newInviteCode() });
    await batch.commit();
  }
  // The member record is written last: its presence marks set-up as complete.
  await setDoc(groupDoc('members', user.uid), profile(user, 'owner'));
}

export const rotateInviteCode = () => setDoc(groupDoc('private', 'invite'), { code: newInviteCode() });
export const setQuorum = (quorum: number) => updateDoc(groupDoc(), { quorum });
export const removeMember = (uid: string) => deleteDoc(groupDoc('members', uid));
