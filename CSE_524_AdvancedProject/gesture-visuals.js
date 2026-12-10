/* Gesture inspection uses cached measurements; opening a frame never runs MediaPipe. */
const gestureInspectors = new Map();
const gestureEvidenceCache = new Map();
const gestureImageCache = new Map();

function boundedGestureCache(cache, key, value, limit) {
  cache.delete(key); cache.set(key,value);
  while (cache.size > limit) cache.delete(cache.keys().next().value);
}

function disposeGestureInspectors(vid) {
  gestureInspectors.forEach((state,key) => {
    if (state.vid !== vid) return;
    clearTimeout(state.timer); state.controller?.abort(); state.imageController?.abort();
    state.request++; state.imageRequest++;
    gestureInspectors.delete(key);
  });
}

function renderGestureInspector(vid, segIdx, data) {
  const container = document.getElementById(`gesture-charts-${vid}-${segIdx}`);
  if (!container) return;
  const normalized = normalizeGestureData(data);
  const rows = normalized?.per_second_metrics?.[`Segment_${segIdx+1}`];
  const status = document.getElementById(`gesture-chart-status-${vid}-${segIdx}`);
  if (!rows?.length) {
    container.textContent = 'No gesture measurements for this segment.';
    return;
  }
  const key = `${vid}_${segIdx}`;
  const old = gestureInspectors.get(key);
  old?.controller?.abort(); old?.imageController?.abort(); clearTimeout(old?.timer);
  charts[vid].gestureSegs[key]?.destroy();
  const state = {vid, key, container, rows, url:normalized.metadata.video_url || gestureVideoUrl(vid),
    generation:normalized.metadata.evidence_generation, request:0, imageRequest:0,
    selected:new Set(['arm_velocity']), pinned:false, showEvidence:false};
  gestureInspectors.set(key,state);
  container.innerHTML = `<div class="gesture-inspector">
    <div class="gesture-controls"><button type="button" data-select="all">Select all</button><button type="button" data-select="none">Clear all</button><button type="button" class="evidence-toggle" data-evidence aria-pressed="false">Show Evidence</button></div>
    <div class="gesture-metric-options">${GESTURE_METRICS.map((metric,i) => `<label title="${metric.description}"><input type="checkbox" value="${metric.key}" ${state.selected.has(metric.key)?'checked':''}><span class="gesture-color" style="background:${GESTURE_COLORS[i]}"></span>${metric.label}</label>`).join('')}</div>
    <p class="gesture-overview-note">Turn on Show Evidence to inspect annotated frames. Each chart point summarizes one second; frame values may differ.</p>
    <div class="gesture-segment-chart"><canvas></canvas></div>
    <div class="gesture-evidence" aria-label="Frame evidence" hidden>
      <div class="gesture-controls"><button type="button" data-pin disabled aria-pressed="false">Pin preview</button><span data-load role="status">Hover over a plotted line to inspect its landmarks.</span></div>
      <div data-values></div>
      <div class="gesture-frame-pair"><figure><canvas data-frame></canvas><figcaption data-current-caption>Current frame</figcaption></figure><figure data-previous-wrap hidden><canvas data-previous></canvas><figcaption data-previous-caption>Previous tracked frame</figcaption></figure></div>
      <div class="gesture-frame-controls" hidden><button type="button" data-step="-1" aria-label="Previous frame">Previous frame</button><input type="range" min="0" max="0" value="0" aria-label="Frame within this second"><button type="button" data-step="1" aria-label="Next frame">Next frame</button></div>
      <p class="gesture-overview-note" data-quality>Landmarks show the saved detector estimates. Low-visibility body points are red; hand confidence is not provided by this pipeline. Velocity evidence includes its preceding tracked frame.</p>
    </div></div>`;
  const datasets = GESTURE_METRICS.map((metric,i) => ({label:metric.label,metricKey:metric.key,metricUnit:metric.unit,
    data:rows.map(row => ({x:row.second,y:Number.isFinite(row[metric.key])?row[metric.key]:null})),
    borderColor:GESTURE_COLORS[i],borderWidth:1.7,pointRadius:1,pointHitRadius:8,tension:0,
    spanGaps:false,hidden:!state.selected.has(metric.key),stepped:metric.key==='hands_detected',
    yAxisID:metric.key==='hands_detected'?'yCount':'y'}));
  const inspect = (event,elements,chart,pin) => {
    if (!state.showEvidence || (state.pinned && !pin)) return;
    if (!elements.length) { clearTimeout(state.timer); return; }
    const hit=elements[0], dataset=chart.data.datasets[hit.datasetIndex];
    const point=dataset.data[hit.index];
    if (point.y === null) return;
    if (pin) setGesturePinned(state,true);
    scheduleGestureEvidence(state,point.x,dataset.metricKey,pin);
  };
  state.chart = charts[vid].gestureSegs[key] = new Chart(container.querySelector('.gesture-segment-chart canvas'),{
    type:'line',data:{datasets},options:{responsive:true,maintainAspectRatio:false,animation:false,
      interaction:{mode:'nearest',intersect:false},
      onHover:(event,elements,chart)=>inspect(event,elements,chart,false),
      onClick:(event,elements,chart)=>inspect(event,elements,chart,true),
      plugins:{legend:{display:false},tooltip:{callbacks:{title:items=>`${formatVideoTimestamp(items[0]?.parsed.x)} · performance frame evidence`,label:item=>`${item.dataset.label}: ${fmt(item.parsed.y,4)}`,afterLabel:item=>[`Unit: ${item.dataset.metricUnit}`,state.showEvidence?"Click this point to pin its supporting frame.":"Turn on Show Evidence to inspect the supporting frame."]}}},
      scales:{x:{type:'linear',title:{display:true,text:'Original video time (seconds)',color:'#aaa99d'},ticks:{color:'#aaa99d'},grid:{color:'#24241f'}},
        y:{beginAtZero:true,title:{display:true,text:'Normalized value / rate',color:'#aaa99d'},ticks:{color:'#aaa99d'},grid:{color:'#24241f'}},
        yCount:{position:'right',beginAtZero:true,display:false,title:{display:true,text:'Hand count',color:'#aaa99d'},ticks:{precision:0,color:'#aaa99d'},grid:{drawOnChartArea:false}}}}});
  container.querySelectorAll('.gesture-metric-options input').forEach(input=>input.addEventListener('change',()=>{
    if(input.checked)state.selected.add(input.value);else state.selected.delete(input.value);
    updateSegmentGestureVisibility(state);
  }));
  container.querySelectorAll('[data-select]').forEach(button=>button.addEventListener('click',()=>{
    state.selected = new Set(button.dataset.select==='all'?GESTURE_METRICS.map(metric=>metric.key):[]);
    container.querySelectorAll('.gesture-metric-options input').forEach(input=>input.checked=state.selected.has(input.value));
    updateSegmentGestureVisibility(state);
  }));
  container.querySelector('[data-evidence]').addEventListener('click',()=>setGestureEvidenceVisible(state,!state.showEvidence));
  container.querySelector('[data-pin]').addEventListener('click',()=>setGesturePinned(state,!state.pinned));
  const slider=container.querySelector('input[type=range]');
  slider.addEventListener('input',()=>{setGesturePinned(state,true);drawGestureEvidence(state,Number(slider.value));});
  container.querySelectorAll('[data-step]').forEach(button=>button.addEventListener('click',()=>{
    setGesturePinned(state,true);
    slider.value=Math.max(0,Math.min(Number(slider.max),Number(slider.value)+Number(button.dataset.step)));
    drawGestureEvidence(state,Number(slider.value));
  }));
  if(status)status.textContent=`${rows.length} per-second summaries · One chart with ${GESTURE_METRICS.length} selectable metrics`;
}

