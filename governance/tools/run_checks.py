#!/usr/bin/env python3
"""Run only reviewed synthetic suites, without inherited service credentials."""
import hashlib,json,os,pathlib,subprocess,sys,time
ROOT=pathlib.Path(__file__).resolve().parents[2]
SUITES=[
 'calendar-audit-auth.test.cjs','calendar-private-pagination.test.cjs',
 'calendar-client-sharing.test.cjs','calendar-package-schedule.test.cjs',
 'calendar-birthdays.test.cjs','calendar-expected-renewals.test.cjs',
 'calendar-client-persistence.test.cjs','calendar-automatic-recovery.test.cjs',
 'calendar-package-suspension.test.cjs','calendar-pair-solo-recovery.test.cjs',
 'calendar-save-concurrency.test.cjs','calendar-renewal-residual-regression.test.cjs',
 'apple-caldav-monitor.test.cjs','apple-caldav-manual-auth.test.cjs',
 'whatsapp-delivery-production.test.mjs','whatsapp-client-matrices.test.mjs',
 'whatsapp-agenda.test.cjs','email-agenda.test.cjs','calendar-shared-finance.test.cjs',
 'calendar-cycle-sequence.test.cjs']
def main():
 out=pathlib.Path(sys.argv[1] if len(sys.argv)>1 else '/tmp/neacea-governance-checks');out.mkdir(parents=True,exist_ok=True)
 env={k:os.environ[k] for k in ['PATH','HOME','TMPDIR','LANG'] if k in os.environ}
 env['TZ']='Europe/Rome'
 results=[]
 for name in SUITES:
  path=ROOT/'gestionale-studio-pt-netlify/tests'/name
  start=time.monotonic()
  try:
   p=subprocess.run(['node','--require',str(ROOT/'governance/tools/no-network.cjs'),'--test',str(path)],cwd=ROOT,env=env,capture_output=True,text=True,timeout=90)
   log=p.stdout+'\n'+p.stderr; code=p.returncode
  except subprocess.TimeoutExpired:
   log='Synthetic suite exceeded 90s';code=124
  target=out/(name+'.log');target.write_text(log)
  status='passed' if code==0 else 'failed'
  if code!=0 and 'Set EMBEDDED_POSTGRES_MODULE to a local embedded-postgres installation' in log:
   status='blocked'
  row={'suite':name,'status':status,'exit_code':code,'seconds':round(time.monotonic()-start,2),'log_sha256':hashlib.sha256(target.read_bytes()).hexdigest()}
  results.append(row);print(name,row['status'],flush=True)
 report={'schema_version':1,'git_commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'working_tree_dirty':bool(subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip()),'scope':'20 explicitly selected synthetic suites; runtime egress guard; no production tests','results':results,'passed':sum(x['status']=='passed' for x in results),'failed':sum(x['status']=='failed' for x in results),'blocked':sum(x['status']=='blocked' for x in results)}
 (out/'results.json').write_text(json.dumps(report,indent=2)+'\n')
 return bool(report['failed'] or report['blocked'])
if __name__=='__main__':sys.exit(main())
