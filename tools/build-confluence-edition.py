#!/usr/bin/env python3
"""Generate the Confluence-only edition of Stare Decisis from this codebase.

The Marketplace only accepts a free app whose compatibility does not make one product "required" for
another, and Forge lints API calls statically, so the Confluence-only edition cannot simply switch Jira
off at runtime. It is generated instead:

  * src/jira.js is replaced by tools/editions/confluence/jira.js (same exports, no Jira calls)
  * the Jira modules, triggers, scopes, compatibility and resource are removed from the manifest
  * everything else is copied unchanged, including the build step and the model assets (manual packaging)

After generating: npm install && npm run build && npm test, then forge lint and forge deploy from the edition folder.

Usage:  python3 tools/build-confluence-edition.py ../stare-decisis-confluence
The target must already be a registered Forge app (forge create): its app id is kept.
"""
import re
import shutil
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent

if len(sys.argv) != 2:
    sys.exit(__doc__)
out = Path(sys.argv[1]).resolve()
target_manifest = out / 'manifest.yml'
if not target_manifest.exists():
    sys.exit(f'{out} is not a Forge app (no manifest.yml). Register it with `forge create` first.')

app_id = re.search(r'^\s*id: (ari:cloud:ecosystem::app/[\w-]+)', target_manifest.read_text(), re.M).group(1)

# 1. code, tests, evaluation data and docs
for name in ('src', 'resources', 'test', 'eval'):
    shutil.rmtree(out / name, ignore_errors=True)
    shutil.copytree(root / name, out / name, ignore=shutil.ignore_patterns('node_modules'))
for name in ('package.json', 'package-lock.json', 'README.md', 'EVAL.md', 'PRIVACY.md', 'TERMS.md', 'SECURITY.md', '.gitignore', 'build.mjs'):
    if (root / name).exists():
        shutil.copy2(root / name, out / name)
# the bundled embedding model and runtime (the app uses manual packaging; `npm run build` assembles ./out from these)
shutil.rmtree(out / 'assets', ignore_errors=True)
shutil.copytree(root / 'assets', out / 'assets')
shutil.copy2(root / 'tools/editions/confluence/jira.js', out / 'src/jira.js')
(out / 'src/frontend/issue.jsx').unlink(missing_ok=True)
pkg = (out / 'package.json').read_text().replace('"name": "stare-decisis"', '"name": "stare-decisis-confluence"')
(out / 'package.json').write_text(pkg)

# 2. manifest
m = (root / 'manifest.yml').read_text()
m = m.replace('ari:cloud:ecosystem::app/381760a4-be77-4c7b-97ba-4db29d17040d', app_id)
m = re.sub(r'  jira:issuePanel:\n(?:    .*\n|\n)+?(?=  jira:issueContext:)', '', m)
m = re.sub(r'  jira:issueContext:\n(?:    .*\n|\n)+?(?=  # Select a sentence)', '', m)
m = m.replace('    - key: issue-props\n      handler: index.issueContextProperties\n', '')
m = re.sub(r'  jira:workflowValidator:\n(?:    .*\n|      .*\n)+?(?=  scheduledTrigger:)', '', m)
m = re.sub(r'    - key: precedent-jira-events\n      function: on-jira\n      events:\n(?:        - .*\n)+', '', m)
m = m.replace('        - avi:jira:deleted:issue\n', '')
m = m.replace('    - key: on-jira\n      handler: index.onJiraEvent\n', '')
for scope in ('read:jira-work', 'write:jira-work', 'read:graph:issue:jira'):
    m = m.replace(f'    - {scope}\n', '')
m = re.sub(r'  compatibility:\n    confluence:\n      required: true\n    jira:\n      required: false\n', '', m)
m = m.replace('  - key: issue\n    path: src/frontend/issue.jsx\n', '')
m = m.replace('Remembers what your teams decided and warns when new work contradicts it.',
              'Remembers what your teams decided in Confluence and warns when new pages contradict it.')
leftover = [ln for ln in m.splitlines() if re.search(r'jira', ln, re.I) and not ln.lstrip().startswith(('description:', '- '))]
if leftover:
    sys.exit('Jira references remain in the edition manifest:\n' + '\n'.join(leftover))
target_manifest.write_text(m)
print(f'Confluence edition written to {out} (app id {app_id})')