function setGestureEvidenceVisible(state,visible) {
  state.showEvidence=visible;
  const button=state.container.querySelector('[data-evidence]');
  const panel=state.container.querySelector('.gesture-evidence');
  button.textContent=visible?'Hide Evidence':'Show Evidence';
  button.setAttribute('aria-pressed',String(visible));
  panel.hidden=!visible;
  if(!visible){
    clearTimeout(state.timer);state.controller?.abort();state.imageController?.abort();
    state.request++;state.imageRequest++;state.pending=null;setGesturePinned(state,false);
  }
}

function updateSegmentGestureVisibility(state) {
  state.chart.data.datasets.forEach((dataset,i)=>state.chart.setDatasetVisibility(i,state.selected.has(dataset.metricKey)));
  state.chart.options.scales.yCount.display=state.selected.has('hands_detected');
  state.chart.update('none');
}

function setGesturePinned(state,pinned) {
  state.pinned=pinned;
  state.container.querySelector('[data-pin]').textContent=pinned?'Unpin preview':'Pin preview';
  state.container.querySelector('[data-pin]').setAttribute('aria-pressed',String(pinned));
  if(pinned)clearTimeout(state.timer);
}

function scheduleGestureEvidence(state,second,metric,immediate=false) {
  if(!state.showEvidence)return;
  if(state.second===second && state.metric===metric && state.evidence) return;
  const pending=`${second}:${metric}`;
  if(!immediate && state.pending===pending)return;
  state.pending=pending;
  clearTimeout(state.timer);
  // Immediately invalidate both the old HTTP request and any image still decoding.
  state.controller?.abort(); state.imageController?.abort(); state.request++; state.imageRequest++;
  const request=state.request;
  state.timer=setTimeout(async()=>{
    state.container.querySelector('[data-load]').textContent='Loading saved frame evidence…';
    try {
      const cacheKey=`${state.url}:${state.generation}:${second}`;
      let evidence=gestureEvidenceCache.get(cacheKey);
      if(!evidence){
        state.controller=new AbortController();
        const response=await fetch(`${API_BASE}/api/gesture/evidence?${new URLSearchParams({url:state.url,second})}`,{signal:state.controller.signal});
        if(!response.ok){const error=await response.json();throw new Error(error.detail || 'Evidence unavailable.');}
        evidence=await response.json();
        if(state.generation && state.generation!==evidence.generation)throw new Error('The video was reprocessed. Reload its gesture results.');
        boundedGestureCache(gestureEvidenceCache,cacheKey,evidence,24);
      }
      if(request!==state.request || gestureInspectors.get(state.key)!==state)return;
      state.evidence=evidence;state.second=second;state.metric=metric;
      state.container.querySelector('[data-pin]').disabled=false;
      const frames=evidence.frames;
      state.container.querySelector('.gesture-frame-controls').hidden=!frames.length;
      if(!frames.length){state.container.querySelector('[data-load]').textContent='No frame starts in this final partial second.';return;}
      const slider=state.container.querySelector('input[type=range]');slider.max=frames.length-1;
      slider.value=Math.floor(frames.length/2);
      await drawGestureEvidence(state,Number(slider.value));
    }catch(error){
      if(error.name!=='AbortError' && request===state.request)state.container.querySelector('[data-load]').textContent=error.message;
    }finally{if(request===state.request)state.pending=null;}
  },immediate?0:180);
}

