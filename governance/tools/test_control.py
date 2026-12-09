import copy
import pathlib
import tempfile
import unittest
import control

class IntegrityTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=pathlib.Path(self.tmp.name)
        (self.root/'artifact.txt').write_text('known bytes')
        self.record=control.manifest(self.root,'a'*40,'NEACEA-GSR-20261209-001')
    def tearDown(self): self.tmp.cleanup()
    def test_roundtrip(self): self.assertTrue(control.verify(self.root,self.record))
    def test_tampering(self):
        (self.root/'artifact.txt').write_text('other bytes')
        with self.assertRaises(ValueError):control.verify(self.root,self.record)
    def test_missing(self):
        (self.root/'artifact.txt').unlink()
        with self.assertRaises(ValueError):control.verify(self.root,self.record)
    def test_extra(self):
        (self.root/'unexpected').write_text('new')
        with self.assertRaises(ValueError):control.verify(self.root,self.record)
    def test_traversal(self):
        for path in ['../artifact.txt','/etc/passwd','folder/../../x','..\\x']:
            record=copy.deepcopy(self.record);record['files'][0]['path']=path
            with self.assertRaises(ValueError):control.verify(self.root,record)
    def test_symlink(self):
        (self.root/'artifact.txt').unlink();(self.root/'artifact.txt').symlink_to('/etc/hosts')
        with self.assertRaises(ValueError):control.verify(self.root,self.record)
    def test_duplicate(self):
        self.record['files'].append(self.record['files'][0])
        with self.assertRaises(ValueError):control.verify(self.root,self.record)
    def test_empty_manifest(self):
        with self.assertRaises(ValueError):control.verify(self.root,{'schema_version':1,'files':[]})
    def test_release_fails_closed(self):
        self.assertIn('production_authorization',control.gate({}))
        self.assertIn('independent_review',control.gate({'production_authorized':True}))
    def test_no_partial_security_success(self):
        record={'production_authorized':True,'open_critical':0,'candidate_commit':'a'*40,'rollback':{'verified':True},'checks':{}}
        for key in ['functional','regression','build','secret_scan','dependencies','migration_review','documentation','independent_review','restore_drill']:
            record['checks'][key]={'status':'passed','evidence_sha256':'b'*64}
        self.assertEqual(control.gate(record),[])
        record['checks']['secret_scan']['status']='not_run'
        self.assertIn('secret_scan',control.gate(record))

if __name__=='__main__': unittest.main()
