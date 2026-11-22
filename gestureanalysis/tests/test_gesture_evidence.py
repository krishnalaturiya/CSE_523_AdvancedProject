import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import gesture_cache as cache
import gesture_evidence as evidence

class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory();self.addCleanup(self.temp.cleanup)
        self.root=Path(self.temp.name);self.video=self.root/'video.mp4';self.video.write_bytes(b'video')
        self.url='https://example.com/evidence';self.generation='a'*32
        self.folder=cache.evidence_directory(self.root,self.url,self.generation);self.folder.mkdir(parents=True)
        self.data={'metadata':{'video_url':self.url,'pipeline_version':cache.PIPELINE_VERSION,
                              'duration_s':1,'frame_count':24,'source_signature':cache.source_signature(self.video),
                              'source_video_path':str(self.video),'evidence_generation':self.generation},
                   'full_timeline':[dict.fromkeys(cache.METRICS,0)|{'second':0}]}
        cache.write_json_atomic(self.folder/'0.json',{'second':0,'frames':[{'frame_index':0}]})
        cache.write_json_atomic(cache.cache_path(self.root,self.url),self.data)

    def test_reads_only_requested_video_and_second(self):
        full,data=cache.read_evidence(self.root,self.url,0)
        self.assertEqual(data['frames'][0]['frame_index'],0)
        with self.assertRaises(FileNotFoundError):cache.read_evidence(self.root,self.url+'other',0)
        with self.assertRaises(ValueError):cache.read_evidence(self.root,self.url,-1)
        with self.assertRaises(ValueError):cache.read_evidence(self.root,self.url,1)

    def test_missing_evidence_invalidates_summary(self):
        (self.folder/'0.json').unlink()
        self.assertIsNone(cache.read_cache(self.root,self.url))

    def test_unsafe_generation_rejected(self):
        with self.assertRaises(ValueError):cache.evidence_directory(self.root,self.url,'../unsafe')

    def test_exact_frame_and_image_reuse(self):
        with patch.object(evidence.subprocess,'run',return_value=SimpleNamespace(stdout=b'\xff\xd8jpeg')) as run:
            image=evidence.frame_image(self.root,self.url,12,self.generation)
            self.assertEqual(image.read_bytes(),b'\xff\xd8jpeg')
            self.assertIn('select=eq(n\\,12)',run.call_args.args[0])
            evidence.frame_image(self.root,self.url,12,self.generation)
            self.assertEqual(run.call_count,1)

    def test_wrong_generation_and_changed_source_cannot_show_stale_image(self):
        with self.assertRaises(ValueError):evidence.frame_image(self.root,self.url,0,'b'*32)
        self.video.write_bytes(b'changed source')
        with self.assertRaises(FileNotFoundError):evidence.frame_image(self.root,self.url,0,self.generation)

if __name__=='__main__':unittest.main()
