#!/usr/bin/env python3
"""Export reviewable public source without Git history or ignored local files."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', required=True, type=Path, help='New directory outside the repository')
    parser.add_argument('--gitleaks', required=True, help='Path to an installed Gitleaks executable')
    parser.add_argument('--allow-license-proposal', action='store_true', help='Create a review export, not a publication-ready release')
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    output = args.output.resolve()
    if output == root or root in output.parents or output.exists():
        parser.error('Output must be a new directory outside the repository')
    scanner = shutil.which(args.gitleaks)
    if not scanner:
        parser.error('Gitleaks executable not found')
    draft = 'pending copyright-holder approval' in (root / 'LICENSE.md').read_text()
    if draft and not args.allow_license_proposal:
        parser.error('License is still a proposal; finalize it or explicitly request a review export')
    paths = subprocess.check_output(['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=root).decode().split('\0')
    files = []
    denied = {'.git', '.local', 'private', 'notes', 'scratch', 'exports', 'artifacts', 'node_modules', '.aws', '.codex', '.agents', 'logs', '__pycache__'}
    for name in sorted(set(filter(None, paths))):
        relative = Path(name)
        source = root / relative
        if not source.exists() and not source.is_symlink():
            continue
        sensitive = (any(p in denied for p in relative.parts)
                     or (relative.name.startswith('.env') and relative.name != '.env.example')
                     or relative.suffix in {'.pem', '.key', '.p12', '.pfx', '.dump', '.sqlite', '.sqlite3', '.tfvars'}
                     or relative.name in {'resources.json', 'deploy-vars.json', 'inventory.ini', 'known_hosts', 'cloud-init.json', 'cloud-init.yaml'}
                     or relative.name.startswith(('id_rsa', 'id_ed25519'))
                     or '.tfstate' in relative.name or relative.name.endswith(('.sql.gz', '.tfplan', '.bak'))
                     or str(relative).startswith('marketing/data/'))
        if sensitive or source.is_symlink() or any(p.is_symlink() for p in source.parents if p != root):
            parser.error(f'Unsafe publication path: {relative}')
        if source.is_file():
            files.append((relative, source))
    output.mkdir(parents=True, mode=0o700)
    snapshot = output / 'source'
    snapshot.mkdir()
    manifest = {}
    for relative, source in files:
        target = snapshot / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)
        manifest[str(relative)] = hashlib.sha256(target.read_bytes()).hexdigest()
    (output / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    failed = False
    for label, mode, target, extra in [('source', 'dir', snapshot, []), ('history', 'git', root, ['--log-opts=--all --full-history'])]:
        with (output / f'{label}.log').open('w') as log:
            result = subprocess.run([scanner, mode, str(target), *extra, '--redact', '--no-banner', '--no-color', '--report-format', 'json', '--report-path', str(output / f'{label}-findings.json')], stdout=log, stderr=subprocess.STDOUT)
        failed |= result.returncode != 0
    status = 'BLOCKED: scanner findings or error' if failed else ('REVIEW ONLY: license approval pending' if draft else 'Scans passed; complete the manual publication checklist')
    (output / 'STATUS.txt').write_text(status + '\nOnly source/ is the public candidate. Reports and Git history are not part of it.\n')
    print(f'{len(files)} files exported. {status}.')
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
