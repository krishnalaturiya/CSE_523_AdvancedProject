/* Synchronized playback for time-based charts. The source dashboard charts are never mutated. */
const syncPlaybackState = {chart:null, animation:null, min:0, max:0, open:false};

const syncPlayheadPlugin = {
  id:'syncPlayhead',
  afterDatasetsDraw(chart) {
    const time=Number(chart.$syncPlayheadTime);
    if(!Number.isFinite(time) || !chart.scales.x)return;
    const x=chart.scales.x.getPixelForValue(time),area=chart.chartArea;
    if(x<area.left || x>area.right)return;
    const {ctx}=chart;ctx.save();
    ctx.strokeStyle='#f5e642';ctx.lineWidth=2;ctx.setLineDash([5,4]);
    ctx.beginPath();ctx.moveTo(x,area.top);ctx.lineTo(x,area.bottom);ctx.stroke();ctx.setLineDash([]);
    chart.data.datasets.forEach((dataset,index)=>{
      if(!chart.isDatasetVisible(index))return;
      const points=(dataset.data||[]).filter(point=>point && Number.isFinite(point.x) && Number.isFinite(point.y));
      if(!points.length)return;
      const nearest=points.reduce((best,point)=>Math.abs(point.x-time)<Math.abs(best.x-time)?point:best,points[0]);
      if(Math.abs(nearest.x-time)>1.1)return;
      const y=chart.scales[dataset.yAxisID||'y']?.getPixelForValue(nearest.y);if(!Number.isFinite(y))return;
      ctx.fillStyle=dataset.borderColor||'#f5e642';ctx.strokeStyle='#111';ctx.lineWidth=2;
      ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.stroke();
    });
    ctx.restore();
  }
};
Chart.register(syncPlayheadPlugin);

function synchronizedVideoUrl(vid) {
  return `${API_BASE}/api/video/full?${new URLSearchParams({url:videoUrl(vid)})}`;
}

function updateCombinedViewButton() {
  const button=document.getElementById('combined-view-button');
  if(!button)return;
  const vid=activeGestureVideo;
  button.hidden=!(analyzedVideos.has(vid)&&charts[vid]?.heatmap&&gestureByVideo[vid]&&gestureCharts.overview);
}

function normalizeCombinedDataset(dataset,overrides={}) {
  const finite=(dataset.data||[]).map(point=>point?.y).filter(Number.isFinite);
  const min=finite.length?Math.min(...finite):0,max=finite.length?Math.max(...finite):0,range=max-min;
  return {
    label:overrides.label||dataset.label,metricKey:dataset.metricKey,
    metricUnit:overrides.metricUnit||dataset.metricUnit||'Raw value',group:overrides.group||'Movement',
    data:(dataset.data||[]).map(point=>{
      if(!point||typeof point!=='object')return point;
      const rawValue=Number.isFinite(point.y)?point.y:null;
      return {...point,rawValue,y:rawValue!==null?(range>0?(rawValue-min)/range*100:0):null};
    }),
    borderColor:overrides.borderColor||dataset.borderColor,backgroundColor:'transparent',borderWidth:2,
    spanGaps:false,tension:Number(dataset.tension)||0,stepped:false,fill:false,pointRadius:0,pointHitRadius:8,
    hidden:false,yAxisID:'y',isCombined:true,noVariation:finite.length>0&&range===0,rawMin:min,rawMax:max
  };
}

function combinedSynchronizedSource(vid) {
  const audience=charts[vid]?.heatmap,movement=vid===activeGestureVideo?gestureCharts.overview:null;
  if(!audience||!movement)return null;
  const audienceDataset=normalizeCombinedDataset(audience.data.datasets[0],{label:'Audience Reaction',metricUnit:'Audience response %',group:'Audience reaction',borderColor:'#f472b6'});
  const movementDatasets=movement.data.datasets.map(dataset=>normalizeCombinedDataset(dataset,{group:'Movement'}));
  const min=Number(audience.options?.scales?.x?.min),max=Number(audience.options?.scales?.x?.max);
  return {data:{datasets:[audienceDataset,...movementDatasets]},options:{scales:{x:{min,max},y:{beginAtZero:true,min:0,max:100,title:{text:'Relative activity within this video (0–100%)'}}}}};
}

function syncGraphSource(kind,vid,segIdx) {
  if(kind==='audience-overview')return charts[vid]?.heatmap||null;
  if(kind==='movement-overview')return vid===activeGestureVideo?gestureCharts.overview||null:null;
  if(kind==='movement-segment')return charts[vid]?.gestureSegs?.[`${vid}_${segIdx}`]||null;
  if(kind==='combined-overview')return combinedSynchronizedSource(vid);
  return null;
}

