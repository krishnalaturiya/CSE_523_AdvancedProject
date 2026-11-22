"""Versioned full-video gesture caches and start-inclusive segment views."""
import bisect
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile

PIPELINE_VERSION = 3
METRICS = (
    'hands_detected', 'shoulder_width', 'shoulder_height_diff', 'hip_width',
    'torso_tilt', 'avg_elbow_distance', 'avg_arm_height', 'arm_spread',
    'arm_velocity', 'body_center_velocity', 'hand_distance', 'hand_velocity',
)


def cache_path(cache_dir, url):
    key = hashlib.sha256(url.encode()).hexdigest()[:16]
    return Path(cache_dir) / key / 'gesture_full.json'


def source_signature(video_path):
    stat = Path(video_path).stat()
    return {'size': stat.st_size, 'mtime_ns': stat.st_mtime_ns}


def read_cache(cache_dir, url, video_path=None):
    try:
        data = json.loads(cache_path(cache_dir, url).read_text(encoding='utf-8'))
        metadata = data['metadata']
        rows = data['full_timeline']
        if metadata['pipeline_version'] != PIPELINE_VERSION or metadata['video_url'] != url:
            return None
        duration = metadata['duration_s']
        if not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration <= 0:
            return None
        if not isinstance(rows, list) or len(rows) != math.ceil(duration):
            return None
        for second, row in enumerate(rows):
            if row['second'] != second or any(key not in row for key in METRICS):
                return None
            if any(value is not None and (not isinstance(value, (int, float)) or not math.isfinite(value))
                   for key in METRICS for value in [row[key]]):
                return None
        if video_path and metadata['source_signature'] != source_signature(video_path):
            return None
        generation = metadata.get('evidence_generation')
        if not generation or not isinstance(metadata.get('frame_count'), int) or metadata['frame_count'] <= 0:
            return None
        if metadata['source_signature'] != source_signature(metadata['source_video_path']):
            return None
        folder = evidence_directory(cache_dir, url, generation)
        if not folder.is_dir() or any(not (folder / f'{second}.json').is_file() for second in range(len(rows))):
            return None
        return data
    except (OSError, ValueError, KeyError, TypeError):
        return None


def evidence_directory(cache_dir, url, generation):
    if not isinstance(generation, str) or len(generation) != 32 or any(c not in '0123456789abcdef' for c in generation):
        raise ValueError('Invalid evidence generation.')
    return cache_path(cache_dir, url).parent / ('evidence-' + generation)


def read_evidence(cache_dir, url, second):
    full = read_cache(cache_dir, url)
    if full is None or not full['metadata'].get('evidence_generation'):
        raise FileNotFoundError('Run video analysis to generate frame evidence.')
    if second < 0 or second >= len(full['full_timeline']):
        raise ValueError('Second is outside the video.')
    folder = evidence_directory(cache_dir, url, full['metadata']['evidence_generation'])
    data = json.loads((folder / f'{second}.json').read_text(encoding='utf-8'))
    return full, data


def write_json_atomic(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='w', encoding='utf-8', dir=path.parent,
                                         suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
            json.dump(data, stream, indent=2, allow_nan=False)
        os.replace(temporary, path)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()


def segment_view(data, ranges):
    rows = data['full_timeline']
    seconds = [row['second'] for row in rows]
    segments = {}
    per_second = {}
    for index, (start, end) in enumerate(ranges, 1):
        if not math.isfinite(start) or not math.isfinite(end) or start < 0 or end <= start:
            raise ValueError('Segment ranges must be finite, nonnegative, and end after start.')
        label = f'Segment_{index}'
        selected = rows[bisect.bisect_left(seconds, start):bisect.bisect_left(seconds, end)]
        segments[label] = {'time_range': {'start': start, 'end': end}, 'seconds': selected}
        per_second[label] = selected
    return {
        'metadata': dict(data['metadata'], ranges_analyzed=len(ranges)),
        'full_timeline': rows,
        'segments': segments,
        'per_second_metrics': per_second,
    }
