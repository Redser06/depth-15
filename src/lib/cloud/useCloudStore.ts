/**
 * The shared store. It has the same shape as the local demo store, with the shared
 * records (players, debates, votes, members, history) read from and written to Firestore.
 * View preferences and the owner's in-progress re-base draft stay on the device.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { DocumentData, onSnapshot, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, doc } from 'firebase/firestore';
import { Comment, Member, PlayerEntry, Proposal, Province, Snapshot } from '../../types/depth';
import { POSITIONS } from '../../data/baseline2025';
import { useDepthStore } from '../store';
import { applyRebase, deriveSquad, ProposalHeader, resolveProposal, SharedSelection, VoteEvent } from '../squad';
import { groupPlayersByPosition } from '../depthCalc';
import { resolveStartingXV } from '../selectionRules';
import { PersistenceNotice } from '../localPersist';
import { cloud } from './firebase';
import { groupCollection, groupDoc } from './group';

const toMs = (value: unknown): number =>
  value instanceof Timestamp ? value.toMillis() : typeof value === 'number' ? value : 0;

const OWNER_ONLY = 'Only the group owner can change the squad directly. Raise a debate to put it to a vote.';

export function useCloudStore(member: Member) {
  const local = useDepthStore();
  const isOwner = member.role === 'owner';

  const [data, setData] = useState<Record<string, DocumentData[] | undefined>>({});
  const [group, setGroup] = useState<{ quorum: number }>();
  const [inviteCode, setInviteCode] = useState('');
  const [notice, setNotice] = useState<PersistenceNotice | null>(null);

  const fail = useCallback((error: unknown) => {
    console.error(error);
    setNotice({ level: 'error', message: 'That change could not be saved to the group. Check your connection and try again.' } as PersistenceNotice);
  }, []);
  const denyMember = useCallback(() => setNotice({ level: 'warning', message: OWNER_ONLY } as PersistenceNotice), []);

  useEffect(() => {
    const names = ['players', 'proposals', 'votes', 'comments', 'members', 'snapshots', 'state'];
    const stops = names.map((name) =>
      onSnapshot(
        groupCollection(name),
        (snap) =>
          setData((current) => ({
            ...current,
            [name]: snap.docs.map((d) => ({ ...d.data({ serverTimestamps: 'estimate' }), id: d.id })),
          })),
        fail,
      ),
    );
    stops.push(onSnapshot(groupDoc(), (snap) => setGroup(snap.data() as { quorum: number }), fail));
    if (isOwner) stops.push(onSnapshot(groupDoc('private', 'invite'), (snap) => setInviteCode(snap.data()?.code ?? ''), fail));
    return () => stops.forEach((stop) => stop());
  }, [isOwner, fail]);

  const ready = Boolean(group && data.players && data.proposals && data.votes && data.comments && data.members && data.snapshots && data.state);

  const resolved = useMemo(() => {
    const votes = (data.votes ?? []).map((v) => ({ ...v, at: toMs(v.at), timestamp: new Date(toMs(v.at)).toISOString() }) as unknown as VoteEvent);
    const comments = (data.comments ?? [])
      .map((c) => ({ ...c, at: toMs(c.at), timestamp: new Date(toMs(c.at)).toISOString() }) as unknown as Comment & { at: number })
      .sort((a, b) => a.at - b.at);

    return (data.proposals ?? [])
      .map((p) => {
        const { createdAt, closedAt, ...rest } = p;
        const created = toMs(createdAt);
        const header = {
          ...rest,
          createdAt: new Date(created).toISOString(),
          expiresAt: new Date(created + 72 * 3600 * 1000).toISOString(),
          closedAtMs: closedAt ? toMs(closedAt) : undefined,
        } as unknown as ProposalHeader;
        return resolveProposal(
          header,
          votes.filter((v) => v.proposalId === header.id),
          comments.filter((c) => c.proposalId === header.id),
        );
      })
      .sort((a, b) => b.proposal.createdAt.localeCompare(a.proposal.createdAt));
  }, [data.proposals, data.votes, data.comments]);

  const selection: SharedSelection = useMemo(() => {
    const stored = data.state?.find((d) => d.id === 'selection');
    return {
      starterAssignments: stored?.starterAssignments ?? {},
      positionOrders: stored?.positionOrders ?? {},
      updatedAt: toMs(stored?.updatedAt),
    };
  }, [data.state]);

  const { players, starterAssignments } = useMemo(() => {
    const stored = (data.players ?? []).map((p) => ({ ...p, updatedAt: toMs(p.updatedAt) }) as unknown as PlayerEntry);
    return deriveSquad(stored, selection, resolved);
  }, [data.players, selection, resolved]);

  const positionOrders = selection.positionOrders;

  const resolvedSelection = useMemo(() => {
    const grouped = groupPlayersByPosition(players, POSITIONS);
    Object.entries(positionOrders).forEach(([posId, order]) => {
      const rank = new Map(order.map((id, i) => [id, i]));
      grouped[Number(posId)] = [...(grouped[Number(posId)] ?? [])].sort((a, b) => (rank.get(a.id) ?? 999) - (rank.get(b.id) ?? 999));
    });
    return resolveStartingXV(grouped, POSITIONS, starterAssignments);
  }, [players, positionOrders, starterAssignments]);

  const proposals = useMemo(() => resolved.map((r) => r.proposal), [resolved]);
  const members = useMemo(() => (data.members ?? []) as unknown as Member[], [data.members]);
  const snapshots = useMemo(
    () => [...((data.snapshots ?? []) as unknown as Snapshot[])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [data.snapshots],
  );

  // ---- Everyone ----
  const addVoteTo = useCallback(
    (batch: ReturnType<typeof writeBatch>, proposalId: string, choice: 'support' | 'challenge', counterValue?: number, rationale?: string) => {
      batch.set(doc(groupCollection('votes')), {
        proposalId,
        memberId: member.id,
        memberName: member.name,
        choice,
        counterValue,
        rationale,
        at: serverTimestamp(),
      });
    },
    [member],
  );

  const createProposal = useCallback(
    (input: {
      type: Proposal['type'];
      targetPlayerName: string;
      pos: number;
      currentValue: number | string;
      proposedValue: number | string;
      rationale: string;
      province?: Province;
      uncapped?: boolean;
    }) => {
      const ref = doc(groupCollection('proposals'));
      const batch = writeBatch(cloud().db);
      batch.set(ref, { ...input, proposerId: member.id, proposerName: member.name, quorum: group!.quorum, createdAt: serverTimestamp() });
      addVoteTo(batch, ref.id, 'support', typeof input.proposedValue === 'number' ? input.proposedValue : undefined, 'Proposer initial position');
      batch.commit().catch(fail);
    },
    [member, group, addVoteTo, fail],
  );

  const castVote = useCallback(
    (proposalId: string, choice: 'support' | 'challenge', counterValue?: number, rationale?: string) => {
      const prop = proposals.find((p) => p.id === proposalId);
      if (!prop || prop.status !== 'open') return;
      const fallback = choice === 'challenge' ? prop.currentValue : prop.proposedValue;
      const value = counterValue ?? (typeof fallback === 'number' ? fallback : choice === 'challenge' ? 70 : undefined);
      const batch = writeBatch(cloud().db);
      addVoteTo(batch, proposalId, choice, value, rationale);
      batch.commit().catch(fail);
    },
    [proposals, addVoteTo, fail],
  );

  const addComment = useCallback(
    (proposalId: string, text: string) => {
      if (!text.trim()) return;
      setDoc(doc(groupCollection('comments')), {
        proposalId,
        memberId: member.id,
        memberName: member.name,
        text: text.trim(),
        at: serverTimestamp(),
      }).catch(fail);
    },
    [member, fail],
  );

  // ---- Owner only (also enforced by firestore.rules) ----
  const savePlayers = useCallback(
    (changed: PlayerEntry[]) => {
      if (!isOwner) return denyMember();
      const batch = writeBatch(cloud().db);
      changed.forEach((p) => batch.set(groupDoc('players', p.id), { ...p, updatedAt: serverTimestamp() }));
      batch.commit().catch(fail);
    },
    [isOwner, denyMember, fail],
  );

  const saveSelection = useCallback(
    (assignments: Record<string, number>, orders: Record<number, string[]>) => {
      if (!isOwner) return denyMember();
      setDoc(groupDoc('state', 'selection'), {
        starterAssignments: assignments,
        positionOrders: orders,
        updatedAt: serverTimestamp(),
      }).catch(fail);
    },
    [isOwner, denyMember, fail],
  );

  const reorderPositionLadder = useCallback(
    (posId: number, ids: string[]) => {
      const top = players.find((p) => p.id === ids[0] && p.pos === posId);
      saveSelection(top ? { ...starterAssignments, [top.name]: posId } : starterAssignments, { ...positionOrders, [posId]: ids });
    },
    [players, starterAssignments, positionOrders, saveSelection],
  );

  const assignPlayerStarter = useCallback(
    (name: string, posId: number) => saveSelection({ ...starterAssignments, [name]: posId }, positionOrders),
    [starterAssignments, positionOrders, saveSelection],
  );

  const transferPlayer = useCallback(
    (playerName: string, province: Province, notes?: string) => {
      const name = playerName.toLowerCase().trim();
      savePlayers(
        players
          .filter((p) => p.name.toLowerCase().trim() === name)
          .map((p) => ({ ...p, province, lastReviewed: notes?.trim() ? `Transfer: ${notes.trim()}` : `Transferred to ${province}` })),
      );
    },
    [players, savePlayers],
  );

  const addPlayer = useCallback(
    (input: { name: string; pos: number; rating: number; province: Province; uncapped?: boolean; secondary?: boolean; notes?: string }) => {
      savePlayers([
        {
          id: doc(groupCollection('players')).id,
          name: input.name.trim(),
          pos: input.pos,
          rating: input.rating,
          secondary: input.secondary ?? false,
          province: input.province,
          uncapped: input.uncapped ?? true,
          status: 'active',
          lastReviewed: input.notes?.trim() || '2026 Breakthrough Entrant',
          spread: { min: Math.max(45, input.rating - 2), max: Math.min(99, input.rating + 2), stdDev: 1.2, voteCount: 1 },
          isContested: false,
          disputeCount: 0,
        },
      ]);
    },
    [savePlayers],
  );

  const manuallyResolveProposal = useCallback(
    (proposalId: string) => {
      updateDoc(groupDoc('proposals', proposalId), { closedAt: serverTimestamp() }).catch(fail);
    },
    [fail],
  );

  const completeRebaseSignoff = useCallback(
    (title: string, notes?: string) => {
      if (!isOwner) return denyMember();
      const updated = applyRebase(players, local.rebaseSession);
      const inactive = new Set(
        updated.filter((p) => p.status === 'retired' || p.status === 'ineligible').map((p) => p.name.toLowerCase().trim()),
      );
      savePlayers(updated);
      saveSelection(
        Object.fromEntries(Object.entries(starterAssignments).filter(([name]) => !inactive.has(name.toLowerCase().trim()))),
        positionOrders,
      );
      const ref = doc(groupCollection('snapshots'));
      setDoc(ref, {
        id: ref.id,
        version: '2026-27.0',
        title: title || '2026-27 Official Season Consensus',
        createdAt: new Date().toISOString(),
        createdBy: member.name,
        players: updated,
        notes: notes || 'Published after 4-gate season re-base with full group sign-off.',
      }).catch(fail);
      local.completeRebaseSignoff(title, notes); // closes the on-device draft
    },
    [isOwner, denyMember, players, local, starterAssignments, positionOrders, savePlayers, saveSelection, member, fail],
  );

  return {
    ready,
    quorum: group?.quorum ?? 3,
    inviteCode,
    savePlayers,
    store: {
      ...local,
      players,
      proposals,
      snapshots,
      members,
      activeMember: member,
      groupCode: inviteCode,
      starterAssignments,
      positionOrders,
      resolvedSelection,
      persistenceNotice: notice,
      dismissPersistenceNotice: () => setNotice(null),
      createProposal,
      castVote,
      addComment,
      manuallyResolveProposal,
      reorderPositionLadder,
      assignPlayerStarter,
      transferPlayer,
      addPlayer,
      completeRebaseSignoff,
    },
  };
}