function syncGraphContext(kind,vid,segIdx,source) {
  const segment=window._lastSegData?.[vid]?.segs?.[segIdx];
  const allSegments=window._lastSegData?.[vid]?.segs||[];
  const dataPoints=source.data.datasets.flatMap(dataset=>(dataset.data||[]).filter(point=>point&&Number.isFinite(point.x)));
  let min=Number(source.options?.scales?.x?.min),max=Number(source.options?.scales?.x?.max);
  if(kind==='movement-segment'&&segment){min=Number(segment.start_s);max=Number(segment.end_s);}
  if(!Number.isFinite(min))min=Math.min(...dataPoints.map(point=>point.x));
  if(!Number.isFinite(max))max=Math.max(...dataPoints.map(point=>point.x));
  if(!Number.isFinite(min)||!Number.isFinite(max)||max<=min)return null;
  if(kind==='audience-overview')return {title:'Audience Reaction with Video',subtitle:'The playhead follows audience response on the original timeline.',min,max,ranges:allSegments.map(item=>({label:item.label,start:Number(item.start_s),end:Number(item.end_s)})),plugin:'audienceTimelineSegments'};
  if(kind==='movement-overview')return {title:'Movement with Video',subtitle:'Selected movement metrics follow the original video timeline.',min,max,ranges:gestureByVideo[vid]?.segment_ranges||[],plugin:'gestureSegments'};
  if(kind==='combined-overview')return {title:'Audience and Movement Together',subtitle:'Relative activity compares each metric from its lowest to highest observed value in this video. Tooltips retain the original raw values.',min,max,ranges:allSegments.map(item=>({label:item.label,start:Number(item.start_s),end:Number(item.end_s)})),plugin:'audienceTimelineSegments',combined:true};
  return {title:`${segment?.label||`Performance ${segIdx+1}`} Movement with Video`,subtitle:'Click the chart to seek to that moment in the performance.',min,max,ranges:segment?[{label:segment.label,start:min,end:max}]:[],plugin:'gestureSegments'};
}

function cloneSynchronizedDatasets(source) {
  return source.data.datasets.map((dataset,index)=>({
    label:dataset.label,metricKey:dataset.metricKey,metricUnit:dataset.metricUnit,group:dataset.group,
    isCombined:Boolean(dataset.isCombined),noVariation:Boolean(dataset.noVariation),
    data:(dataset.data||[]).map(point=>point&&typeof point==='object'?{...point}:point),
    borderColor:dataset.borderColor,backgroundColor:dataset.backgroundColor||'transparent',
    borderWidth:Math.max(2,Number(dataset.borderWidth)||1.5),spanGaps:Boolean(dataset.spanGaps),
    tension:Number(dataset.tension)||0,stepped:dataset.stepped||false,fill:Boolean(dataset.fill),
    pointRadius:0,pointHitRadius:8,hidden:typeof source.isDatasetVisible==='function'?!source.isDatasetVisible(index):Boolean(dataset.hidden),yAxisID:dataset.yAxisID||'y'
  }));
}

function renderSyncMetricControls(chart) {
  const controls=document.getElementById('syncMetricControls');controls.innerHTML='';
  const grouped=chart.data.datasets.some(dataset=>dataset.group);
  const groups=grouped?[...new Set(chart.data.datasets.map(dataset=>dataset.group||'Metrics'))]:[''];
  groups.forEach(group=>{
    const wrapper=document.createElement('div');wrapper.className=grouped?'sync-metric-group':'sync-metric-group ungrouped';
    if(grouped){const heading=document.createElement('strong');heading.textContent=group;wrapper.appendChild(heading);}
    const options=document.createElement('div');options.className='sync-metric-group-options';
    chart.data.datasets.forEach((dataset,index)=>{
      if(grouped&&(dataset.group||'Metrics')!==group)return;
      const label=document.createElement('label');label.className='sync-metric-option';
      const input=document.createElement('input');input.type='checkbox';input.checked=chart.isDatasetVisible(index);
      input.addEventListener('change',()=>{chart.setDatasetVisibility(index,input.checked);chart.update('none');});
      const color=document.createElement('span');color.className='gesture-color';color.style.background=dataset.borderColor;
      label.append(input,color,document.createTextNode(dataset.label||`Series ${index+1}`));options.appendChild(label);
    });
    wrapper.appendChild(options);controls.appendChild(wrapper);
  });
  controls.hidden=chart.data.datasets.length<2;
}

