#!/usr/bin/env python3
"""Reconcile this deployment through scw. Never adopts unrelated named resources."""
import argparse
import json
import os
import re
from pathlib import Path
import subprocess

parser = argparse.ArgumentParser()
parser.add_argument('--state-dir', required=True, type=Path, help='Private persistent local directory for SSH keys and resource IDs')
parser.add_argument('--dns-zone', required=True, help='Existing Scaleway DNS zone you control, e.g. example.com')
parser.add_argument('--dns-name', required=True, help='Relative A-record name, e.g. identity; use @ for the zone apex')
args = parser.parse_args()
zone_name = args.dns_zone.rstrip('.').lower()
record_name = '' if args.dns_name == '@' else args.dns_name.lower()
def valid_dns_name(value):
    return len(value) <= 253 and all(re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label) for label in value.split('.'))
if not valid_dns_name(zone_name) or '.' not in zone_name or (record_name and not valid_dns_name(record_name)):
    parser.error('Supply a valid DNS zone and relative record name')
domain_name = f'{record_name}.{zone_name}' if record_name else zone_name
if not valid_dns_name(domain_name):
    parser.error('Combined domain name is invalid')
os.umask(0o077)
state = args.state_dir.resolve()
state.mkdir(parents=True, exist_ok=True, mode=0o700)
zone = 'fr-par-1'
name = 'identitybox'

def scw(*argv):
    result = subprocess.run(['scw', *argv, '-o', 'json'], capture_output=True, text=True)
    if result.returncode:
        # Do not echo arguments: cloud-init contains a private host key.
        raise RuntimeError(result.stderr or result.stdout)
    value = json.loads(result.stdout)
    if isinstance(value, dict):
        for wrapper in ['server', 'security_group', 'rule']:
            if wrapper in value and isinstance(value[wrapper], dict) and 'id' not in value:
                return value[wrapper]
    return value

def unique(items, label):
    if len(items) > 1:
        raise RuntimeError('Ambiguous resources: ' + label)
    return items[0] if items else None

servers = scw('instance', 'server', 'list', f'name={name}', f'zone={zone}')
server = unique([s for s in servers if s['name'] == name], name)
manifest_path = state / 'resources.json'
manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
if manifest.get('domain') and manifest['domain'] != domain_name:
    raise RuntimeError('Requested domain differs from private deployment state; inspect explicitly')
if server and server['id'] != manifest.get('server_id'):
    raise RuntimeError('Existing identitybox server not owned by this state. Inspect/import explicitly.')
key = state / 'deploy_ed25519'
host_key = state / 'host_ed25519'
for path in [key, host_key]:
    if not path.exists():
        if server:
            raise RuntimeError('Missing pinned keys for existing server; restore state directory securely.')
        subprocess.run(['ssh-keygen', '-q', '-t', 'ed25519', '-N', '', '-C', 'identitybox-production', '-f', str(path)], check=True)
ssh_keys = scw('iam', 'ssh-key', 'list')
public_key = key.with_suffix('.pub').read_text().strip()
matching = [k for k in ssh_keys if k['name'] == 'identitybox-deploy']
ssh_key = unique(matching, 'SSH key')
if ssh_key and ssh_key['public_key'].split()[:2] != public_key.split()[:2]:
    raise RuntimeError('Existing SSH key differs; refusing to rotate it')
if not ssh_key:
    ssh_key = scw('iam', 'ssh-key', 'create', 'name=identitybox-deploy', f'public-key=@{key}.pub')
group = unique(scw('instance', 'security-group', 'list', 'name=identitybox', f'zone={zone}'), 'security group')
if not group:
    group = scw('instance', 'security-group', 'create', 'name=identitybox', 'inbound-default-policy=drop', 'outbound-default-policy=accept', 'stateful=true', f'zone={zone}')
if group['inbound_default_policy'] != 'drop':
    raise RuntimeError('Unexpected inbound policy; inspect manually')
rules = scw('instance', 'security-group', 'list-rules', f"security-group-id={group['id']}", f'zone={zone}')
for port in [22, 80, 443]:
    if not any(r['direction'] == 'inbound' and r['action'] == 'accept' and r['protocol'] == 'TCP' and r.get('dest_port_from') == port and r.get('ip_range') == '0.0.0.0/0' for r in rules):
        scw('instance', 'security-group', 'create-rule', f"security-group-id={group['id']}", 'protocol=TCP', 'direction=inbound', 'action=accept', f'dest-port-from={port}', 'ip-range=0.0.0.0/0', f'zone={zone}')
if not server:
    cloud_init = state / 'cloud-init.json'
    cloud_init.write_text('#cloud-config\n' + json.dumps({
        'ssh_pwauth': False,
        'disable_root': False,
        'ssh_authorized_keys': [public_key],
        'ssh_keys': {'ed25519_private': host_key.read_text(), 'ed25519_public': host_key.with_suffix('.pub').read_text().strip()},
    }))
    server = scw('instance', 'server', 'create', 'name=identitybox', 'image=ubuntu_noble', 'type=DEV1-S', 'root-volume=local:20GB', 'ip=new', f"security-group-id={group['id']}", 'tags.0=identitybox', 'tags.1=production', f'cloud-init=@{cloud_init}', f'zone={zone}')
    manifest.update(server_id=server['id'], zone=zone, security_group_id=group['id'], ssh_key_id=ssh_key['id'])
    manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
    cloud_init.unlink()
if server['commercial_type'] != 'DEV1-S' or server['security_group']['id'] != group['id']:
    raise RuntimeError('Unexpected machine configuration; inspect manually')
scw('instance', 'server', 'update', server['id'], 'protected=true', f'zone={zone}')
server = scw('instance', 'server', 'get', server['id'], f'zone={zone}')
if server['state'] == 'stopped':
    scw('instance', 'server', 'start', server['id'], f'zone={zone}')
ip = (server.get('public_ip') or next(p for p in server['public_ips'] if p.get('family') == 'inet'))['address']
records = scw('dns', 'record', 'list', zone_name, f'name={record_name}')
if any(r['type'] in ['AAAA', 'CNAME'] for r in records):
    raise RuntimeError('Conflicting DNS records; refusing to replace')
if not any(r['type'] == 'A' and r['data'] == ip for r in records):
    scw('dns', 'record', 'set', zone_name, f'name={record_name}', 'type=A', f'values.0={ip}', 'ttl=300')
manifest.update(ipv4=ip, domain=domain_name, project_id=server['project'])
manifest_path.write_text(json.dumps(manifest, indent=2) + '\n')
host_public = ' '.join(host_key.with_suffix('.pub').read_text().split()[:2])
(state / 'known_hosts').write_text(f'{ip} {host_public}\n')
(state / 'inventory.ini').write_text(f'[production]\n{ip} ansible_user=root ansible_ssh_private_key_file={key}\n')
print(json.dumps(manifest, indent=2))
