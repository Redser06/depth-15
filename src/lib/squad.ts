/**
 * Pure squad logic shared by the local demo store and the shared (Firestore) store.
 *
 * In shared mode nobody writes a vote *result*. Members only append votes, and every
 * browser derives the same outcome by replaying them. Only the owner writes players.
 */
import { Gate2Entrant, PlayerEntry, Proposal, Province, RebaseSession, Vote, Comment } from '../types/depth';
import { evaluateProposal } from './consensusEngine';

export type VoteEvent = Vote & { at: number };

export type ProposalHeader = Omit<Proposal, 'votes' | 'comments' | 'status' | 'resolvedAt' | 'resolvedValue' | 'resolutionNote'> & {
  quorum: number;
  closedAtMs?: number;
};

export interface SharedSelection {
  starterAssignments: Record<string, number>;
  positionOrders: Record<number, string[]>;
  updatedAt: number;
}

export interface ResolvedProposal {
  proposal: Proposal;
  resolvedAtMs?: number;
  resolvedRating?: number;
  spread?: PlayerEntry['spread'];
}

const clean = (s: string) => s.toLowerCase().trim();

export function resolveProposal(header: ProposalHeader, events: VoteEvent[], comments: Comment[]): ResolvedProposal {
  const { quorum, closedAtMs, ...rest } = header;
  const base: Proposal = { ...rest, quorum, status: 'open', votes: [], comments };
  const ordered = events
    .filter((e) => closedAtMs === undefined || e.at <= closedAtMs)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));

  const latest = new Map<string, Vote>();
  // evaluateProposal takes a member count and uses half of it as quorum.
  const evaluate = () => evaluateProposal({ ...base, votes: [...latest.values()] }, quorum * 2);

  const finish = (at: number): ResolvedProposal => {
    const result = evaluate();
    const passed = result.status === 'passed';
    return {
      resolvedAtMs: at,
      resolvedRating: result.resolvedRating,
      spread: result.spread,
      proposal: {
        ...base,
        votes: [...latest.values()],
        status: passed ? 'passed' : 'failed',
        resolvedAt: new Date(at).toISOString(),
        resolvedValue: passed ? result.resolvedRating ?? (header.type === 'retire' ? 'retired' : header.proposedValue) : undefined,
        resolutionNote: result.status === 'open' ? `Closed by the owner before quorum. ${result.summary}` : result.summary,
      },
    };
  };

  for (const { at, ...vote } of ordered) {
    latest.set(vote.memberId, vote);
    if (evaluate().canResolve) return finish(at);
  }
  if (closedAtMs !== undefined) return finish(closedAtMs);
  return { proposal: { ...base, votes: [...latest.values()] } };
}

/**
 * Applies resolved proposals on top of the owner's stored squad. A result is skipped
 * for any record the owner has saved since, so a manual correction always sticks.
 */
export function deriveSquad(
  stored: PlayerEntry[],
  selection: SharedSelection,
  resolved: ResolvedProposal[],
): { players: PlayerEntry[]; starterAssignments: Record<string, number> } {
  let players = stored.map((p) => ({ ...p }));
  const starterAssignments = { ...selection.starterAssignments };
  const ordered = resolved
    .filter((r) => r.resolvedAtMs !== undefined)
    .sort((a, b) => a.resolvedAtMs! - b.resolvedAtMs! || a.proposal.id.localeCompare(b.proposal.id));

  for (const { proposal: prop, resolvedAtMs, resolvedRating, spread } of ordered) {
    const at = resolvedAtMs!;
    const name = clean(prop.targetPlayerName);
    const update = (match: (p: PlayerEntry) => boolean, change: (p: PlayerEntry) => Partial<PlayerEntry>) => {
      players = players.map((p) => (match(p) && at > (p.updatedAt ?? 0) ? { ...p, ...change(p) } : p));
    };
    const byName = (p: PlayerEntry) => clean(p.name) === name;
    const byNameAndPos = (p: PlayerEntry) => byName(p) && p.pos === prop.pos;

    if (prop.status === 'failed') {
      update(byNameAndPos, (p) => ({ isContested: true, disputeCount: (p.disputeCount ?? 0) + 1 }));
    } else if (prop.type === 'retire') {
      update(byName, () => ({ status: 'retired', statusReason: prop.rationale || 'Retired by group consensus' }));
      if (at > selection.updatedAt) {
        Object.keys(starterAssignments).forEach((k) => {
          if (clean(k) === name) delete starterAssignments[k];
        });
      }
    } else if (prop.type === 'transfer') {
      const province = (prop.province ?? prop.proposedValue ?? 'Other') as Province;
      update(byName, () => ({ province, lastReviewed: `Transferred to ${province}` }));
    } else if (prop.type === 'add_player') {
      const id = `p-prop-${prop.id}`;
      if (!players.some((p) => p.id === id)) {
        const rating = resolvedRating ?? (typeof prop.proposedValue === 'number' ? prop.proposedValue : 70);
        players.push({
          id,
          name: prop.targetPlayerName.trim(),
          pos: prop.pos,
          rating,
          secondary: false,
          province: prop.province ?? 'Leinster',
          uncapped: prop.uncapped ?? true,
          status: 'active',
          lastReviewed: 'Consensus Add',
          spread: spread ?? { min: rating, max: rating, stdDev: 0, voteCount: prop.votes.length },
          isContested: false,
          disputeCount: 0,
        });
      }
    } else if (prop.type === 'reorder' || prop.type === 'select_starter') {
      if (at > selection.updatedAt) starterAssignments[prop.targetPlayerName.trim()] = prop.pos;
    } else {
      const rating = resolvedRating ?? (typeof prop.proposedValue === 'number' ? prop.proposedValue : 75);
      update(byNameAndPos, (p) => ({
        rating,
        spread: spread ?? p.spread,
        isContested: false,
        lastReviewed: new Date(at).toLocaleDateString('en-IE', { month: 'short', year: 'numeric' }),
      }));
    }
  }

  return { players, starterAssignments };
}

/** The season re-base sign-off: attrition, then new entrants, then roll-over. */
export function applyRebase(players: PlayerEntry[], session: RebaseSession): PlayerEntry[] {
  let updated = [...players];
  Object.entries(session.gate1Attrition).forEach(([name, decision]) => {
    if (decision.action === 'keep') return;
    updated = updated.map((p) =>
      p.name.toLowerCase() === name.toLowerCase()
        ? {
            ...p,
            status: decision.action === 'retire' ? 'retired' : 'ineligible',
            statusReason: decision.reason ?? 'Season re-base attrition',
          }
        : p,
    );
  });

  session.gate2Entrants.forEach((entrant: Gate2Entrant) => {
    const exists = updated.some((p) => p.name.toLowerCase() === entrant.name.toLowerCase() && p.pos === entrant.pos);
    if (exists) return;
    updated.push({
      id: `p-${entrant.pos}-${entrant.name.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
      name: entrant.name,
      pos: entrant.pos,
      rating: entrant.rating,
      secondary: false,
      province: entrant.province,
      uncapped: entrant.uncapped,
      status: 'active',
      lastReviewed: '2026-27 Season Re-base',
      spread: { min: entrant.rating - 2, max: entrant.rating + 2, stdDev: 1.5, voteCount: 5 },
      isContested: false,
      disputeCount: 0,
    });
  });

  return updated.map((p) =>
    !p.rolledOver && p.status === 'active' ? { ...p, rolledOver: true, lastReviewed: '2026-27.0 Re-base' } : p,
  );
}
