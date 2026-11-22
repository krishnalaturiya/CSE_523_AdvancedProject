import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hand_body_movement_detectionnew as detector
import gesture_cache as cache

class Probe:
    def isOpened(self): return True
    def get(self, key): return 2 if key == detector.cv2.CAP_PROP_FPS else 4
    def release(self): pass

class FullVideoProcessingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.video = self.root/'video.mp4'
        self.video.write_bytes(b'fixture')
        self.url = 'https://example.com/full-video'
        self.rows = [dict.fromkeys(cache.METRICS, 0) | {'second':i,'frames_processed':2} for i in range(2)]
        generation='a'*32
        for second in range(2): cache.write_json_atomic(cache.evidence_directory(self.root,self.url,generation)/f'{second}.json',{'frames':[]})
        self.saved = {'metadata':{'video_url':self.url,'pipeline_version':cache.PIPELINE_VERSION,
                                 'evidence_generation':generation,'source_video_path':str(self.video),'frame_count':4,
                                 'duration_s':2,'source_signature':cache.source_signature(self.video)},
                      'full_timeline':self.rows}
        cache.write_json_atomic(cache.cache_path(self.root,self.url),self.saved)

    def test_cache_hit_does_not_construct_detectors(self):
        with patch.object(detector,'analyze_segment_full',side_effect=AssertionError('Unexpected inference')):
            self.assertEqual(detector.analyze_full_video(str(self.video),self.url,self.root),self.saved)

    def test_force_reprocesses_whole_video(self):
        def process(*args, evidence_dir):
            for row in self.rows:
                cache.write_json_atomic(evidence_dir / f"{row['second']}.json", {'frames':[]})
            return self.rows
        with patch.object(detector.cv2,'VideoCapture',return_value=Probe()), patch.object(detector,'analyze_segment_full',side_effect=process) as analyze:
            result=detector.analyze_full_video(str(self.video),self.url,self.root,force=True)
        self.assertEqual(analyze.call_args.args,(str(self.video),0,2,'Full video'))
        self.assertEqual(result['metadata']['frame_count'],4)
        self.assertEqual(len(result['metadata']['evidence_generation']),32)

    def test_incomplete_processing_preserves_existing_cache(self):
        with patch.object(detector.cv2,'VideoCapture',return_value=Probe()), patch.object(detector,'analyze_segment_full',return_value=self.rows[:1]):
            with self.assertRaises(RuntimeError): detector.analyze_full_video(str(self.video),self.url,self.root,force=True)
        self.assertEqual(cache.read_cache(self.root,self.url),self.saved)

    def test_invalid_cli_ranges_rejected(self):
        for value in ('nan-2','0-inf','2-1'):
            with self.assertRaises(ValueError): detector.parse_timestamp_ranges([value])

if __name__ == '__main__': unittest.main()
