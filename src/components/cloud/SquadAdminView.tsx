import React, { useState } from 'react';
import { Member, PlayerEntry, PlayerStatus, Position, Province, PROVINCES } from '../../types/depth';
import { removeMember, rotateInviteCode, setQuorum } from '../../lib/cloud/group';

export interface SquadAdminProps {
  players: PlayerEntry[];
  positions: Position[];
  members: Member[];
  inviteCode: string;
  quorum: number;
  onSavePlayers: (players: PlayerEntry[]) => void;
  onAddPlayer: () => void;
}

const card = 'p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3';
const field = 'px-2 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700';
const button = 'px-3 py-1.5 rounded-lg text-xs font-bold bg-[#0D6938] text-white cursor-pointer disabled:opacity-40 disabled:cursor-default';

const PlayerEditor: React.FC<{ player: PlayerEntry; positions: Position[]; onSave: (p: PlayerEntry) => void }> = ({
  player,
  positions,
  onSave,
}) => {
  const [draft, setDraft] = useState<Partial<PlayerEntry>>({});
  const value = { ...player, ...draft };
  const set = (change: Partial<PlayerEntry>) => setDraft((d) => ({ ...d, ...change }));
  const dirty = Object.keys(draft).length > 0;
  const valid = value.name.trim() !== '' && value.rating >= 0 && value.rating <= 100;

  return (
    <li className="flex flex-wrap items-center gap-2 py-2 border-t border-slate-100 dark:border-slate-800">
      <input aria-label={`Name of ${player.name}`} className={`${field} flex-1 min-w-[10rem]`} value={value.name} onChange={(e) => set({ name: e.target.value })} />
      <select aria-label={`Position of ${player.name}`} className={field} value={value.pos} onChange={(e) => set({ pos: Number(e.target.value) })}>
        {positions.map((p) => (
          <option key={p.id} value={p.id}>{p.num} {p.abbr}</option>
        ))}
      </select>
      <input aria-label={`Rating of ${player.name}`} className={`${field} w-16`} type="number" min={0} max={100} value={value.rating} onChange={(e) => set({ rating: Number(e.target.value) })} />
      <select aria-label={`Province of ${player.name}`} className={field} value={value.province ?? 'Other'} onChange={(e) => set({ province: e.target.value as Province })}>
        {PROVINCES.map((p) => (
          <option key={p}>{p}</option>
        ))}
      </select>
      <select aria-label={`Status of ${player.name}`} className={field} value={value.status} onChange={(e) => set({ status: e.target.value as PlayerStatus })}>
        {['active', 'injured', 'ineligible', 'retired'].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <button
        type="button"
        className={button}
        disabled={!dirty || !valid}
        onClick={() => {
          onSave({ ...value, name: value.name.trim() });
          setDraft({});
        }}
      >
        Save
      </button>
    </li>
  );
};

export const SquadAdminView: React.FC<SquadAdminProps> = ({
  players,
  positions,
  members,
  inviteCode,
  quorum,
  onSavePlayers,
  onAddPlayer,
}) => {
  const [search, setSearch] = useState('');
  const [posId, setPosId] = useState(10);
  const query = search.trim().toLowerCase();
  const shown = players
    .filter((p) => (query ? p.name.toLowerCase().includes(query) : p.pos === posId))
    .sort((a, b) => b.rating - a.rating);

  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <section className={card}>
        <h2 className="font-black">Invite and voting</h2>
        <p className="text-xs">
          Invite link:{' '}
          <code className="font-bold break-all">{`${window.location.origin}/?code=${inviteCode}`}</code>
        </p>
        <button type="button" className={button} onClick={() => void rotateInviteCode()}>
          New invite code
        </button>
        <label className="flex items-center gap-2 text-xs">
          Votes needed to settle a new debate
          <input
            className={`${field} w-16`}
            type="number"
            min={1}
            max={50}
            value={quorum}
            onChange={(e) => {
              const next = Math.round(Number(e.target.value));
              if (next >= 1 && next <= 50) void setQuorum(next);
            }}
          />
        </label>
      </section>

      <section className={card}>
        <h2 className="font-black">Members ({members.length})</h2>
        <ul>
          {members.map((m) => (
            <li key={m.id} className="flex items-center justify-between py-1.5 text-xs">
              <span>{m.name} {m.role === 'owner' && '(owner)'}</span>
              {m.role !== 'owner' && (
                <button type="button" className="text-red-600 underline cursor-pointer" onClick={() => void removeMember(m.id)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
        <p className="text-[11px] text-slate-500">After removing someone, create a new invite code so they cannot rejoin.</p>
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="font-black flex-1">Players</h2>
          <input aria-label="Search players" className={field} placeholder="Search all positions" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select aria-label="Position to edit" className={field} value={posId} onChange={(e) => setPosId(Number(e.target.value))} disabled={Boolean(query)}>
            {positions.map((p) => (
              <option key={p.id} value={p.id}>{p.num}. {p.name}</option>
            ))}
          </select>
          <button type="button" className={button} onClick={onAddPlayer}>Add player</button>
        </div>
        <ul>
          {shown.map((p) => (
            <PlayerEditor key={p.id} player={p} positions={positions} onSave={(next) => onSavePlayers([next])} />
          ))}
        </ul>
      </section>
    </div>
  );
};