async function loadGestureImage(state,frame,signal) {
  const url=`${API_BASE}/api/gesture/frame?${new URLSearchParams({url:state.url,frame:frame.frame_index,generation:state.evidence.generation})}`;
  const cached=gestureImageCache.get(url);if(cached)return cached;
  const response=await fetch(url,{signal});
  if(!response.ok)throw new Error('Frame image unavailable. Reload results if the video was reprocessed.');
  const blob=await response.blob();
  const objectUrl=URL.createObjectURL(blob);
  try {
    const image=new Image();image.src=objectUrl;await image.decode();
    boundedGestureCache(gestureImageCache,url,image,40);return image;
  }finally{URL.revokeObjectURL(objectUrl);}
}

async function drawGestureEvidence(state,index) {
  const frame=state.evidence?.frames[index];if(!frame)return;
  const request=++state.imageRequest;
  state.imageController?.abort();state.imageController=new AbortController();
  const signal=state.imageController.signal;
  const metric=GESTURE_METRICS.find(metric=>metric.key===state.metric);
  const velocity=['arm_velocity','body_center_velocity','hand_velocity'].includes(state.metric);
  const previousIndex=state.metric==='hand_velocity'?frame.hand_previous_frame:frame.body_previous_frame;
  const previous=velocity && previousIndex!==null
    ? state.evidence.frames.find(record=>record.frame_index===previousIndex) || (state.evidence.previous_frame?.frame_index===previousIndex?state.evidence.previous_frame:null) : null;
  state.container.querySelector('[data-load]').textContent='Loading frame image…';
  try {
    const [image,previousImage]=await Promise.all([loadGestureImage(state,frame,signal),previous?loadGestureImage(state,previous,signal):null]);
    if(request!==state.imageRequest || gestureInspectors.get(state.key)!==state)return;
    paintGestureFrame(state.container.querySelector('[data-frame]'),image,frame,state.metric);
    const previousWrap=state.container.querySelector('[data-previous-wrap]');previousWrap.hidden=!previous;
    if(previous)paintGestureFrame(state.container.querySelector('[data-previous]'),previousImage,previous,state.metric);
    state.container.querySelector('[data-current-caption]').textContent=`Frame ${frame.frame_index} · Video ${frame.timestamp_s.toFixed(3)} s`;
    if(previous)state.container.querySelector('[data-previous-caption]').textContent=`Previous tracked frame ${previous.frame_index} · ${previous.timestamp_s.toFixed(3)} s · Δt ${(frame.timestamp_s-previous.timestamp_s).toFixed(4)} s`;
    const value=frame.metrics[state.metric],summary=state.evidence.summary[state.metric];
    state.container.querySelector('[data-values]').textContent=`${metric.label} · This frame: ${value==null?'Unavailable':fmt(value,4)} · Second ${state.second} summary: ${summary==null?'Unavailable':fmt(summary,4)}${state.metric==='hands_detected'?' (maximum count in the second)':' (mean of detected frames)'} · ${metric.unit}`;
    state.container.querySelector('[data-load]').textContent=`Frame ${index+1} of ${state.evidence.frames.length}${velocity && !previous?' · No preceding tracked detection; velocity starts at zero when detected.':''}`;
    const targets=gesturePoseTargets(state.metric),visibility=targets.map(i=>frame.pose[i]?.visibility).filter(v=>Number.isFinite(v));
    state.container.querySelector('[data-quality]').textContent=`Saved model estimates, drawn on the original frame. ${visibility.length?'Lowest highlighted body landmark visibility: '+Math.min(...visibility).toFixed(2)+'. ':''}Low-visibility body points are red. ${state.metric.startsWith('hand')?'Hand confidence is not provided. Hand distances use body-crop coordinates. ':''}${velocity?'Compare both frames to inspect the measured movement.':''}`;
  }catch(error){if(error.name!=='AbortError' && request===state.imageRequest)state.container.querySelector('[data-load]').textContent=error.message;}
}

