import { describe, expect, it } from 'vitest';
import { PlayerEntry } from '../types/depth';
import { deriveSquad, ProposalHeader, resolveProposal, VoteEvent } from './squad';

const header: ProposalHeader = {
  id: 'p1', type: 'rerate', targetPlayerName: 'A Player', pos: 10, proposerId: 'u1', proposerName: 'U1',
  createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-04T00:00:00Z', currentValue: 80, proposedValue: 86,
  rationale: 'form', quorum: 3,
};
const vote = (user: string, at: number, choice: 'support' | 'challenge', counterValue: number): VoteEvent => ({
  id: `${user}-${at}`, proposalId: 'p1', memberId: user, memberName: user, choice, counterValue, timestamp: '', at,
});
const player: PlayerEntry = { id: 'x', name: 'A Player', pos: 10, rating: 80, secondary: false, status: 'active', lastReviewed: '' };
const selection = { starterAssignments: {}, positionOrders: {}, updatedAt: 0 };
const passing = [vote('u1', 10, 'support', 86), vote('u2', 20, 'support', 84), vote('u3', 30, 'challenge', 82)];

describe('shared vote replay', () => {
  it('stays open below quorum and counts only a member\'s latest vote', () => {
    const r = resolveProposal(header, [vote('u1', 10, 'support', 86), vote('u1', 20, 'support', 85), vote('u2', 30, 'support', 84)], []);
    expect(r.proposal.status).toBe('open');
    expect(r.proposal.votes).toHaveLength(2);
  });

  it('settles at the quorum vote and ignores later votes, whatever order they arrive in', () => {
    const r = resolveProposal(header, [vote('u1', 40, 'challenge', 50), ...[...passing].reverse()], []);
    expect(r.proposal.status).toBe('passed');
    expect(r.resolvedAtMs).toBe(30);
    expect(r.resolvedRating).toBe(84);
  });

  it('fails a debate the owner closes before quorum', () => {
    const r = resolveProposal({ ...header, closedAtMs: 15 }, passing, []);
    expect(r.proposal.status).toBe('failed');
    expect(r.proposal.votes).toHaveLength(1);
  });

  it('applies a passed result, but not over a later owner correction', () => {
    const r = resolveProposal(header, passing, []);
    expect(deriveSquad([player], selection, [r]).players[0]!.rating).toBe(84);
    expect(deriveSquad([{ ...player, rating: 70, updatedAt: 31 }], selection, [r]).players[0]!.rating).toBe(70);
  });

  it('adds a voted-in player once', () => {
    const r = resolveProposal({ ...header, type: 'add_player', targetPlayerName: 'New Cap' }, passing, []);
    const once = deriveSquad([player], selection, [r]).players;
    expect(once).toHaveLength(2);
    expect(deriveSquad(once, selection, [r]).players).toHaveLength(2);
  });
});
