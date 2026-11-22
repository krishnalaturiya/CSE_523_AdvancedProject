import sys
import unittest
import tempfile
import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import hand_body_movement_detectionnew as detector

class Capture:
    def __init__(self): self.position=0; self.seeks=0; self.released=False
    def isOpened(self): return True
    def get(self,key): return 2 if key==detector.cv2.CAP_PROP_FPS else 4
    def set(self,key,value): self.position=int(value); self.seeks+=1
    def read(self):
        if self.position>=4: return False,None
        self.position+=1
        return True,np.zeros((10,10,3),dtype=np.uint8)
    def release(self): self.released=True
class Pose:
    def __init__(self,missing=False): self.index=-1; self.missing=missing
    def __enter__(self): return self
    def __exit__(self,*args): pass
    def process(self,frame):
        self.index+=1
        points=[SimpleNamespace(x=self.index/10,y=.5,z=0,visibility=1) for _ in range(33)]
        return SimpleNamespace(pose_landmarks=None if self.missing else SimpleNamespace(index=self.index,landmark=points))
class Hands:
    def __init__(self): self.index=-1
    def __enter__(self): return self
    def __exit__(self,*args): pass
    def process(self,frame):
        self.index+=1
        points=[SimpleNamespace(x=self.index/10,y=.5,z=0,visibility=0) for _ in range(21)]
        return SimpleNamespace(multi_hand_landmarks=[SimpleNamespace(index=self.index,landmark=points)])

def body(landmarks):
    metric={key:0.1 for key in ('shoulder_width','shoulder_height_diff','hip_width','torso_tilt','avg_elbow_distance','avg_arm_height','arm_spread','arm_velocity','body_center_velocity')}
    metric['avg_elbow_distance']=landmarks.index/10
    metric['body_center']=(landmarks.index/10,0)
    metric['arm_velocity']=0.0
    metric['body_center_velocity']=0.0
    return metric

class ContinuousTrackingTests(unittest.TestCase):
    def analyze(self,missing=False,evidence_dir=None):
        cap=Capture()
        with patch.object(detector.cv2,'VideoCapture',return_value=cap), patch.object(detector,'_build_pose_detector',return_value=Pose(missing)), patch.object(detector,'_build_hands_detector',return_value=Hands()), patch.object(detector,'preprocess_frame',side_effect=lambda frame:frame), patch.object(detector.cv2,'cvtColor',side_effect=lambda frame,*args:frame), patch.object(detector,'get_body_bounding_box',return_value=(0,0,1,1)), patch.object(detector,'crop_frame_to_bbox',side_effect=lambda frame,*args:frame), patch.object(detector,'compute_body_metrics',side_effect=body), patch.object(detector,'compute_hand_metrics',side_effect=lambda hands:{'hand_distance':hands[0].index/10,'hand_velocity':0}):
            rows=detector.analyze_segment_full('fixture',0,2,'Full video',evidence_dir=evidence_dir)
        return cap,rows
    def test_history_continues_across_second_boundary(self):
        cap,rows=self.analyze()
        self.assertEqual(cap.seeks,1)
        self.assertTrue(cap.released)
        self.assertAlmostEqual(rows[0]['arm_velocity'],0.1)
        self.assertAlmostEqual(rows[1]['arm_velocity'],0.2)
        self.assertAlmostEqual(rows[1]['body_center_velocity'],0.2)
        self.assertAlmostEqual(rows[1]['hand_velocity'],0.2)
        self.assertEqual(sum(r['frames_processed'] for r in rows),4)
    def test_failed_detection_is_null_not_zero(self):
        cap,rows=self.analyze(missing=True)
        self.assertTrue(cap.released)
        self.assertIsNone(rows[0]['hip_width'])
        self.assertIsNone(rows[0]['arm_velocity'])
        self.assertIsNone(rows[0]['hand_distance'])
        self.assertFalse(rows[0]['pose_detected'])
        self.assertEqual(rows[0]['hands_detected'],0)

    def test_frame_evidence_retains_transforms_and_previous_second_context(self):
        with tempfile.TemporaryDirectory() as directory:
            self.analyze(evidence_dir=directory)
            first=json.loads((Path(directory)/'0.json').read_text())
            second=json.loads((Path(directory)/'1.json').read_text())
        self.assertEqual([f['frame_index'] for f in first['frames']],[0,1])
        self.assertEqual([f['timestamp_s'] for f in second['frames']],[1,1.5])
        frame=second['frames'][0]
        self.assertEqual(frame['body_previous_frame'],1)
        self.assertEqual(frame['hand_previous_frame'],1)
        self.assertEqual(second['previous_frame']['frame_index'],1)
        self.assertEqual(frame['hand_crop_pixels'],[0,0,10,10])
        self.assertEqual(frame['preprocess_crop_pixels'],[1,1,7,7])
        self.assertEqual(len(frame['pose']),33)
        self.assertEqual(len(frame['hands'][0]),21)
        self.assertAlmostEqual(frame['metrics']['arm_velocity'],.2)

if __name__=='__main__': unittest.main()
