#!/usr/bin/env python3
"""Offline governance controls. Integrity is not a security certification."""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess
import sys
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[2]
DOCS = ['AGENTS.md', 'GOVERNANCE.md', 'ARCHITECTURE.md', 'FEATURE_REGISTRY.md',
        'SECURITY.md', 'RECOVERY.md', 'CHANGELOG.md', 'TESTING.md',
        'DEPENDENCIES.md', 'DEPLOYMENT.md', 'RUNBOOK.md']
STATUSES = {'verified', 'implemented_unverified', 'planned', 'blocked', 'failed'}

def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def safe_path(root, relative):
    p = pathlib.PurePosixPath(relative)
    if not relative or p.is_absolute() or '..' in p.parts or '\\' in relative:
        raise ValueError('Unsafe artifact path')
    target = root.joinpath(*p.parts)
    for ancestor in [target, *target.parents]:
        if ancestor == root.parent:
            break
        if ancestor.is_symlink():
            raise ValueError('Symlink artifact rejected')
    target.resolve().relative_to(root.resolve())
    return target

def validate(root=ROOT):
    errors = []
    for name in DOCS:
        if not (root/name).is_file() or (root/name).stat().st_size < 80:
            errors.append('Missing or empty document: '+name)
    mandates = list((root/'governance/mandates').glob('*.json'))
    if not mandates:
        errors.append('No mandate')
    seen = set()
    for file in mandates:
        m = json.loads(file.read_text())
        for key in ['id','version','date','scope','excluded','milestones','acceptance','risks','rollback','review']:
            if not m.get(key): errors.append(file.name+': missing '+key)
        if not re.fullmatch(r'NEACEA-GSR-\d{8}-\d{3}',m.get('id','')):
            errors.append('Invalid mandate ID')
        if m.get('id') in seen: errors.append('Duplicate mandate ID')
        seen.add(m.get('id'))
        for milestone in m.get('milestones',[]):
            if milestone.get('status') not in STATUSES:
                errors.append('Invalid milestone status')
    registry = json.loads((root/'governance/features.json').read_text())
    ids = set()
    for feature in registry:
        if feature['id'] in ids: errors.append('Duplicate feature ID')
        ids.add(feature['id'])
        for ref in feature['sources']+feature['tests']:
            if not safe_path(root,ref).is_file(): errors.append('Missing reference: '+ref)
    return errors

def manifest(directory, commit, mandate):
    directory = directory.resolve()
    files=[]
    for p in sorted(directory.rglob('*')):
        if p.is_symlink(): raise ValueError('Symlink artifact rejected')
        if p.is_file():
            files.append({'path':p.relative_to(directory).as_posix(),'bytes':p.stat().st_size,'sha256':sha(p)})
    if not files: raise ValueError('No artifacts')
    if not re.fullmatch('[a-f0-9]{40}',commit): raise ValueError('Exact Git commit required')
    return {'schema_version':1,'mandate_id':mandate,'created_at':datetime.now(timezone.utc).isoformat(),
            'git_commit':commit,'security_certification':False,'files':files}

def verify(directory, record):
    if record.get('schema_version')!=1 or not record.get('files'):
        raise ValueError('Invalid or empty manifest')
    expected=set()
    for entry in record['files']:
        p=safe_path(directory,entry['path'])
        if entry['path'] in expected: raise ValueError('Duplicate artifact')
        expected.add(entry['path'])
        if not p.is_file() or p.stat().st_size!=entry['bytes'] or sha(p)!=entry['sha256']:
            raise ValueError('Artifact mismatch: '+entry['path'])
    actual=set()
    for p in directory.rglob('*'):
        if p.is_symlink(): raise ValueError('Symlink artifact rejected')
        if p.is_file(): actual.add(p.relative_to(directory).as_posix())
    if actual!=expected: raise ValueError('Unlisted or missing artifacts')
    return True

