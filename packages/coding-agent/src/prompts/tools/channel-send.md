Proactive push to the remote IM channel (WeChat/Feishu/Telegram/Discord/QQ/Slack) that the user talks to through `zetacode serve`.

Call this when the remote user asked for a progress update, a task finished and
needs their attention, or something requires manual confirmation. Decide what is
worth pushing — NOT every tool output is forwarded. Working-tool output
(read/write/bash/…) is never sent automatically; only what you explicitly send
with this tool reaches the user.

- `text` is the message body. Keep it concise and self-contained. When `file`
  is also present it is the caption/comment sent alongside the file.
- `file` is a local path to a file to send. Relative paths resolve against the
  session cwd. At least one of `text` or `file` is required; omit `text` to send
  a file with no caption. `name` overrides the recipient-visible filename
  (defaults to the file's basename). Files must be regular files within the
  channel attachment size limit.
- File delivery is supported on QQ (OneBot v11), Feishu, Telegram, Discord and
  Slack. WeChat does not support outbound files and fails with an explicit
  unsupported error; do not retry it as text or pretend the file was sent.
- `to` defaults to the current turn's origin chat (the user who sent the last message).
- `instance` names one bot credential; use it when several bots run on the same
  platform. Defaults to the current turn's origin instance.
- `channel` selects a platform. Defaults to the current turn's origin platform;
  only set it when you must reach a user on a platform other than the one they
  messaged through. When a turn has several origins, name `instance`/`to`
  explicitly instead of relying on a default.
- Only available in a session hosted by `zetacode serve` with a live channel
  runtime. Standalone `zeta`/`zetacode` sessions never host IM adapters and
  reject this tool; guard calls with the result's `isError` flag.
