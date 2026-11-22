import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import gesture_cache as cache

class GestureCacheTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.video = self.root/'video.mp4'
        self.video.write_bytes(b'video fixture')
        self.url = 'https://example.com/video1'
        generation='a'*32
        folder=cache.evidence_directory(self.root,self.url,generation)
        for second in range(4): cache.write_json_atomic(folder/f'{second}.json',{'frames':[]})
        self.data = {'metadata': {'video_url':self.url, 'pipeline_version':cache.PIPELINE_VERSION,
                                  'evidence_generation':generation,'source_video_path':str(self.video),'frame_count':80,
                                  'duration_s':3.2,'source_signature':cache.source_signature(self.video)},
                     'full_timeline':[dict.fromkeys(cache.METRICS,0) | {'second':i} for i in range(4)]}
        cache.write_json_atomic(cache.cache_path(self.root,self.url),self.data)

    def test_cache_is_separate_for_each_video(self):
        self.assertEqual(cache.read_cache(self.root,self.url,self.video),self.data)
        self.assertIsNone(cache.read_cache(self.root,'https://example.com/video2'))

    def test_source_changes_invalidate_cache(self):
        self.video.write_bytes(b'changed video fixture')
        self.assertIsNone(cache.read_cache(self.root,self.url,self.video))

    def test_legacy_and_incomplete_caches_are_rejected(self):
        for change in ('legacy','incomplete','bad metric'):
            data=json.loads(json.dumps(self.data))
            if change=='legacy': data['metadata']['pipeline_version']-=1
            elif change=='incomplete': data['full_timeline'].pop()
            else: data['full_timeline'][0]['hip_width']='invalid'
            cache.write_json_atomic(cache.cache_path(self.root,self.url),data)
            self.assertIsNone(cache.read_cache(self.root,self.url))

    def test_segment_changes_only_slice_full_timeline(self):
        view=cache.segment_view(self.data,[(0,2),(2,3.2)])
        self.assertEqual([r['second'] for r in view['per_second_metrics']['Segment_1']],[0,1])
        self.assertEqual([r['second'] for r in view['per_second_metrics']['Segment_2']],[2,3])
        changed=cache.segment_view(self.data,[(1,3)])
        self.assertEqual([r['second'] for r in changed['per_second_metrics']['Segment_1']],[1,2])
        self.assertIs(changed['full_timeline'],self.data['full_timeline'])

    def test_missing_detection_is_preserved_and_overlaps_do_not_change_measurements(self):
        self.data['full_timeline'][1]['hip_width']=None
        cache.write_json_atomic(cache.cache_path(self.root,self.url),self.data)
        self.assertIsNotNone(cache.read_cache(self.root,self.url))
        view=cache.segment_view(self.data,[(0,3),(1,4)])
        self.assertIsNone(view['per_second_metrics']['Segment_1'][1]['hip_width'])
        self.assertIs(view['per_second_metrics']['Segment_1'][1],view['per_second_metrics']['Segment_2'][0])

    def test_bad_ranges_rejected(self):
        for pair in ((-1,2),(2,1),(0,float('inf')),(float('nan'),2)):
            with self.assertRaises(ValueError): cache.segment_view(self.data,[pair])

    def test_failed_write_keeps_previous_cache(self):
        with patch('gesture_cache.os.replace',side_effect=OSError('write failed')):
            with self.assertRaises(OSError): cache.write_json_atomic(cache.cache_path(self.root,self.url),{'bad':'replacement'})
        self.assertEqual(cache.read_cache(self.root,self.url),self.data)
        self.assertEqual(list(cache.cache_path(self.root,self.url).parent.glob('*.tmp')),[])

if __name__=='__main__': unittest.main()
