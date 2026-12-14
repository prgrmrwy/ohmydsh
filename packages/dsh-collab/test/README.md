# Isolated component probes

English · [简体中文](README.zh.md)

`npm test` runs unit, detached npm-pack and isolated sync-copy tests. For the two component suites and the official CLI composition, point `DSH_COLLAB_DEPENDENCY_ROOT` at a prepared DSH 0.3.0-rc.1 installation that contains the official Base dependencies. Use a compatible Node version. During the upgrade its isolated prefix was `spike/.upgrade030/bare`.

```sh
export DSH_COLLAB_DEPENDENCY_ROOT="$PWD/spike/.upgrade030/bare"
npm --workspace packages/dsh-collab run test:components
node packages/dsh-collab/test/official-composition.mjs
```

The component suites share one runtime module graph with the copied consumer. The official composition uses the release CLI with a temporary empty-bundle profile and explicit component rows. It checks the receipt, service ID, ledger bytes and lock release across two normal SIGTERM stops. The scripted model and session data are local, and the profile has no Web server.

The runner creates a temporary HOME/DSH_HOME, clears inherited credentials, starts only a Node test subprocess with ScriptedAdapter, and validates exact temporary paths before cleanup. No user session, external model, full DSH executable, webserver or daily profile is used. Credential backend initialization may create a new fixture-only browser auth secret; do not print or preserve it.

`component-seams.test.mjs` checks actual tool caller identity, idle/busy followup and physical JSONL reload. `controller-seams.test.mjs` resolves all runtime imports from one isolated graph and checks real service activation, P1→P2 selection persisted despite stale P1 header, fresh-Context official resolveAgent, real request tool schemas, read-only file and shell denial plus allowed controls, and actual never approval rejection.

The worktree case compiles four existing worktree-session source modules into the temporary fixture and installs their real recovery/guard functions from an agent/created hook. It uses a real throwaway Git repository/worktree. This is recovery/guard component coverage at official cold Agent publication, **not** a claim that the full worktree-session plugin's HTTP/archive/reconciliation assembly was installed. The fixture is removed with its owning temporary home.

## Historical 0.2.0-rc.2 shutdown probe

`released-host-seams.mjs` and the two JSON dependency recipes preserve the old-version evidence. The historical CLI fixture uses a separate exact installation:

```sh
mkdir -p spike/collab-host
cp packages/dsh-collab/test/support/host-dependencies.json spike/collab-host/package.json
npm install --prefix "$PWD/spike/collab-host" --registry=https://registry.npmjs.org --ignore-scripts --no-audit --no-fund
npm --workspace packages/collab-kernel run build
node packages/dsh-collab/test/released-host-seams.mjs
```

This invokes the unmodified official `lib/bin.js --profile probe` with a fresh empty-bundle profile, an isolated cwd and an environment whitelist. A native Cordis fixture owns the real kernel FileStore and registers its disposer; it defines no signal handlers or termination timers. The official `profile-boot-BZ2ZjNWi.js` owns SIGTERM and its 5000ms whole-tree budget. The budget case blocks a real accepted commit at fsync before SIGTERM. The outer 15s deadline is failure/cleanup only, never the budget oracle. Tests distinguish successful close from budget exit using markers and disk locks, since both official exits return code 0. Budget expiry and SIGKILL first check residual LOCKED state. Kernel-only mode recovers with ESRCH and exact lock identity; `--consumer` mode never unlocks manually: the production plugin in the next official process start clears the lock on its death proof, logs it and replays the ledger. Every child exit is collected and the owning temporary home removed. This is task 1.3's kernel/Host seam, not the final dsh-collab wrapper integration acceptance.

`test:host` chains the historical `released-host-seams.mjs --consumer` probe before `official-composition.mjs`. Run the target composition directly for DSH 0.3 evidence. The 0.2 consumer probe checks actual teardown and reopens the consumer after trusted lock recovery. The isolated sync test uses the repository's copying installer fixture, real tsdown builds and loaded copied bytes.

All error/turn completion outcomes must be asserted; AgentLoop contains driver errors, so `whenIdle()` alone is not a success oracle. No consumer acceptance scenario should be marked complete solely because these probes pass.