function gesturePoseTargets(metric) {
  return ({hip_width:[23,24],shoulder_width:[11,12],shoulder_height_diff:[11,12],torso_tilt:[11,12,23,24],
    avg_elbow_distance:[11,12,23,24,13,14],arm_velocity:[11,12,23,24,13,14],
    avg_arm_height:[15,16],arm_spread:[13,14],body_center_velocity:[11,12,23,24]})[metric] || [];
}

function paintGestureFrame(canvas,image,frame,metric) {
  canvas.width=image.naturalWidth;canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const [ox,oy,cw,ch]=frame.preprocess_crop_pixels;
  const map=point=>({x:ox+point.x*cw,y:oy+point.y*ch,visibility:point.visibility});
  const pose=frame.pose.map(map),targets=gesturePoseTargets(metric);
  const line=(a,b,color='#ffe454',width=3)=>{if(!a||!b)return;ctx.strokeStyle=color;ctx.lineWidth=width;ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();};
  const dot=(point,color,radius=4)=>{if(!point)return;ctx.fillStyle=color;ctx.beginPath();ctx.arc(point.x,point.y,radius,0,Math.PI*2);ctx.fill();};
  [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28]].forEach(([a,b])=>line(pose[a],pose[b],'#ffffff80',1.5));
  pose.forEach((point,i)=>dot(point,point.visibility!=null && point.visibility<.5?'#ff5555':targets.includes(i)?'#ffe454':'#4fffb0',targets.includes(i)?5:2));
  const center=indices=>indices.every(i=>pose[i])?{x:indices.reduce((s,i)=>s+pose[i].x,0)/indices.length,y:indices.reduce((s,i)=>s+pose[i].y,0)/indices.length}:null;
  const body=center([11,12,23,24]);
  if(['hip_width','shoulder_width','shoulder_height_diff','arm_spread'].includes(metric))line(pose[targets[0]],pose[targets[1]]);
  if(metric==='torso_tilt')line(center([11,12]),center([23,24]));
  if(['avg_elbow_distance','arm_velocity'].includes(metric)){line(body,pose[13]);line(body,pose[14]);dot(body,'#ffe454',5);}
  if(metric==='body_center_velocity')dot(body,'#ffe454',7);
  if(metric==='avg_arm_height')targets.forEach(i=>{if(pose[i])line({x:ox,y:pose[i].y},pose[i]);});
  const handConnections=[[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[0,17],[17,18],[18,19],[19,20]];
  const hands=frame.hands.map(hand=>hand.map(point=>{
    const [x,y,w,h]=frame.hand_crop_pixels;
    return map({x:(x+point.x*w)/frame.width,y:(y+point.y*h)/frame.height});
  }));
  const centroids=[];
  hands.forEach(hand=>{handConnections.forEach(([a,b])=>line(hand[a],hand[b],'#38bdf8',1.5));hand.forEach(point=>dot(point,'#38bdf8',2));centroids.push({x:hand.reduce((s,p)=>s+p.x,0)/hand.length,y:hand.reduce((s,p)=>s+p.y,0)/hand.length});});
  if(metric.startsWith('hand')){centroids.forEach(point=>dot(point,'#ffe454',5));if(metric!=='hands_detected')line(centroids[0],centroids[1]);}
}

