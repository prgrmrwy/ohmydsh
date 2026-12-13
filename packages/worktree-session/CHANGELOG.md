# Changelog

## 0.2.0 — 2026-12-13

- 运行体兼容范围改为 `>=0.3.0-rc.1 <0.4.0-0`。使用 DSH 0.2 的用户请保留上一版本。

## 0.1.2

- **Security:** bound Sessions now confine `apply_patch`. Its only argument is Codex patch text whose file headers resolve against the Session cwd (the source main checkout), and the guard previously let it through as an unaudited tool without path-like keys. Every `Add/Update/Delete File` and `Move to` target must now be an absolute path inside the managed worktree and passes the physical symlink containment; header-less patches and schema drift fail closed.
- Tools that move the Session cwd (`enter_worktree`, `exit_worktree`, `create_worktree`) are denied in bound Sessions.

## 0.1.1

- First-message official `@` references are part of the handoff payload: WS no longer refuses a draft with reference chips, the ordinary submit resolves and serializes them after binding, and the bound context maps file/folder reference paths onto the managed worktree instead of the main checkout.

## 0.1.0

- Initial Worktree Session Host and Web client bundle.
- Recoverable Git worktree, npm lean cache, local environment, status, promote and safe-clean operations.
- First-submit Worktree handoff for blank Git sessions.
