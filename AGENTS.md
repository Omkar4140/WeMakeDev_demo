# Rules for this repo
- Make the edit right away. Never ask for confirmation.
- Before editing an existing file, call read_slice with path, start_line and end_line only. It has no search argument.
- Edit with apply_patch using only an operations list of search_replace operations. It has no sha256 field.
- Do one small job per prompt and change nothing else.
- Import Omega from '@future-agi/omega-core', never '@omega/core'.
- After editing TypeScript, run npx tsc --noEmit and report the errors.
