#!/usr/bin/env python3
# The folders of Source/ from low to high: a file includes headers of its own folder and of folders earlier
# in this list, never of a later one. Main.cpp, directly in Source/, stands above them all.
#   python3 scripts/check-layers.py     exits 1 and names every include that points upward
import os
import re
import sys

LAYERS = ['Library', 'JSON', 'Utilities', 'Marine', 'Aviation', 'IO', 'Device', 'DSP', 'Tracking', 'Config',
          'DBMS', 'Web', 'Services', 'Delivery', 'Site', 'Application', 'Control']

root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'Source')
rank = {name: i for i, name in enumerate(LAYERS)}
problems = ['Source/%s is not in LAYERS' % d for d in sorted(os.listdir(root))
            if os.path.isdir(os.path.join(root, d)) and d not in rank]

sources, home = [], {}  # home: header name -> its folder; the include paths are flat, so a name is one file
for layer in LAYERS:
    for path, _, names in os.walk(os.path.join(root, layer)):
        for name in sorted(names):
            if name.endswith(('.h', '.hpp', '.cpp')):
                sources.append((layer, os.path.join(path, name)))
            if name.endswith(('.h', '.hpp')):
                if home.setdefault(name, layer) != layer:
                    problems.append('%s is in both %s and %s' % (name, home[name], layer))

for layer, path in sources:
    with open(path, errors='replace') as f:
        for include in re.findall(r'^\s*#\s*include\s+"([^"]+)"', f.read(), re.M):
            target = home.get(os.path.basename(include))
            if target and rank[target] > rank[layer]:
                problems.append('%s includes %s: %s is above %s' % (os.path.relpath(path, root), include, target, layer))

for p in problems:
    print(p)
print('Source layers: %d files, %s' % (len(sources), '%d problems' % len(problems) if problems else 'no include points upward'))
sys.exit(1 if problems else 0)
