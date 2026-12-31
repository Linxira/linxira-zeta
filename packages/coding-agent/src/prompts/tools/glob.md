Glob files/dirs: `;`-separated paths or internal URLs (local://_.md, zeta://\**/_.md); default workspace root.
`gitignore` and `hidden` default true; ignored dotfiles need `gitignore: false`. Newest-first by directory; dirs end `/`.
Use for known or guessed file/dir names; content → `read`/`grep`. Results are workspace-relative paths.
{{#ifAny eagerDelegation hasFind}}
{{#if hasFind}}Behavior search → `find` while it is in your tool list; fall back to `grep`/`read` if it is unavailable.{{/if}}
{{#if eagerDelegation}}Multi-round discovery → {{#if scoutAvailable}}Task + scout{{else}}Task{{/if}}.{{/if}}
{{/ifAny}}
