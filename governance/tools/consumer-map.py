#!/usr/bin/env python3
"""Read tracked source only; emit paths, line numbers and hashes, never source text."""
import argparse,subprocess,pathlib,re,json,hashlib
TABLES=['carichi_allenamento','dati_fisici','schede_allenamento','visite_allenamento','consensi_cliente']
def main():
 p=argparse.ArgumentParser();p.add_argument('repository',type=pathlib.Path);p.add_argument('output',type=pathlib.Path);args=p.parse_args();root=args.repository.resolve()
 names=subprocess.check_output(['git','ls-files','-z'],cwd=root,text=True).split('\0');records=[]
 for name in filter(None,names):
  file=root/name
  if file.suffix not in ['.js','.cjs','.mjs','.html','.sql','.ts'] or not file.is_file() or file.is_symlink() or file.stat().st_size>5000000:continue
  body=file.read_text(errors='replace');matches={t:[i for i,line in enumerate(body.splitlines(),1) if t in line] for t in TABLES};matches={t:lines for t,lines in matches.items() if lines}
  if not matches:continue
  kind='test' if '/tests/' in name or name.endswith('.test.cjs') else 'sql' if file.suffix=='.sql' else 'browser' if '/app/' in name else 'server_or_tool'
  records.append({'path':name,'kind':kind,'references':matches,'sha256':hashlib.sha256(file.read_bytes()).hexdigest(),'direct_rest_marker':bool(re.search(r'/rest/v1/|createClient\(',body)),'private_gateway_marker':'NeaceaPrivateData' in body,'disposition':'manual review required; markers alone do not prove runtime usage'})
 result={'scope':'Tracked working tree; textual references only, dynamic construction and unindexed repositories may be missed','commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=root,text=True).strip(),'dirty':bool(subprocess.check_output(['git','status','--porcelain'],cwd=root,text=True)),'tables':TABLES,'files':records}
 args.output.write_text(json.dumps(result,indent=2)+'\n');print(json.dumps({'files':len(records),'runtime_files':sum(x['kind'] in ['browser','server_or_tool'] for x in records)}))
if __name__=='__main__':main()