// Draw segment boundaries without a CDN annotation-plugin dependency.
Chart.register({id:'gestureSegments',beforeDatasetsDraw(chart,args,options){
  const ranges=options.ranges || [];if(!ranges.length)return;
  const {ctx,chartArea:area,scales:{x}}=chart;
  const boundaries=[...new Set([x.min,x.max,...ranges.flatMap(range=>[range.start,range.end])])].filter(t=>t>=x.min && t<=x.max).sort((a,b)=>a-b);
  ctx.save();ctx.beginPath();ctx.rect(area.left,area.top,area.right-area.left,area.bottom-area.top);ctx.clip();
  boundaries.slice(1).forEach((end,i)=>{const start=boundaries[i],mid=(start+end)/2;const selected=ranges.findIndex(range=>range.start<=mid && mid<range.end);ctx.fillStyle=selected<0?'#ffffff12':selected%2?'#f5e64206':'#4fffb006';ctx.fillRect(x.getPixelForValue(start),area.top,x.getPixelForValue(end)-x.getPixelForValue(start),area.bottom-area.top);});
  ctx.strokeStyle='#eee6b9';ctx.lineWidth=2;ctx.setLineDash([7,5]);
  [...new Set(ranges.flatMap(range=>[range.start,range.end]))].forEach(second=>{const pixel=x.getPixelForValue(second);ctx.beginPath();ctx.moveTo(pixel,area.top);ctx.lineTo(pixel,area.bottom);ctx.stroke();});
  ctx.setLineDash([]);ctx.fillStyle='#d3d0bd';ctx.font='11px sans-serif';
  ranges.forEach((range,i)=>{const left=Math.max(area.left,x.getPixelForValue(range.start)),right=Math.min(area.right,x.getPixelForValue(range.end));if(right-left>30)ctx.fillText(`${range.label.replaceAll('_',' ')} (${range.start}–${range.end}s)`,left+5,area.top+13+(i%2)*13,right-left-10);});
  ctx.restore();
}});
