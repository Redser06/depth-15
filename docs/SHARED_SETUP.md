# Turning on the shared group

Without a Firebase config the app runs as the single-device demo, as before.

## One-off set-up

1. **Create a new Firebase project** for Depth 15 (the free Spark plan is enough).
   Do not reuse `rapid-prototyping-4134c` without checking it first: deploying
   `firestore.rules` replaces the rules for that project's whole default database.
2. In the new project: add a **Web app**, enable **Authentication > Google**, and create a **Firestore** database.
3. Under **Authentication > Settings > Authorised domains**, add `depth-15.web.app` and `depth-15.firebaseapp.com`.
4. Copy `.env.example` to `.env.production`, fill in the web app values and commit it.
5. Deploy the rules, always naming the project:

       npx firebase-tools deploy --only firestore:rules --project YOUR_NEW_PROJECT_ID

6. Merge to `main`. Hosting stays where it is and deploys as before.
7. Open the site, sign in, and copy the **User ID** shown. In the Firestore console create a
   collection `admins` with a document whose ID is that User ID (one field of any value).
8. Reload and press **Set up the group**. Send mates the invite link from **Squad Admin**.

## Who can do what

| Action | Member | Owner |
| --- | --- | --- |
| Raise debates, vote, comment | Yes | Yes |
| Edit, add or retire players directly; reorder ladders | No | Yes |
| Close a debate early, run the season re-base | No | Yes |
| Invite code, votes needed, remove members | No | Yes |

Votes are append-only. Each browser works out results by replaying them, so no member can write a result.
The Clubhouse Blog is still stored per device and is hidden in shared mode.

## Testing locally

    npm test              # unit tests
    npm run test:rules    # security rules, against the Firestore emulator (needs Java)
    npx firebase-tools emulators:start --project demo-depth15   # then, in another terminal:
    npm run dev:emulator

To set up the group locally, create the `admins` document in the emulator UI (http://localhost:4000).