function openSynchronizedGraph(kind,vid,segIdx=null) {
  const source=syncGraphSource(kind,vid,segIdx);
  if(!source){showError(vid,'Open this graph after its analysis has finished.');return;}
  const context=syncGraphContext(kind,vid,segIdx,source);
  if(!context){showError(vid,'This graph does not contain a valid time range.');return;}
  closeSynchronizedGraph();
  const modal=document.getElementById('syncModal'),video=document.getElementById('syncVideo');
  document.getElementById('syncModalTitle').textContent=context.title;
  document.getElementById('syncModalSub').textContent=context.subtitle;
  video.src=synchronizedVideoUrl(vid);video.load();
  syncPlaybackState.min=context.min;syncPlaybackState.max=context.max;syncPlaybackState.open=true;
  const pluginOptions={syncPlayhead:{time:context.min}};pluginOptions[context.plugin]={ranges:context.ranges};
  const sourceY=source.scales?.y,sourceCount=source.scales?.yCount;
  const tooltipCallbacks=context.combined?{
    title:items=>formatVideoTimestamp(items[0]?.parsed.x),
    label:item=>`${item.dataset.label}: ${Number.isFinite(item.parsed.y)?fmt(item.parsed.y,1)+'% relative activity':'Unavailable'}`,
    afterLabel:item=>item.raw?.rawValue==null?'Raw value: unavailable':[`Raw value: ${fmt(item.raw.rawValue,4)}${item.dataset.metricUnit?` · ${item.dataset.metricUnit}`:''}`,item.dataset.noVariation?'No variation in this video.':''] .filter(Boolean)
  }:{title:items=>formatVideoTimestamp(items[0]?.parsed.x),label:item=>`${item.dataset.label}: ${Number.isFinite(item.parsed.y)?fmt(item.parsed.y,4):'Unavailable'}`};
  syncPlaybackState.chart=new Chart(document.getElementById('syncChart').getContext('2d'),{
    type:'line',data:{datasets:cloneSynchronizedDatasets(source)},
    options:{responsive:true,maintainAspectRatio:false,animation:false,interaction:{mode:'nearest',intersect:false},
      onClick:(event,items,chart)=>seekSynchronizedVideo(chart.scales.x.getValueForPixel(event.x)),
      plugins:{legend:{display:false},tooltip:{callbacks:tooltipCallbacks},...pluginOptions},
      scales:{
        x:{type:'linear',min:context.min,max:context.max,title:{display:true,text:'Original video time',color:'#d1cebd'},ticks:{color:'#bbb8aa',callback:value=>formatVideoTimestamp(value)},grid:{color:'#2b2b26'}},
        y:{beginAtZero:source.options?.scales?.y?.beginAtZero!==false,min:context.combined?0:sourceY?.min,max:context.combined?100:sourceY?.max,title:{display:true,text:source.options?.scales?.y?.title?.text||'Value',color:'#d1cebd'},ticks:{color:'#bbb8aa',callback:context.combined?value=>`${value}%`:undefined},grid:{color:'#2b2b26'}},
        yCount:{position:'right',beginAtZero:true,display:!context.combined&&Boolean(source.options?.scales?.yCount?.display),title:{display:true,text:'Hand count',color:'#d1cebd'},ticks:{color:'#bbb8aa',precision:0},grid:{drawOnChartArea:false},min:sourceCount?.min,max:sourceCount?.max}
      }}
  });
  syncPlaybackState.chart.$syncPlayheadTime=context.min;
  renderSyncMetricControls(syncPlaybackState.chart);
  modal.classList.add('open');document.body.classList.add('modal-open');
  video.onloadedmetadata=()=>{video.currentTime=Math.min(context.max,Math.max(context.min,context.min+.01));video.play().catch(()=>{});};
  video.ontimeupdate=updateSynchronizedPlayhead;video.onseeked=updateSynchronizedPlayhead;
  syncPlaybackState.animation=requestAnimationFrame(animateSynchronizedPlayhead);
}

function seekSynchronizedVideo(second) {
  const video=document.getElementById('syncVideo');
  if(!Number.isFinite(second)||!video.duration)return;
  const wasPlaying=!video.paused;video.currentTime=Math.min(syncPlaybackState.max,Math.max(syncPlaybackState.min,second));
  updateSynchronizedPlayhead();if(wasPlaying)video.play().catch(()=>{});
}

function updateSynchronizedPlayhead() {
  if(!syncPlaybackState.open||!syncPlaybackState.chart)return;
  const video=document.getElementById('syncVideo'),time=video.currentTime;
  if(time>syncPlaybackState.max){video.pause();video.currentTime=syncPlaybackState.max;}
  syncPlaybackState.chart.$syncPlayheadTime=Math.min(syncPlaybackState.max,Math.max(syncPlaybackState.min,video.currentTime));
  syncPlaybackState.chart.draw();
  document.getElementById('syncTime').textContent=`${formatVideoTimestamp(video.currentTime)} / ${formatVideoTimestamp(syncPlaybackState.max)}`;
}

function animateSynchronizedPlayhead() {
  if(!syncPlaybackState.open)return;
  updateSynchronizedPlayhead();syncPlaybackState.animation=requestAnimationFrame(animateSynchronizedPlayhead);
}

function closeSynchronizedGraph(event) {
  const modal=document.getElementById('syncModal');
  if(event&&event.target!==modal)return;
  syncPlaybackState.open=false;if(syncPlaybackState.animation)cancelAnimationFrame(syncPlaybackState.animation);
  const video=document.getElementById('syncVideo');if(video){video.pause();video.removeAttribute('src');video.load();video.onloadedmetadata=null;video.ontimeupdate=null;video.onseeked=null;}
  syncPlaybackState.chart?.destroy();syncPlaybackState.chart=null;
  modal?.classList.remove('open');
  if(!document.querySelector('.pl-modal-overlay.open,.info-modal-overlay.open'))document.body.classList.remove('modal-open');
}

document.addEventListener('keydown',event=>{if(event.key==='Escape'&&syncPlaybackState.open)closeSynchronizedGraph();});