def gate(record):
    # Fail closed. A hash, a passing test, or a self-review is never approval.
    reasons=[]
    required=['functional','regression','build','secret_scan','dependencies','migration_review','documentation','independent_review','restore_drill']
    for key in required:
        check=record.get('checks',{}).get(key,{})
        if check.get('status')!='passed' or not re.fullmatch('[a-f0-9]{64}',check.get('evidence_sha256','')):
            reasons.append(key)
    if record.get('open_critical',1)!=0: reasons.append('open_critical')
    if record.get('production_authorized') is not True: reasons.append('production_authorization')
    if not record.get('rollback',{}).get('verified'): reasons.append('rollback')
    if not re.fullmatch('[a-f0-9]{40}',record.get('candidate_commit','')): reasons.append('candidate_commit')
    return reasons

def scan(root=ROOT):
    # Deliberately reports locations only. Never print a matching secret.
    patterns = {
      'private_key': re.compile(r'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----'),
      'github_token': re.compile(r'\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b'),
      'stripe_secret': re.compile(r'\b[rs]k_live_[A-Za-z0-9]{20,}\b'),
      'supabase_secret': re.compile(r'\bsb_secret_[A-Za-z0-9_-]{20,}\b'),
      'provider_key': re.compile(r'\b(?:re_[A-Za-z0-9]{25,}|sk-proj-[A-Za-z0-9_-]{30,})\b'),
    }
    import base64
    found=[]
    paths=subprocess.check_output(['git','ls-files','-z'],cwd=root).decode().split('\0')
    for name in filter(None,paths):
        p=root/name
        if not p.is_file() or p.is_symlink() or p.stat().st_size>5000000: continue
        body=p.read_text(errors='replace')
        for line_no,line in enumerate(body.splitlines(),1):
            for kind,pattern in patterns.items():
                if pattern.search(line):found.append({'path':name,'line':line_no,'rule':kind})
            for token in re.findall(r'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+',line):
                try:
                    payload=token.split('.')[1]; d=json.loads(base64.urlsafe_b64decode(payload+'='*(-len(payload)%4)))
                    if d.get('role')=='service_role':found.append({'path':name,'line':line_no,'rule':'service_role_jwt'})
                except (ValueError,TypeError): pass
    return {'coverage':'tracked working tree; pattern scan, not full history or high-entropy scan','findings':found}

def main():
    ap=argparse.ArgumentParser();sub=ap.add_subparsers(dest='command',required=True)
    sub.add_parser('validate');sub.add_parser('scan')
    p=sub.add_parser('manifest');p.add_argument('directory',type=pathlib.Path);p.add_argument('--commit',required=True);p.add_argument('--mandate',required=True);p.add_argument('--output',type=pathlib.Path,required=True)
    p=sub.add_parser('verify');p.add_argument('directory',type=pathlib.Path);p.add_argument('manifest',type=pathlib.Path);p.add_argument('--expected-sha256',required=True)
    p=sub.add_parser('gate');p.add_argument('record',type=pathlib.Path)
    a=ap.parse_args()
    if a.command=='validate':
        errors=validate();print(json.dumps({'status':'failed' if errors else 'passed','errors':errors}));return bool(errors)
    if a.command=='scan':
        result=scan();print(json.dumps(result));return bool(result['findings'])
    if a.command=='manifest':
        try: a.output.resolve().relative_to(a.directory.resolve()); raise ValueError('Manifest must be outside artifact directory')
        except ValueError as exc:
            if str(exc).startswith('Manifest'):raise
        a.output.write_text(json.dumps(manifest(a.directory,a.commit,a.mandate),indent=2)+'\n');print(sha(a.output));return 0
    if a.command=='verify':
        if sha(a.manifest)!=a.expected_sha256: raise ValueError('Manifest trust anchor mismatch')
        verify(a.directory.resolve(),json.loads(a.manifest.read_text()));print('verified');return 0
    reasons=gate(json.loads(a.record.read_text()));print(json.dumps({'decision':'blocked' if reasons else 'eligible_for_authorized_release','reasons':reasons}));return bool(reasons)

if __name__=='__main__':
    try: sys.exit(main())
    except (ValueError,KeyError,OSError) as exc: print(str(exc),file=sys.stderr);sys.exit(2)
