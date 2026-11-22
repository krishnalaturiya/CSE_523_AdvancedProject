"""Retrieve saved landmark evidence and exact source frames without running models."""
import os
from pathlib import Path
import subprocess
import tempfile

from gesture_cache import read_cache, evidence_directory, source_signature


def frame_image(cache_dir, url, index, generation):
    full = read_cache(cache_dir, url)
    if full is None:
        raise FileNotFoundError('Generate frame evidence by running video analysis.')
    metadata = full['metadata']
    if generation != metadata.get('evidence_generation'):
        raise ValueError('Frame evidence changed. Reload the gesture results.')
    if index < 0 or index >= metadata['frame_count']:
        raise ValueError('Frame is outside the video.')
    source = metadata['source_video_path']
    if source_signature(source) != metadata['source_signature']:
        raise ValueError('The source video changed. Reprocess gestures.')
    folder = evidence_directory(cache_dir, url, generation) / 'images'
    folder.mkdir(exist_ok=True)
    target = folder / f'{index}.jpg'
    if target.is_file():
        return target
    # Decode by frame index, rather than approximate keyframe seeking. Images
    # are generated only on demand and subsequently reused.
    command = [os.environ.get('FFMPEG_BINARY', 'ffmpeg'), '-v', 'error', '-i', source,
               '-vf', f'select=eq(n\\,{index})', '-frames:v', '1', '-fps_mode', 'passthrough',
               '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '3', 'pipe:1']
    completed = subprocess.run(command, check=True, capture_output=True, timeout=60)
    if not completed.stdout.startswith(b'\xff\xd8'):
        raise RuntimeError('Could not decode the requested video frame.')
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=folder, suffix='.tmp', delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(completed.stdout)
        os.replace(temporary, target)
    finally:
        if temporary and temporary.exists():
            temporary.unlink()
    return target
