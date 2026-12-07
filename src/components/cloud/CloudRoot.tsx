import React, { useEffect, useState } from 'react';
import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { onSnapshot } from 'firebase/firestore';
import { App } from '../../App';
import { Member } from '../../types/depth';
import { cloud } from '../../lib/cloud/firebase';
import { createGroup, groupDoc, isAdmin, joinGroup } from '../../lib/cloud/group';
import { useCloudStore } from '../../lib/cloud/useCloudStore';

const primary = 'w-full px-4 py-2.5 rounded-xl text-sm font-bold bg-[#0D6938] text-white cursor-pointer';

const Screen: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="min-h-screen flex items-center justify-center p-4 bg-[#F8FAF8] text-slate-900">
    <div className="w-full max-w-sm p-6 rounded-2xl bg-white border border-slate-200 shadow-sm space-y-4 text-center">
      <h1 className="text-xl font-black">🏉 Depth 15</h1>
      {children}
    </div>
  </div>
);

const Join: React.FC<{ user: User }> = ({ user }) => {
  const [code, setCode] = useState(() => new URLSearchParams(window.location.search).get('code') ?? '');
  const [admin, setAdmin] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    isAdmin(user.uid).then(setAdmin).catch(() => setAdmin(false));
  }, [user.uid]);

  const run = (action: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError('');
    action()
      .catch(() => setError(message))
      .finally(() => setBusy(false));
  };

  return (
    <Screen>
      {admin ? (
        <button type="button" className={primary} disabled={busy} onClick={() => run(() => createGroup(user), 'Set-up failed. Try again.')}>
          Set up the group
        </button>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => joinGroup(user, code), 'That invite code did not work.');
          }}
        >
          <input
            aria-label="Invite code"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-center font-mono uppercase"
            placeholder="Invite code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
          />
          <button type="submit" className={primary} disabled={busy || !code.trim()}>Join the group</button>
        </form>
      )}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      <p className="text-[11px] text-slate-500 break-all">Signed in as {user.email}. User ID: {user.uid}</p>
      <button type="button" className="text-xs underline cursor-pointer" onClick={() => void signOut(cloud().auth)}>Sign out</button>
    </Screen>
  );
};

const Group: React.FC<{ member: Member }> = ({ member }) => {
  const shared = useCloudStore(member);
  if (!shared.ready) return <Screen><p className="text-sm">Loading the squad…</p></Screen>;
  return (
    <App
      store={shared.store}
      shared={{
        inviteCode: shared.inviteCode,
        quorum: shared.quorum,
        savePlayers: shared.savePlayers,
        signOut: () => void signOut(cloud().auth),
      }}
    />
  );
};

export const CloudRoot: React.FC = () => {
  const [user, setUser] = useState<User | null>();
  const [member, setMember] = useState<Member | null>();
  const [error, setError] = useState('');

  useEffect(() => onAuthStateChanged(cloud().auth, (next) => {
    setMember(undefined);
    setUser(next);
  }), []);

  useEffect(() => {
    if (!user) return;
    return onSnapshot(
      groupDoc('members', user.uid),
      { includeMetadataChanges: true },
      (snap) => {
        // Wait for the server to accept a join: group data is unreadable until it has.
        if (snap.metadata.hasPendingWrites) return;
        setMember(snap.exists() ? ({ ...snap.data({ serverTimestamps: 'estimate' }), id: user.uid } as Member) : null);
      },
      () => setMember(null),
    );
  }, [user]);

  if (user === undefined || (user && member === undefined)) return <Screen><p className="text-sm">Loading…</p></Screen>;
  if (!user) {
    return (
      <Screen>
        <p className="text-sm text-slate-600">A private, invite-only squad debate.</p>
        <button
          type="button"
          className={primary}
          onClick={() => signInWithPopup(cloud().auth, new GoogleAuthProvider()).catch(() => setError('Sign-in did not complete.'))}
        >
          Sign in with Google
        </button>
        {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      </Screen>
    );
  }
  return member ? <Group member={member} /> : <Join user={user} />;
};
